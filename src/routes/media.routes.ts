import { Router, type Request, type Response } from 'express';
import { eq } from 'drizzle-orm';
import { request, type Dispatcher } from 'undici';
import { LRUCache } from 'lru-cache';
import { CachedPiped, PermanentCache } from '../services/cache.js';
import { normalizeStreamToTrack, albumThumbFor, cdnImageUrl } from '../normalize/index.js';
import { directImageUrl, ytThumbUrl, type YtThumbName } from '../upstream/ytImages.js';
import { pipedAuthHeaders, pipedRelayUrl } from '../upstream/piped.js';
import { pipedDispatcher, saysHostDown, unreachableCode } from '../upstream/pipedNet.js';
import { markPipedHostAnsweredByUrl, markPipedHostDownByUrl } from '../services/pipedHosts.js';
import { idHelpers } from '../ids.js';
import { signStreamToken, verifyStreamToken } from '../services/token.js';
import { placeholderPeaks, resamplePeaks, CANONICAL_BARS } from '../services/peaks.js';
import { BadRequestError, NoAudioStreamError, NotFoundError, RateLimitedError } from '../errors.js';
import { getUserTrackFields } from '../db/userData.js';
import { db } from '../db/index.js';
import { playlistTracks } from '../db/schema.js';
import { rememberCatalogItem, toCatalogTrackData } from '../services/catalogMeta.js';
import { requireAuth } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { parseBody } from '../validation.js';
import { selectBestAudioStream } from '../shared/catalog/streams.js';
import { z } from 'zod';

// Media: track details, artwork, image proxy, stream urls, the stream relay and peaks.
export const mediaRouter = Router();

// Stream URL -> working replacement, for URLs the relay found dead (see /stream/:token).
const replacedStreamUrls = new LRUCache<string, string>({ max: 500, ttl: 3600_000 });

// The stream picker is the apps' own (shared/catalog/streams.ts, copied into src/shared), so the
// relay and in-app YouTube choose the same format. The muxed itag-18 fallback is roughly
// 616 kbps of video plus only 48 kbps of AAC: it only keeps playback going while the extractor
// can't produce adaptive audio.

// Large thumbnails aren't guaranteed: maxresdefault and hq720 are missing for some videos,
// and a client (the lock screen especially) can't fall back on its own. Probe once per video.
const largeThumbs = new LRUCache<string, YtThumbName>({ max: 5000, ttl: 7 * 24 * 3600_000 });

const largestThumb = async (videoId: string): Promise<YtThumbName> => {
  const known = largeThumbs.get(videoId);
  if (known) return known;
  let found: YtThumbName = 'mqdefault';
  for (const name of ['maxresdefault', 'hq720'] as const) {
    try {
      const head = await request(ytThumbUrl(videoId, name), { method: 'HEAD' });
      await head.body.dump();
      if (head.statusCode === 200) {
        found = name;
        break;
      }
    } catch {
      // Network trouble: fall through to the one size that always exists.
    }
  }
  largeThumbs.set(videoId, found);
  return found;
};

mediaRouter.get('/tracks/:id', async (req, res) => {
  const rawId = idHelpers.extractYtId(req.params.id);
  const streams = await CachedPiped.getStream(rawId);

  // Remember catalog item for offline/fallback use (server-fetched normalized track without user fields)
  const rawTrack = normalizeStreamToTrack(streams, rawId);
  await rememberCatalogItem('track', rawId, toCatalogTrackData(rawTrack));

  // Select best audio stream (or muxed fallback if adaptive audio is absent).
  // Codec and bitrate are null only when upstream yields no audio streams at all (neither adaptive nor muxed).
  let codecStr: string | null = null;
  let bitrate: number | null = null;
  const best = selectBestAudioStream(streams.audioStreams, 'auto', undefined, streams.videoStreams);
  if (best) {
    codecStr = best.codec;
    bitrate = best.bitrate;
  }

  const userFields = await getUserTrackFields(req.user?.id, rawId);
  const track = normalizeStreamToTrack(streams, rawId, codecStr ?? undefined, bitrate ?? undefined, userFields);
  res.json(track);
});

/**
 * Artwork routes answer with a redirect to the image on Google's CDN. The browser keeps the
 * redirect for `maxAgeS`, so a cover shown again costs neither a request here nor a download.
 */
const redirectToImage = (res: Response, url: string, maxAgeS = 24 * 3600) => {
  res.setHeader('Cache-Control', `public, max-age=${maxAgeS}`);
  res.redirect(302, url);
};

mediaRouter.get('/tracks/:id/artwork', async (req, res) => {
  const { size } = req.query;
  const rawId = idHelpers.extractYtId(req.params.id);

  // hqdefault is 4:3 with black bars baked in, which shows as letterboxing in square
  // artwork. mqdefault is 16:9 without bars and exists for every video.
  const thumbRes = size === '640' ? await largestThumb(rawId) : 'mqdefault';

  redirectToImage(res, ytThumbUrl(rawId, thumbRes));
});

const handlePlaylistArtwork = async (req: Request<{ id: string }>, res: Response) => {
  const rawId = req.params.id;
  const size = req.query.size as string;

  if (rawId.startsWith('sonare:')) {
    try {
      const [firstTrack] = await db
        .select({
          kind: playlistTracks.trackRefKind,
          refId: playlistTracks.trackRefId,
        })
        .from(playlistTracks)
        .where(eq(playlistTracks.playlistId, rawId))
        .orderBy(playlistTracks.position)
        .limit(1);

      if (firstTrack && firstTrack.kind === 'server') {
        const thumbSize = size ? `?size=${size}` : '';
        // A playlist's cover follows its first song, which can change: kept for a few minutes only.
        redirectToImage(res, `/api/v1/tracks/yt:${firstTrack.refId}/artwork${thumbSize}`, 300);
        return;
      }
    } catch {}
    throw new NotFoundError('Artwork not found');
  }

  try {
    const playlistId = idHelpers.extractYtId(rawId);
    // Prefer the resizable cover seen in search/artist results over the playlist's
    // signed full-size one; it also skips a Piped round trip.
    const known = await albumThumbFor(playlistId);
    const source = known ?? (await CachedPiped.playlist(playlistId)).thumbnailUrl;
    if (!source) {
      throw new NotFoundError('Artwork not found');
    }

    let thumbUrl = source;
    const targetSize = size === '64' ? 64 : size === '140' ? 140 : size === '300' ? 300 : size === '640' ? 640 : null;
    // Album covers are signed (/s_p/...&rs=...); renaming the file breaks the signature.
    const signed = /[?&]rs=/.test(thumbUrl);
    if (targetSize && !signed) {
      if (targetSize <= 140) {
        thumbUrl = thumbUrl.replace('/maxresdefault.jpg', '/mqdefault.jpg').replace('/hqdefault.jpg', '/mqdefault.jpg');
      } else if (targetSize <= 300) {
        thumbUrl = thumbUrl.replace('/maxresdefault.jpg', '/hqdefault.jpg');
      }
      thumbUrl = thumbUrl.replace(/=s\d+/, `=s${targetSize}`).replace(/=w\d+-h\d+/, `=w${targetSize}-h${targetSize}`);
    }

    redirectToImage(res, cdnImageUrl(thumbUrl)!);
  } catch {
    throw new NotFoundError('Artwork not found');
  }
};

mediaRouter.get('/albums/:id/artwork', handlePlaylistArtwork);
mediaRouter.get('/playlists/:id/artwork', handlePlaylistArtwork);

mediaRouter.get('/artists/:id/artwork', async (req, res) => {
  try {
    const rawId = idHelpers.extractYtId(req.params.id);
    const size = req.query.size as string;
    const channel = await CachedPiped.channel(rawId);
    if (!channel.avatarUrl) {
      throw new NotFoundError('Artwork not found');
    }

    let avatarUrl = channel.avatarUrl;
    const targetSize = size === '64' ? 64 : size === '140' ? 140 : size === '300' ? 300 : size === '640' ? 640 : null;
    if (targetSize) {
      avatarUrl = avatarUrl.replace(/=s\d+/, `=s${targetSize}`).replace(/=w\d+-h\d+/, `=w${targetSize}-h${targetSize}`);
    }

    redirectToImage(res, cdnImageUrl(avatarUrl)!);
  } catch {
    throw new NotFoundError('Artwork not found');
  }
});

mediaRouter.get('/image/:token', async (req, res) => {
  const { token } = req.params;
  const data = verifyStreamToken(token);

  // Tokens signed before images went direct still name the Piped proxy that was current then.
  const upstreamRes = await request(directImageUrl(data.url));
  if (upstreamRes.statusCode === 200 || upstreamRes.statusCode === 206) {
    res.status(upstreamRes.statusCode);
    if (upstreamRes.headers['content-length'])
      res.setHeader('Content-Length', upstreamRes.headers['content-length'] as string);
    if (upstreamRes.headers['content-type'])
      res.setHeader('Content-Type', upstreamRes.headers['content-type'] as string);
    upstreamRes.body.on('error', () => {});
    req.on('close', () => {
      try {
        upstreamRes.body.destroy();
      } catch {}
    });
    upstreamRes.body.pipe(res);
  } else {
    await upstreamRes.body.dump();
    res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: 'Failed to proxy image' } });
  }
});

mediaRouter.get('/tracks/:id/stream', async (req, res) => {
  const { quality = 'auto', format } = req.query;
  const rawId = idHelpers.extractYtId(req.params.id);

  const streams = await CachedPiped.getStream(rawId);
  const best = selectBestAudioStream(streams.audioStreams, quality as string, format as string, streams.videoStreams);
  if (!best) {
    throw new NoAudioStreamError('No audio streams found');
  }

  const expiresAt = Date.now() + 3600_000;
  const token = signStreamToken(best.url, 3600_000, { vid: rawId, itag: best.itag });

  res.json({
    url: `/api/v1/stream/${token}`,
    mimeType: best.mimeType,
    codec: best.codec,
    bitrateKbps: Math.floor(best.bitrate / 1000),
    // 0 when YouTube didn't say (NewPipe reports -1): clients treat it as unknown.
    contentLength: best.contentLength > 0 ? best.contentLength : 0,
    expiresAt,
    muxed: best.muxed,
    // Lets a paused download check that a refreshed url still points at the same file.
    itag: best.itag,
  });
});

const putPeaksSchema = z.object({
  peaks: z
    .array(
      z
        .number({ invalid_type_error: 'Peaks must be numbers' })
        .finite('Peak values must be finite')
        .min(0, 'Peak values must be >= 0')
        .max(1, 'Peak values must be <= 1'),
    )
    .length(CANONICAL_BARS, `Peaks array must contain exactly ${CANONICAL_BARS} values`),
});

const peaksUploadLimiter = createRateLimiter({ name: 'peaks-upload', max: 60, windowMs: 60_000 });

mediaRouter.get('/tracks/:id/peaks', async (req, res) => {
  const trackId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  let rawId: string;
  try {
    rawId = idHelpers.extractYtId(trackId);
  } catch {
    rawId = trackId;
  }

  let bars = 150;
  if (req.query.bars) {
    const parsed = parseInt(req.query.bars as string, 10);
    if (Number.isFinite(parsed)) {
      bars = Math.min(600, Math.max(8, parsed));
    }
  }

  const real = await PermanentCache.getPeaks(rawId);
  if (real) {
    res.json({ peaks: resamplePeaks(real, bars), placeholder: false });
  } else {
    res.json({ peaks: placeholderPeaks(trackId, bars), placeholder: true });
  }
});

mediaRouter.put('/tracks/:id/peaks', requireAuth, async (req, res) => {
  const limit = await peaksUploadLimiter.hit(req.user?.id ?? req.ip ?? 'unknown');
  if (!limit.allowed) {
    throw new RateLimitedError('Too many peaks uploads', limit.retryAfterSec);
  }

  const { peaks } = parseBody(putPeaksSchema, req);

  // Only YouTube tracks are shared between users; device files keep their waveform on the device.
  const trackId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const rawId = idHelpers.extractYtId(trackId);
  if (!/^[\w-]{1,64}$/.test(rawId)) throw new BadRequestError(`Invalid yt ID: ${trackId}`);

  const existing = await PermanentCache.getPeaks(rawId);
  if (existing) {
    res.status(200).json({ stored: false });
    return;
  }

  // Two devices uploading at once: the first insert wins.
  const stored = await PermanentCache.setPeaks(rawId, peaks);
  res.status(stored ? 201 : 200).json({ stored });
});

mediaRouter.get('/stream/:token', async (req, res) => {
  const { token } = req.params;
  const data = verifyStreamToken(token);

  const headers: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
  };

  if (req.headers.range) {
    headers['Range'] = req.headers.range;
  }

  // Stream urls point at Piped's proxy, which may sit behind the Funnel gate (the key), be the
  // proxy of a phone that has since handed over (pipedRelayUrl sends those to the current Piped),
  // or be reachable on this machine under another address (pipedMediaUrl).
  // Null when the Piped host could not be reached, or its gate said the Piped behind it is down:
  // that host is marked down, so the next fetch (and the refresh below) go to the next one.
  const fetchMedia = async (target: string, extra: Record<string, string> = {}) => {
    const from = pipedRelayUrl(target);
    let answer: Dispatcher.ResponseData;
    try {
      answer = await request(from, {
        headers: { ...headers, ...extra, ...pipedAuthHeaders(from) },
        dispatcher: pipedDispatcher(),
      });
    } catch (e) {
      const code = unreachableCode(e);
      if (!code) throw e;
      markPipedHostDownByUrl(from, code);
      return null;
    }
    if (saysHostDown(answer.statusCode, answer.headers)) {
      await answer.body.dump();
      markPipedHostDownByUrl(from, `Piped proxy behind the gate is down (${answer.statusCode})`);
      return null;
    }
    if (answer.statusCode < 400) markPipedHostAnsweredByUrl(from);
    return answer;
  };

  let url = replacedStreamUrls.get(data.url) ?? data.url;
  let first = await fetchMedia(url);

  // YouTube sometimes hands out URLs that serve only the first ~1MB and 403 the rest.
  // A fresh extraction usually yields a working one, so swap it in once and remember
  // the swap - the player keeps seeking with the same token. A Piped host that went away
  // gets the same treatment: the extraction comes from the next one.
  if ((!first || first.statusCode === 403) && data.vid && data.itag) {
    await first?.body.dump();
    const fresh = await CachedPiped.refreshStream(data.vid);
    const match = [...(fresh.audioStreams ?? []), ...(fresh.videoStreams ?? [])].find((s) => s.itag === data.itag);
    if (match) {
      replacedStreamUrls.set(data.url, match.url);
      url = match.url;
      first = await fetchMedia(url);
    }
  }

  if (!first) {
    res.status(502).json({ error: { code: 'UPSTREAM_UNAVAILABLE', message: 'The Piped host is unreachable' } });
    return;
  }
  const upstreamRes = first;

  if (upstreamRes.statusCode === 206 || upstreamRes.statusCode === 200) {
    res.status(upstreamRes.statusCode);

    if (upstreamRes.headers['content-range']) {
      res.setHeader('Content-Range', upstreamRes.headers['content-range'] as string);
    }
    if (upstreamRes.headers['content-length']) {
      res.setHeader('Content-Length', upstreamRes.headers['content-length'] as string);
    }
    if (upstreamRes.headers['accept-ranges']) {
      res.setHeader('Accept-Ranges', upstreamRes.headers['accept-ranges'] as string);
    }
    if (upstreamRes.headers['content-type']) {
      res.setHeader('Content-Type', upstreamRes.headers['content-type'] as string);
    }

    upstreamRes.body.on('error', () => {});
    req.on('close', () => {
      try {
        upstreamRes.body.destroy();
      } catch {}
    });

    upstreamRes.body.pipe(res);
  } else if ((upstreamRes.statusCode === 416 || upstreamRes.statusCode === 400) && req.headers.range) {
    // A range past the end (YouTube says 416, Piped's proxy 400) should come back as 416
    // with the size rather than look like a dead url, so a download that already has
    // every byte can finish instead of refreshing its url. Two bytes tell us the size
    // (Piped's proxy answers `bytes=0-0` with the whole file).
    await upstreamRes.body.dump();
    const start = Number(/bytes=(\d+)-/.exec(req.headers.range)?.[1]);
    const probe = await fetchMedia(url, { Range: 'bytes=0-1' });
    await probe?.body.dump();
    const total = Number(String(probe?.headers['content-range'] ?? '').split('/')[1]);
    if (total > 0 && start >= total) {
      res.setHeader('Content-Range', `bytes */${total}`);
      res.status(416).end();
    } else {
      res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: 'Failed to proxy stream' } });
    }
  } else {
    await upstreamRes.body.dump();
    res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: 'Failed to proxy stream' } });
  }
});
