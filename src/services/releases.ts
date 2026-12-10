import { request } from 'undici';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { UpstreamError } from '../upstream/piped.js';
import { isRedisAvailable, redis } from './cache.js';

// App builds are the assets of the latest GitHub release of RELEASES_REPO, named
// sonare-v<version>.<ext> (../sonare-frontend/buildFE.sh `prod all` makes them). GET /releases
// describes them for the intro page's download buttons and the apps' update check.

export const PLATFORMS = ['android', 'linux', 'windows'] as const;
export type Platform = (typeof PLATFORMS)[number];

type AssetKind = { platform: Platform; format: string };

/**
 * The files a release carries, by their extension (`sonare-v1.2.0.apk`; the Windows setup is
 * `sonare-v1.2.0-setup.exe`); other assets (the emulator APK, checksums) are left out.
 */
export const RELEASE_ASSETS: Record<string, AssetKind> = {
  '.apk': { platform: 'android', format: 'apk' },
  '.AppImage': { platform: 'linux', format: 'appimage' },
  '.deb': { platform: 'linux', format: 'deb' },
  '.tar.gz': { platform: 'linux', format: 'tar.gz' },
  '.exe': { platform: 'windows', format: 'exe' },
  '-setup.exe': { platform: 'windows', format: 'setup' },
};

// Releases up to v1.5.0 named the files by platform, without a version (sonare-android-arm64.apk).
const LEGACY_ASSETS: Record<string, string> = {
  'android-arm64.apk': '.apk',
  'linux-x64.AppImage': '.AppImage',
  'linux-x64.deb': '.deb',
  'linux-x64.tar.gz': '.tar.gz',
  'windows-x64.exe': '.exe',
};

// sonare-v1.7.0.exe is `.exe`, sonare-v1.7.0-setup.exe is `-setup.exe`.
const VERSIONED_NAME = /^sonare-v\d+\.\d+\.\d+((?:-setup)?\..+)$/;
const LEGACY_NAME = /^sonare-(.+)$/;

const extensionOf = (name: string): string | undefined => {
  const ext = VERSIONED_NAME.exec(name)?.[1];
  if (ext) return ext;
  const legacy = LEGACY_NAME.exec(name)?.[1];
  return legacy && Object.hasOwn(LEGACY_ASSETS, legacy) ? LEGACY_ASSETS[legacy] : undefined;
};

/** What a release asset is, from its file name; undefined for files the apps don't use. */
export const assetKind = (name: string): AssetKind | undefined => {
  const ext = extensionOf(name);
  return ext && Object.hasOwn(RELEASE_ASSETS, ext) ? RELEASE_ASSETS[ext] : undefined;
};

/** What the apps see (shared/apiTypes.ts AppRelease). */
export interface AppRelease {
  /** The GitHub asset id. */
  id: string;
  platform: Platform;
  format: string;
  version: string;
  fileName: string;
  sizeBytes: number;
  sha256: string | null;
  notes: string | null;
  uploadedAt: string;
  url: string;
}

interface GitHubAsset {
  id: number;
  name: string;
  size: number;
  state?: string;
  browser_download_url: string;
  updated_at: string;
  digest?: string | null;
}

export interface GitHubRelease {
  tag_name: string;
  body: string | null;
  assets: GitHubAsset[];
}

export const toAppReleases = (release: GitHubRelease): AppRelease[] => {
  const version = release.tag_name.replace(/^v/, '');
  return release.assets.flatMap((asset) => {
    const kind = assetKind(asset.name);
    if (!kind || (asset.state && asset.state !== 'uploaded')) return [];
    return [
      {
        id: String(asset.id),
        ...kind,
        version,
        fileName: asset.name,
        sizeBytes: asset.size,
        sha256: asset.digest?.startsWith('sha256:') ? asset.digest.slice('sha256:'.length) : null,
        notes: release.body?.trim() || null,
        uploadedAt: asset.updated_at,
        url: asset.browser_download_url,
      },
    ];
  });
};

const fetchLatest = async (): Promise<AppRelease[]> => {
  const url = `https://api.github.com/repos/${config.RELEASES_REPO}/releases/latest`;
  let res;
  try {
    res = await request(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Sonare',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(config.GITHUB_TOKEN && { Authorization: `Bearer ${config.GITHUB_TOKEN}` }),
      },
      headersTimeout: 10_000,
      bodyTimeout: 10_000,
    });
  } catch (err) {
    throw new UpstreamError(`GitHub is unreachable (${(err as Error).message})`, 502, true);
  }
  // No release published yet.
  if (res.statusCode === 404) {
    await res.body.dump();
    return [];
  }
  if (res.statusCode !== 200) {
    // 403/429 is GitHub's rate limit (60 an hour per IP without GITHUB_TOKEN), 401 a bad token;
    // GitHub's own message says which.
    const reason = await res.body
      .json()
      .then((body) => (body as { message?: string }).message)
      .catch(() => undefined);
    const remaining = res.headers['x-ratelimit-remaining'];
    throw new UpstreamError(
      `GitHub answered ${res.statusCode} for the latest release` +
        (reason ? `: ${reason}` : '') +
        (remaining !== undefined ? ` (rate limit remaining: ${remaining})` : ''),
      502,
      true,
    );
  }
  return toAppReleases((await res.body.json()) as GitHubRelease);
};

// Fresh for 10 minutes; the last good answer is kept a week, for when GitHub fails.
const FRESH_TTL_S = 10 * 60;
const LAST_GOOD_TTL_S = 7 * 24 * 60 * 60;
const FRESH_KEY = 'releases:latest';
const LAST_GOOD_KEY = 'releases:last-good';
// After a failure GitHub isn't asked again for 5 minutes: asking on every request keeps a rate
// limit used up.
const BACKOFF_S = 5 * 60;
const BACKOFF_KEY = 'releases:backoff';

// Redis is shared and survives restarts; this copy covers a Redis outage.
let memory: { items: AppRelease[]; at: number } | null = null;
let backoffUntil = 0;

const inBackoff = async (): Promise<boolean> => {
  if (Date.now() < backoffUntil) return true;
  if (!isRedisAvailable()) return false;
  try {
    return (await redis.exists(BACKOFF_KEY)) === 1;
  } catch {
    return false;
  }
};

const startBackoff = async (): Promise<void> => {
  backoffUntil = Date.now() + BACKOFF_S * 1000;
  if (isRedisAvailable()) await redis.set(BACKOFF_KEY, '1', 'EX', BACKOFF_S).catch(() => {});
};

const readCache = async (key: string): Promise<AppRelease[] | null> => {
  if (!isRedisAvailable()) return null;
  try {
    const raw = await redis.get(key);
    return raw ? (JSON.parse(raw) as AppRelease[]) : null;
  } catch {
    return null;
  }
};

const writeCache = async (items: AppRelease[]): Promise<void> => {
  memory = { items, at: Date.now() };
  if (!isRedisAvailable()) return;
  const raw = JSON.stringify(items);
  await Promise.all([
    redis.set(FRESH_KEY, raw, 'EX', FRESH_TTL_S),
    redis.set(LAST_GOOD_KEY, raw, 'EX', LAST_GOOD_TTL_S),
  ]).catch(() => {});
};

/**
 * The latest release's builds, from cache when fresh, else from GitHub, else the last good list.
 * A failed lookup is logged and GitHub is left alone for BACKOFF_S.
 */
export const latestReleases = async (): Promise<AppRelease[]> => {
  const fresh =
    (await readCache(FRESH_KEY)) ?? (memory && Date.now() - memory.at < FRESH_TTL_S * 1000 ? memory.items : null);
  if (fresh) return fresh;
  let failure: unknown = new UpstreamError('GitHub failed recently; the latest release is not known', 502, true);
  if (!(await inBackoff())) {
    try {
      const items = await fetchLatest();
      await writeCache(items);
      return items;
    } catch (err) {
      failure = err;
      logger.warn({ err }, 'Could not get the latest release from GitHub; serving the last good list');
      await startBackoff();
    }
  }
  const lastGood = (await readCache(LAST_GOOD_KEY)) ?? memory?.items;
  if (lastGood) return lastGood;
  throw failure;
};

/** Forget the cached lists and any backoff (tests). */
export const clearReleasesCache = async (): Promise<void> => {
  memory = null;
  backoffUntil = 0;
  if (isRedisAvailable()) await redis.del(FRESH_KEY, LAST_GOOD_KEY, BACKOFF_KEY).catch(() => {});
};
