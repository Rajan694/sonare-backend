import type { RequestHandler } from 'express';
import { config } from '../config.js';
import { describeError } from '../errors.js';
import { logger } from '../logger.js';

// Render's free plan stops an instance after 15 minutes with no traffic through its proxy, and the
// next request then waits 30-60 s for a cold start. Free instance hours (750 a month) cover one
// service running all month, so the backend keeps itself awake: once nothing has come in for
// KEEP_ALIVE_IDLE_MINUTES, it calls its own public address, which goes through that proxy.
//
// The ping goes to /api/v1/ping, which touches neither the database nor the request stats, so
// staying awake doesn't keep Neon's compute awake too.

export const PING_PATH = '/api/v1/ping';
const TICK_MS = 60_000;
const PING_TIMEOUT_MS = 30_000;

let lastActivityAt = Date.now();

/** Counts every request but the pings (ours and Render's health checks) as activity. */
export const noteActivity: RequestHandler = (req, _res, next) => {
  if (req.path !== PING_PATH) lastActivityAt = Date.now();
  next();
};

/** The url to ping: KEEP_ALIVE_URL, else Render's own RENDER_EXTERNAL_URL; null means off. */
export const keepAliveUrl = (
  setting: string | undefined = config.KEEP_ALIVE_URL,
  renderUrl: string | undefined = process.env.RENDER_EXTERNAL_URL,
): string | null => {
  if (setting === 'off') return null;
  const base = setting || renderUrl;
  return base ? new URL(PING_PATH, base).toString() : null;
};

let pinging = false;
let failing = false;

/**
 * Pings `url` when nothing has come in for `idleMs`. Returns true when it pinged and got a 2xx.
 * A failed ping is tried again on the next tick, logged once until one gets through.
 */
export const runKeepAlive = async (
  url: string,
  idleMs: number,
  now = Date.now(),
  fetchFn: typeof fetch = fetch,
): Promise<boolean> => {
  if (pinging || now - lastActivityAt < idleMs) return false;
  pinging = true;
  try {
    const res = await fetchFn(url, {
      headers: { 'User-Agent': 'Sonare keep-alive' },
      signal: AbortSignal.timeout(PING_TIMEOUT_MS),
    });
    await res.body?.cancel();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    // The ping itself isn't counted as activity, so the next one is idleMs from here.
    lastActivityAt = now;
    if (failing) logger.info('Keep-alive: ping got through again');
    failing = false;
    return true;
  } catch (err) {
    if (!failing) logger.warn({ url, err: describeError(err) }, 'Keep-alive: ping failed, trying again every minute');
    failing = true;
    return false;
  } finally {
    pinging = false;
  }
};

let started = false;

export const startKeepAlive = (): void => {
  const url = keepAliveUrl();
  if (started || !url) return;
  started = true;
  const idleMs = config.KEEP_ALIVE_IDLE_MINUTES * 60_000;
  logger.info(`Keep-alive: pinging ${url} after ${config.KEEP_ALIVE_IDLE_MINUTES} idle minutes`);
  setInterval(() => void runKeepAlive(url, idleMs), TICK_MS).unref();
};

/** Tests only. */
export const _setLastActivityForTesting = (at: number): void => {
  lastActivityAt = at;
  failing = false;
};
