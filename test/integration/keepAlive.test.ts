import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createApp } from '../../src/app.js';
import { db } from '../../src/db/index.js';
import { apiUsageHourly } from '../../src/db/schema.js';
import { flushTelemetry } from '../../src/services/telemetry.js';
import { _setLastActivityForTesting, runKeepAlive } from '../../src/services/keepAlive.js';

describe('GET /api/v1/ping', () => {
  const app = createApp();

  it('BE-KEEP-004: answers ok, stays out of the request stats and is not activity; other requests are', async () => {
    const res = await request(app).get('/api/v1/ping');
    expect(res.status).toBe(200);
    expect(res.text).toBe('ok');

    await flushTelemetry();
    const rows = await db.select().from(apiUsageHourly).where(eq(apiUsageHourly.route, '/api/v1/ping'));
    expect(rows).toHaveLength(0);

    const fetchFn = vi.fn(async () => new Response('ok')) as unknown as typeof fetch;
    const longAgo = Date.now() - 60 * 60_000;

    _setLastActivityForTesting(longAgo);
    await request(app).get('/api/v1/ping');
    expect(await runKeepAlive('http://x.test/api/v1/ping', 12 * 60_000, Date.now(), fetchFn)).toBe(true);

    _setLastActivityForTesting(longAgo);
    await request(app).get('/api/v1/no-such-route');
    expect(await runKeepAlive('http://x.test/api/v1/ping', 12 * 60_000, Date.now(), fetchFn)).toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
