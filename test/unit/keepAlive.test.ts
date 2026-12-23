import { afterEach, describe, expect, it, vi } from 'vitest';
import { _setLastActivityForTesting, keepAliveUrl, runKeepAlive } from '../../src/services/keepAlive.js';
import { logger } from '../../src/logger.js';

const URL_ = 'https://sonare-api.onrender.com/api/v1/ping';
const IDLE = 12 * 60_000;
const okFetch = () => vi.fn(async () => new Response('ok', { status: 200 })) as unknown as typeof fetch;

describe('keepAlive.ts', () => {
  afterEach(() => vi.restoreAllMocks());

  it('BE-KEEP-001: pings KEEP_ALIVE_URL, else RENDER_EXTERNAL_URL; off or neither means no ping', () => {
    expect(keepAliveUrl('https://api.sonare.vip', 'https://sonare-api.onrender.com')).toBe(
      'https://api.sonare.vip/api/v1/ping',
    );
    expect(keepAliveUrl(undefined, 'https://sonare-api.onrender.com')).toBe(URL_);
    expect(keepAliveUrl('off', 'https://sonare-api.onrender.com')).toBeNull();
    expect(keepAliveUrl(undefined, undefined)).toBeNull();
  });

  it('BE-KEEP-002: pings only after the idle time, then waits the idle time again', async () => {
    const t0 = 1_000_000_000;
    _setLastActivityForTesting(t0);
    const fetchFn = okFetch();

    expect(await runKeepAlive(URL_, IDLE, t0 + IDLE - 1, fetchFn)).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();

    expect(await runKeepAlive(URL_, IDLE, t0 + IDLE, fetchFn)).toBe(true);
    expect(fetchFn).toHaveBeenCalledWith(URL_, expect.objectContaining({ signal: expect.any(AbortSignal) }));

    // A minute later the ping counts as the last activity: no second ping.
    expect(await runKeepAlive(URL_, IDLE, t0 + IDLE + 60_000, fetchFn)).toBe(false);
    expect(await runKeepAlive(URL_, IDLE, t0 + 2 * IDLE, fetchFn)).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('BE-KEEP-003: a failed ping is tried again on the next tick and logged once', async () => {
    const t0 = 1_000_000_000;
    _setLastActivityForTesting(t0);
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined as never);
    const bad = vi
      .fn()
      .mockResolvedValueOnce(new Response('down', { status: 502 }))
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValueOnce(new Response('ok', { status: 200 })) as unknown as typeof fetch;

    expect(await runKeepAlive(URL_, IDLE, t0 + IDLE, bad)).toBe(false);
    expect(await runKeepAlive(URL_, IDLE, t0 + IDLE + 60_000, bad)).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(await runKeepAlive(URL_, IDLE, t0 + IDLE + 120_000, bad)).toBe(true);
    expect(bad).toHaveBeenCalledTimes(3);
  });
});
