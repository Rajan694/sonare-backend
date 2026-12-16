import { request, type Dispatcher } from 'undici';
import { config } from '../config.js';
import { pipedApiUrl, pipedTargets } from '../services/settings.js';
import { markPipedHostAnswered, markPipedHostAnsweredByUrl, markPipedHostDown } from '../services/pipedHosts.js';
import { pipedDispatcher, saysHostDown, unreachableCode } from './pipedNet.js';
import * as T from './piped.types.js';
import { NotFoundError } from '../errors.js';

/**
 * `X-Sonare-Key` for requests to Piped's host, when PIPED_KEY is set: a Piped published with
 * Tailscale Funnel sits behind a gate that wants it (../sonare-piped-backend/funnel.sh). Its
 * proxy is the same host on another port, so stream urls match too. Any other host gets
 * nothing, so the key never leaves for googlevideo, ytimg or anyone else.
 */
export const pipedAuthHeaders = (url: string | URL, base: string = pipedApiUrl()): Record<string, string> => {
  if (!config.PIPED_KEY) return {};
  try {
    return new URL(url).hostname === new URL(base).hostname ? { 'X-Sonare-Key': config.PIPED_KEY } : {};
  } catch {
    return {};
  }
};

/**
 * Where the stream relay fetches a media url. With PIPED_LOCAL_PROXY_URL set (Piped runs on
 * this machine but publishes its proxy through Funnel), Piped's proxy urls - recognisable by
 * the `host` parameter naming the googlevideo server - go to the local proxy instead, same path
 * and query. Anything else, googlevideo's own urls included, is fetched as given.
 */
export const pipedMediaUrl = (url: string): string => {
  const local = config.PIPED_LOCAL_PROXY_URL;
  if (!local) return url;
  try {
    const media = new URL(url);
    if (!media.searchParams.has('host')) return url;
    const base = new URL(local);
    media.protocol = base.protocol;
    media.host = base.host;
    return media.toString();
  } catch {
    return url;
  }
};

/**
 * The proxy of a Piped published with Tailscale Funnel: the same host on :8443 (funnel.sh,
 * sonare-hostd). Null for anything else (local http, a public instance), whose proxy can't be told.
 */
export const pipedProxyOrigin = (apiUrl: string): string | null => {
  try {
    const u = new URL(apiUrl);
    return u.protocol === 'https:' && !u.port && u.hostname.endsWith('.ts.net') ? `https://${u.hostname}:8443` : null;
  } catch {
    return null;
  }
};

/**
 * Where the stream relay fetches a stream url now. A Piped proxy url behind Funnel
 * (`https://<host>.ts.net:8443/...&host=<googlevideo>`) doesn't depend on the Piped that made it,
 * so it goes to the current Piped's proxy: a token signed while another phone was active still
 * plays after a failover, and no cache needs clearing. Then pipedMediaUrl, unless the current
 * Piped is a phone (PIPED_LOCAL_PROXY_URL is the laptop's own proxy).
 */
export const pipedRelayUrl = (url: string): string => {
  const [target] = pipedTargets();
  const origin = pipedProxyOrigin(target.url);
  let out = url;
  try {
    const media = new URL(url);
    const fromFunnel = media.protocol === 'https:' && media.port === '8443' && media.hostname.endsWith('.ts.net');
    if (origin && fromFunnel && media.searchParams.has('host') && media.origin !== origin) {
      media.host = new URL(origin).host;
      out = media.toString();
    }
  } catch {
    return url;
  }
  return target.host ? out : pipedMediaUrl(out);
};

export class UpstreamError extends Error {
  public status: number;
  /** Piped itself could not be reached, as opposed to answering this one request with an error. */
  public unreachable: boolean;
  constructor(message: string, status: number, unreachable = false) {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
    this.unreachable = unreachable;
  }
}

const networkError = (e: unknown, base: string): UpstreamError => {
  const code = unreachableCode(e);
  if (code) return new UpstreamError(`Piped is unreachable at ${base} (${code})`, 502, true);
  // Node's AggregateError (every address of the host failed) has an empty message: say its code.
  const err = e as { message?: unknown; code?: unknown; name?: unknown } | null;
  const why = [err?.message, err?.code, err?.name, String(e)].find((v) => typeof v === 'string' && v) as string;
  return new UpstreamError(`Piped network error: ${why}`, 502);
};

/**
 * NewPipe's exceptions for a video YouTube itself won't play here: removed, private, blocked in
 * this country, age-restricted, Music Premium only. Piped answers them with a 500 whose `error`
 * starts with the exception's class. (A bot check is SignInConfirmNotBotException, not one of these:
 * that is the host's problem, not the video's.)
 */
const UNAVAILABLE_EXCEPTION =
  /\b(ContentNotAvailable|AgeRestrictedContent|GeographicRestriction|PrivateContent|PaidContent|YoutubeMusicPremiumContent|AccountTerminated)Exception\b/;

/** YouTube's reason when Piped's 5xx body says the video itself can't be played, else null. */
const unavailableReason = async (body: Dispatcher.ResponseData['body']): Promise<string | null> => {
  try {
    const json = (await body.json()) as { error?: unknown; message?: unknown };
    const firstLine = typeof json.error === 'string' ? json.error.split('\n')[0] : '';
    if (!UNAVAILABLE_EXCEPTION.test(firstLine)) return null;
    return typeof json.message === 'string' && json.message ? json.message : "This song isn't available";
  } catch {
    return null;
  }
};

/** Rejects with an "unreachable" UpstreamError if `promise` hasn't settled after `ms`. */
const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new UpstreamError(`Piped did not answer within ${ms} ms`, 502, true)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

/**
 * One Piped API call, tried twice. A phone that can't be reached, or whose gate says the Piped
 * behind it is down, is marked down and the second try goes to the next target (pipedTargets);
 * any other 5xx or network error is tried again on the same one.
 */
const fetchPiped = async <TRes>(
  path: string,
  options: { method?: Dispatcher.HttpMethod; query?: Record<string, string | number> } = {},
): Promise<TRes> => {
  const targets = pipedTargets();
  let index = 0;
  const nextTarget = (reason: string) => {
    const host = targets[index].host;
    if (!host) return;
    markPipedHostDown(host.deviceUuid, reason);
    index = Math.min(index + 1, targets.length - 1);
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    const base = targets[index].url;
    const url = new URL(path, base);
    if (options.query) {
      for (const [key, val] of Object.entries(options.query)) {
        if (val !== undefined && val !== null && val !== '') {
          url.searchParams.set(key, String(val));
        }
      }
    }

    try {
      const { statusCode, headers, body } = await request(url, {
        method: options.method || 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Sonare/1.0',
          ...pipedAuthHeaders(url, base),
        },
        bodyTimeout: 5000,
        headersTimeout: 5000,
        dispatcher: pipedDispatcher(),
      });

      if (statusCode >= 200 && statusCode < 300) {
        const host = targets[index].host;
        if (host) markPipedHostAnswered(host.deviceUuid);
        return (await body.json()) as TRes;
      }

      if (saysHostDown(statusCode, headers)) {
        await body.dump();
        nextTarget(`Piped behind the gate is down (${statusCode})`);
      } else if (statusCode >= 500) {
        // The video can't be played (gone, private, region-blocked): asking again won't change that.
        const reason = await unavailableReason(body);
        if (reason) throw new NotFoundError(`${reason} (${path})`, 'CONTENT_UNAVAILABLE');
      } else {
        await body.dump();
      }
      if (statusCode >= 500 && attempt === 0) continue;
      throw new UpstreamError(`Piped returned ${statusCode} for ${path}`, 502);
    } catch (e) {
      if (e instanceof UpstreamError || e instanceof NotFoundError) throw e;
      const code = unreachableCode(e);
      if (code) nextTarget(code);
      if (attempt === 0) continue;
      throw networkError(e, base);
    }
  }
  throw new UpstreamError('Unreachable', 502);
};

export type PipedClient = typeof Piped;

export const Piped = {
  getStream(videoId: string) {
    return fetchPiped<T.Streams>(`/streams/${encodeURIComponent(videoId)}`);
  },

  search(q: string, filter?: string) {
    return fetchPiped<T.SearchPage>('/search', { query: { q, filter: filter || 'all' } });
  },

  searchNextPage(q: string, nextpage: string, filter?: string) {
    return fetchPiped<T.SearchPage>('/nextpage/search', { query: { q, nextpage, filter: filter || 'all' } });
  },

  suggestions(query: string) {
    return fetchPiped<string[]>('/suggestions', { query: { query } });
  },

  trending(region: string = 'IN') {
    return fetchPiped<T.StreamItem[]>('/trending', { query: { region } });
  },

  channel(id: string) {
    return fetchPiped<T.Channel>(`/channel/${encodeURIComponent(id)}`);
  },

  channelTabs(data: string) {
    return fetchPiped<T.ChannelTabPage>('/channels/tabs', { query: { data } });
  },

  playlist(id: string) {
    return fetchPiped<T.Playlist>(`/playlists/${encodeURIComponent(id)}`);
  },

  playlistNextPage(id: string, nextpage: string) {
    return fetchPiped<T.PlaylistPage>(`/nextpage/playlists/${encodeURIComponent(id)}`, { query: { nextpage } });
  },

  /**
   * `timeoutMs` bounds each attempt, connecting included. The abort signal alone does not
   * cut a TCP connect short (undici then waits its own 10 s connect timeout), hence the
   * timer. `/healthz` passes a short timeout with no retry, so a Piped outage can't make the
   * health check itself time out.
   */
  async healthcheck({
    baseUrl = pipedApiUrl(),
    timeoutMs = 5000,
    retry = true,
  }: { baseUrl?: string; timeoutMs?: number; retry?: boolean } = {}): Promise<boolean> {
    const url = new URL('/healthcheck', baseUrl);
    const attempts = retry ? 2 : 1;
    let attempt = 0;
    while (attempt < attempts) {
      try {
        const { statusCode, body } = await withTimeout(
          request(url, {
            method: 'GET',
            headers: { 'User-Agent': 'Sonare/1.0', ...pipedAuthHeaders(url, baseUrl) },
            signal: AbortSignal.timeout(timeoutMs),
          }),
          timeoutMs,
        );
        await body.dump();
        if (statusCode >= 200 && statusCode < 300) {
          markPipedHostAnsweredByUrl(baseUrl);
          return true;
        }
        if (statusCode >= 500 && attempt < attempts - 1) {
          attempt++;
          continue;
        }
        throw new UpstreamError(`Piped returned ${statusCode} for /healthcheck`, 502);
      } catch (e) {
        if (e instanceof UpstreamError) throw e;
        if (attempt < attempts - 1) {
          attempt++;
          continue;
        }
        throw networkError(e, baseUrl);
      }
    }
    throw new UpstreamError('Unreachable', 502);
  },
};
