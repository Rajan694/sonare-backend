import { Agent, getGlobalDispatcher, type Dispatcher } from 'undici';

// Network plumbing for requests to a Piped host, shared by upstream/piped.ts (API calls and the
// stream relay) and services/pipedHosts.ts (health checks). Kept apart so neither imports the other.

/** A phone that went away (out of range, powered off) should fail fast, not after undici's 10 s. */
export const PIPED_CONNECT_TIMEOUT_MS = 3_000;

const pipedAgent = new Agent({ connect: { timeout: PIPED_CONNECT_TIMEOUT_MS } });
const defaultDispatcher = getGlobalDispatcher();

/**
 * The dispatcher for requests to Piped: an Agent with a short connect timeout, unless something
 * installed its own global dispatcher (a proxy, or the tests' MockAgent), which then wins.
 */
export const pipedDispatcher = (): Dispatcher => {
  const current = getGlobalDispatcher();
  return current === defaultDispatcher ? pipedAgent : current;
};

// Nothing listening, or the host is gone. A slow answer (headers/body timeout) is a problem
// with one request - a long extraction - not an outage.
const UNREACHABLE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

/** The error's code when it says the host could not be reached at all, else null. */
export const unreachableCode = (e: unknown): string | null => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' && UNREACHABLE_CODES.has(code) ? code : null;
};

/**
 * sonare-hostd's gate adds `X-Sonare-Host-Down: 1` to the 5xx it answers itself, when the Piped
 * behind it is down: that phone is out, not just this one request.
 */
export const HOST_DOWN_HEADER = 'x-sonare-host-down';

export const saysHostDown = (statusCode: number, headers: Record<string, string | string[] | undefined>): boolean =>
  statusCode >= 500 && headers[HOST_DOWN_HEADER] === '1';
