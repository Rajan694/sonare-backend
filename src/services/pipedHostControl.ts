import { request } from 'undici';
import { config } from '../config.js';
import { describeError } from '../errors.js';
import { pipedDispatcher } from '../upstream/pipedNet.js';
import type { PipedHost } from './pipedHosts.js';

// The admin page's remote control of a phone (sonare-piped-host docs/CONTROL-API.md): sonare-hostd
// answers GET /_sonare/status and POST /_sonare/{connect,disconnect,check,update} on the phone's
// Funnel address, behind the same X-Sonare-Key as Piped. It answers these whether or not the
// phone is serving, so a released phone can be told to connect again.

export const PIPED_HOST_ACTIONS = ['connect', 'disconnect', 'check', 'update'] as const;
export type PipedHostControlAction = (typeof PIPED_HOST_ACTIONS)[number];

export const isPipedHostAction = (v: string): v is PipedHostControlAction =>
  (PIPED_HOST_ACTIONS as readonly string[]).includes(v);

/**
 * How long to wait for the phone, in ms. Status answers in well under a second once connected,
 * but connecting can take several seconds while a Funnel relay rebuilds its tunnel to the phone;
 * check runs the Piped checks and can take up to 3 minutes; connect, disconnect and update answer
 * at once and the page follows them by polling status. Mutable so the tests can shorten them.
 */
export const pipedHostControlTimeouts = { live: 12_000, check: 200_000, other: 15_000 };

export const pipedHostActionTimeoutMs = (action: PipedHostControlAction): number =>
  action === 'check' ? pipedHostControlTimeouts.check : pipedHostControlTimeouts.other;

export type PipedHostControlResult =
  { reached: true; statusCode: number; json: unknown; ms: number } | { reached: false; error: string; ms: number };

const describeControlError = (e: unknown, timeoutMs: number): string => {
  const err = e as { name?: unknown; code?: unknown } | null;
  if (err?.name === 'TimeoutError' || err?.code === 'UND_ERR_ABORTED') {
    return `No answer in ${timeoutMs >= 1000 ? `${Math.round(timeoutMs / 1000)} s` : `${timeoutMs} ms`}`;
  }
  return describeError(e);
};

/**
 * One request to a phone's control API. `json` is the parsed body, or undefined when it is empty
 * or not JSON. Never throws: a phone that can't be reached (or doesn't answer in time) comes back
 * as `reached: false` with the reason.
 */
export const callPipedHost = async (
  host: PipedHost,
  method: 'GET' | 'POST',
  path: string,
  timeoutMs: number,
): Promise<PipedHostControlResult> => {
  const started = Date.now();
  try {
    const { statusCode, body } = await request(new URL(path, host.apiUrl), {
      method,
      headers: {
        'User-Agent': 'Sonare/1.0',
        Accept: 'application/json',
        ...(config.PIPED_KEY ? { 'X-Sonare-Key': config.PIPED_KEY } : {}),
      },
      dispatcher: pipedDispatcher(),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await body.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    return { reached: true, statusCode, json, ms: Date.now() - started };
  } catch (e) {
    return { reached: false, error: describeControlError(e, timeoutMs), ms: Date.now() - started };
  }
};

/** Why a phone's answer can't be shown, for the admin: its status code, with a hint for the usual ones. */
export const pipedHostAnswerError = (statusCode: number): string => {
  if (statusCode === 404) return 'The phone answered HTTP 404: its sonare-hostd is too old for remote control';
  if (statusCode === 401 || statusCode === 403) {
    return config.PIPED_KEY
      ? `The phone answered HTTP ${statusCode}: it has a different PIPED_KEY`
      : `The phone answered HTTP ${statusCode}: this server has no PIPED_KEY to send it`;
  }
  return `The phone answered HTTP ${statusCode}`;
};
