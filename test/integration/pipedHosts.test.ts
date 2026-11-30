import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from 'undici';
import { createApp } from '../../src/app.js';
import { config } from '../../src/config.js';
import { db } from '../../src/db/index.js';
import { pipedHosts } from '../../src/db/schema.js';
import {
  checkPipedHost,
  flushPipedHostWrites,
  getPipedHost,
  isPipedHostCheckDue,
  loadPipedHosts,
  markPipedHostDown,
  pipedHostCanonical,
  pipedHostForUrl,
  pipedHostUrlPattern,
  pipedHostsEpoch,
  runPipedHostChecks,
  signPipedHostRequest,
  verifyPipedHostSignature,
} from '../../src/services/pipedHosts.js';
import {
  NO_PIPED_URL,
  currentPipedHost,
  pipedApiUrl,
  pipedTargets,
  setPipedApiUrl,
} from '../../src/services/settings.js';
import { Piped } from '../../src/upstream/piped.js';
import { createAdminUser, createUser, isLocalTestHost } from '../factories.js';
import {
  HOST_KEY,
  PHONE_A,
  PHONE_B,
  PHONE_C,
  hostRequest,
  nextTs,
  refused,
  resetPipedHosts,
  seedPhone,
  seedPipedHosts,
} from '../pipedHostFakes.js';

const app = createApp();
const ENV_URL = 'http://localhost:8090';

describe('Piped hosts: the phones’ protocol', () => {
  const savedKey = config.PIPED_KEY;
  const savedTailnet = config.PIPED_HOSTS_TAILNET;

  beforeEach(async () => {
    config.PIPED_KEY = HOST_KEY;
    await resetPipedHosts();
  });
  afterEach(() => {
    config.PIPED_KEY = savedKey;
    config.PIPED_HOSTS_TAILNET = savedTailnet;
  });
  afterAll(resetPipedHosts);

  it('BE-PHOST-001: the canonical string and HMAC match the published test vector', () => {
    const fields = {
      uuid: PHONE_A.uuid,
      action: 'claim' as const,
      role: 'active' as const,
      api_url: PHONE_A.api_url,
      ts: 1795879141685,
    };
    expect(pipedHostCanonical(fields)).toBe(
      '11111111-1111-4111-8111-111111111111|claim|active|https://sonare-host-rmx1992.tailb61775.ts.net|1795879141685',
    );
    // printf '%s' '<canonical>' | openssl dgst -sha256 -hmac test-key -hex
    const sig = '4e8c7395729aa508ebba02b44efde3893f29d7a592cd3838759d6f46b37e98ea';
    expect(signPipedHostRequest(fields, 'test-key')).toBe(sig);
    expect(verifyPipedHostSignature(fields, sig, 'test-key')).toBe(true);
    expect(verifyPipedHostSignature(fields, sig.toUpperCase(), 'test-key')).toBe(true);
    expect(verifyPipedHostSignature(fields, sig, 'other-key')).toBe(false);
    expect(verifyPipedHostSignature({ ...fields, ts: fields.ts + 1 }, sig, 'test-key')).toBe(false);
    expect(verifyPipedHostSignature(fields, sig.slice(2), 'test-key')).toBe(false);
    expect(verifyPipedHostSignature(fields, undefined, 'test-key')).toBe(false);
  });

  it('BE-PHOST-002: a missing, wrong or tampered signature gets 401 and changes nothing', async () => {
    const missing = await request(app)
      .post('/api/v1/piped-hosts/register')
      .send({ ...PHONE_A, action: 'register', role: 'standby', ts: nextTs() });
    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe('BAD_SIGNATURE');

    const otherKey = await hostRequest(app, 'register', PHONE_A, { key: 'leaked-elsewhere' });
    expect(otherKey.status).toBe(401);

    // Signed for one URL, sent with another.
    const ts = nextTs();
    const signedFor = { ...PHONE_A, action: 'register', role: 'standby', ts } as const;
    const tampered = await request(app)
      .post('/api/v1/piped-hosts/register')
      .set('X-Sonare-Signature', signPipedHostRequest(signedFor, HOST_KEY))
      .send({ ...signedFor, api_url: 'https://sonare-host-evil.tailb61775.ts.net' });
    expect(tampered.status).toBe(401);
    expect(getPipedHost(PHONE_A.uuid)).toBeUndefined();

    const good = await hostRequest(app, 'register', PHONE_A);
    expect(good.status).toBe(200);
    expect(good.body).toEqual({ ok: true, you: 'standby', epoch: 0, active: null });
  });

  it('BE-PHOST-003: a replayed or stale ts, or one too far ahead, gets 401', async () => {
    const ts = nextTs();
    const first = await hostRequest(app, 'register', { ...PHONE_A, ts });
    expect(first.status).toBe(200);

    const again = await hostRequest(app, 'register', { ...PHONE_A, ts });
    expect(again.status).toBe(401);
    expect(again.body.error.code).toBe('REPLAYED');
    const older = await hostRequest(app, 'register', { ...PHONE_A, ts: ts - 1 });
    expect(older.body.error.code).toBe('REPLAYED');

    const past = await hostRequest(app, 'register', { ...PHONE_B, ts: Date.now() - 6 * 60_000 });
    expect(past.status).toBe(401);
    expect(past.body.error.code).toBe('CLOCK_SKEW');
    const future = await hostRequest(app, 'register', { ...PHONE_B, ts: Date.now() + 6 * 60_000 });
    expect(future.body.error.code).toBe('CLOCK_SKEW');
    expect(getPipedHost(PHONE_B.uuid)).toBeUndefined();

    const [row] = await db.select().from(pipedHosts).where(eq(pipedHosts.deviceUuid, PHONE_A.uuid));
    expect(row.lastTs).toBe(ts);
  });

  it('BE-PHOST-004: without PIPED_KEY every request gets 401', async () => {
    config.PIPED_KEY = undefined;
    const res = await hostRequest(app, 'register', PHONE_A);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('NO_PIPED_KEY');
    expect(getPipedHost(PHONE_A.uuid)).toBeUndefined();
  });

  it('BE-PHOST-005: api_url must be one of our phones on the configured tailnet', async () => {
    const bad = [
      'http://sonare-host-rmx1992.tailb61775.ts.net',
      'https://sonare-host-rmx1992.tailb61775.ts.net/',
      'https://sonare-host-rmx1992.tailb61775.ts.net:8443',
      'https://sonare-host-RMX.tailb61775.ts.net',
      'https://sonare-piped.tailb61775.ts.net',
      'https://sonare-host-rmx1992.othernet.ts.net',
      'https://sonare-host-rmx1992.tailb61775.ts.net.evil.com',
      'https://evil.com/?https://sonare-host-x.tailb61775.ts.net',
    ];
    for (const api_url of bad) {
      const res = await hostRequest(app, 'register', { ...PHONE_A, api_url });
      expect(res.status, api_url).toBe(400);
    }
    expect(getPipedHost(PHONE_A.uuid)).toBeUndefined();

    config.PIPED_HOSTS_TAILNET = 'tail0000.ts.net';
    expect(pipedHostUrlPattern().test('https://sonare-host-a.tail0000.ts.net')).toBe(true);
    expect((await hostRequest(app, 'register', PHONE_A)).status).toBe(400);
    const moved = await hostRequest(app, 'register', { ...PHONE_A, api_url: 'https://sonare-host-a.tail0000.ts.net' });
    expect(moved.status).toBe(200);
  });

  it('BE-PHOST-006: the body must match the route, and fields their formats', async () => {
    expect((await hostRequest(app, 'register', { ...PHONE_A, action: 'claim' })).status).toBe(400);
    expect((await hostRequest(app, 'claim', { ...PHONE_A, role: 'standby' })).status).toBe(400);
    expect((await hostRequest(app, 'release', { ...PHONE_A, role: 'active' })).status).toBe(400);
    expect(
      (await hostRequest(app, 'register', { ...PHONE_A, uuid: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' })).status,
    ).toBe(400);
    expect((await hostRequest(app, 'register', { ...PHONE_A, ts: String(nextTs()) })).status).toBe(400);
    expect((await hostRequest(app, 'register', { ...PHONE_A, network: '5g' })).status).toBe(400);
    expect((await hostRequest(app, 'register', { ...PHONE_A, name: '' })).status).toBe(400);
    expect(getPipedHost(PHONE_A.uuid)).toBeUndefined();
  });

  it('BE-PHOST-007: register then claim makes the phone active at epoch 1, written to the database', async () => {
    const reg = await hostRequest(app, 'register', {
      ...PHONE_A,
      priority: 5,
      version: '0.1.0',
      network: 'mobile',
      metered: true,
    });
    expect(reg.body).toEqual({ ok: true, you: 'standby', epoch: 0, active: null });

    const ts = nextTs();
    const claim = await hostRequest(app, 'claim', { ...PHONE_A, ts, network: 'wifi', metered: false });
    expect(claim.status).toBe(200);
    expect(claim.body).toEqual({
      ok: true,
      you: 'active',
      epoch: 1,
      active: { uuid: PHONE_A.uuid, name: PHONE_A.name, api_url: PHONE_A.api_url },
    });

    const [row] = await db.select().from(pipedHosts).where(eq(pipedHosts.deviceUuid, PHONE_A.uuid));
    expect(row).toMatchObject({
      role: 'active',
      epoch: 1,
      lastTs: ts,
      priority: 5,
      network: 'wifi',
      metered: false,
      status: 'ok',
    });
    // A claim without a version or priority keeps the ones registered.
    expect(row.version).toBe('0.1.0');
    expect(pipedApiUrl()).toBe(PHONE_A.api_url);
  });

  it('BE-PHOST-008: each claim takes a new epoch; the previous phone is released, or standby in standby mode', async () => {
    for (const p of [PHONE_A, PHONE_B, PHONE_C]) await hostRequest(app, 'register', p);

    expect((await hostRequest(app, 'claim', PHONE_A)).body.epoch).toBe(1);
    const handover = await hostRequest(app, 'claim', { ...PHONE_B, mode: 'handover' });
    expect(handover.body).toMatchObject({ you: 'active', epoch: 2, active: { uuid: PHONE_B.uuid } });
    expect(getPipedHost(PHONE_A.uuid)?.role).toBe('released');

    const standby = await hostRequest(app, 'claim', { ...PHONE_C, mode: 'standby' });
    expect(standby.body).toMatchObject({ you: 'active', epoch: 3, active: { uuid: PHONE_C.uuid } });
    expect(getPipedHost(PHONE_B.uuid)?.role).toBe('standby');
    expect(getPipedHost(PHONE_C.uuid)?.epoch).toBe(3);

    // Claiming again while active still counts up.
    expect((await hostRequest(app, 'claim', PHONE_C)).body.epoch).toBe(4);
    expect(pipedHostsEpoch()).toBe(4);
  });

  it('BE-PHOST-009: a phone that missed a handover hears it was superseded, and keeps its role', async () => {
    await hostRequest(app, 'register', PHONE_A);
    await hostRequest(app, 'register', PHONE_B);
    await hostRequest(app, 'claim', PHONE_A);
    await hostRequest(app, 'claim', PHONE_B);

    const stale = await hostRequest(app, 'register', { ...PHONE_A, role: 'active' });
    expect(stale.status).toBe(200);
    expect(stale.body).toEqual({
      ok: true,
      you: 'superseded',
      epoch: 2,
      active: { uuid: PHONE_B.uuid, name: PHONE_B.name, api_url: PHONE_B.api_url },
    });
    expect(getPipedHost(PHONE_A.uuid)?.role).toBe('released');

    const current = await hostRequest(app, 'register', { ...PHONE_B, role: 'active', version: '0.2.0' });
    expect(current.body).toMatchObject({ you: 'active', epoch: 2 });
    expect(getPipedHost(PHONE_B.uuid)?.version).toBe('0.2.0');
  });

  it('BE-PHOST-010: an unknown phone is told to register, never to stop; one saying it is active is taken back', async () => {
    for (const action of ['claim', 'release'] as const) {
      const res = await hostRequest(app, action, PHONE_A);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: false, you: 'unknown', epoch: 0, active: null });
    }
    expect(getPipedHost(PHONE_A.uuid)).toBeUndefined();

    // The registry was lost while A was active: A comes back as the active one.
    const back = await hostRequest(app, 'register', { ...PHONE_A, role: 'active' });
    expect(back.body).toMatchObject({ ok: true, you: 'active', epoch: 1, active: { uuid: PHONE_A.uuid } });

    // B thinks it's active too, but A is: superseded, kept as released (handover) or standby.
    const b = await hostRequest(app, 'register', { ...PHONE_B, role: 'active' });
    expect(b.body).toMatchObject({ you: 'superseded', active: { uuid: PHONE_A.uuid } });
    expect(getPipedHost(PHONE_B.uuid)?.role).toBe('released');
    const c = await hostRequest(app, 'register', { ...PHONE_C, role: 'active', mode: 'standby' });
    expect(c.body.you).toBe('superseded');
    expect(getPipedHost(PHONE_C.uuid)?.role).toBe('standby');
  });

  it('BE-PHOST-011: release, and register as standby or released, step a phone down', async () => {
    await hostRequest(app, 'register', PHONE_A);
    await hostRequest(app, 'claim', PHONE_A);
    expect(pipedApiUrl()).toBe(PHONE_A.api_url);

    const released = await hostRequest(app, 'release', PHONE_A);
    expect(released.body).toEqual({ ok: true, you: 'released', epoch: 1, active: null });
    expect(pipedApiUrl()).toBe(ENV_URL);

    expect((await hostRequest(app, 'register', { ...PHONE_A, role: 'standby' })).body.you).toBe('standby');
    expect(pipedApiUrl()).toBe(PHONE_A.api_url);
    expect((await hostRequest(app, 'register', { ...PHONE_A, role: 'released' })).body.you).toBe('released');
    expect(pipedApiUrl()).toBe(ENV_URL);
  });

  it('BE-PHOST-012: the routes are rate limited per address', async () => {
    for (let i = 0; i < 30; i++) {
      expect((await hostRequest(app, 'register', PHONE_A)).status).toBe(200);
    }
    const limited = await hostRequest(app, 'register', PHONE_A);
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
  });

  it('BE-PHOST-013: the registry survives a restart, and deleting the newest host never reuses its epoch', async () => {
    await hostRequest(app, 'register', PHONE_A);
    await hostRequest(app, 'register', PHONE_B);
    await hostRequest(app, 'claim', PHONE_A);
    await hostRequest(app, 'claim', { ...PHONE_B, mode: 'standby' });

    await loadPipedHosts();
    expect(getPipedHost(PHONE_A.uuid)).toMatchObject({ role: 'standby', epoch: 1 });
    expect(getPipedHost(PHONE_B.uuid)).toMatchObject({ role: 'active', epoch: 2 });
    expect(pipedHostsEpoch()).toBe(2);

    const { token } = await createAdminUser();
    await request(app).delete(`/api/v1/admin/piped-hosts/${PHONE_B.uuid}`).set('Authorization', `Bearer ${token}`);
    await loadPipedHosts();
    expect(pipedHostsEpoch()).toBe(2);
    expect((await hostRequest(app, 'claim', PHONE_A)).body.epoch).toBe(3);
  });
});

describe('Piped hosts: choosing one', () => {
  beforeEach(resetPipedHosts);
  afterAll(resetPipedHosts);

  it('BE-PHOST-014: pin, then the healthy active phone, then healthy standbys (unmetered first, by priority), then env', async () => {
    const D = {
      uuid: '44444444-4444-4444-8444-444444444444',
      name: 'd',
      api_url: 'https://sonare-host-d.tailb61775.ts.net',
    };
    const E = {
      uuid: '55555555-5555-4555-8555-555555555555',
      name: 'e',
      api_url: 'https://sonare-host-e.tailb61775.ts.net',
    };
    const F = {
      uuid: '66666666-6666-4666-8666-666666666666',
      name: 'f',
      api_url: 'https://sonare-host-f.tailb61775.ts.net',
    };
    await seedPipedHosts([
      seedPhone(PHONE_A, { role: 'active', epoch: 3 }),
      seedPhone(PHONE_B, { role: 'standby', metered: true, priority: 1 }),
      seedPhone(PHONE_C, { role: 'standby', priority: 50, status: 'unknown' }),
      seedPhone(D, { role: 'standby', priority: 10 }),
      seedPhone(E, { role: 'released' }),
      seedPhone(F, { role: 'standby', priority: 0, status: 'down' }),
    ]);
    const order = () => pipedTargets().map((t) => t.url);
    expect(order()).toEqual([PHONE_A.api_url, D.api_url, PHONE_C.api_url, PHONE_B.api_url, ENV_URL]);
    expect(currentPipedHost()).toEqual({ uuid: PHONE_A.uuid, name: PHONE_A.name });

    markPipedHostDown(PHONE_A.uuid, 'ECONNREFUSED');
    expect(order()).toEqual([D.api_url, PHONE_C.api_url, PHONE_B.api_url, ENV_URL]);

    await setPipedApiUrl('https://pinned.example.com');
    try {
      expect(pipedTargets()).toEqual([{ url: 'https://pinned.example.com', source: 'pin', host: null }]);
      expect(currentPipedHost()).toBe('pin');
    } finally {
      await setPipedApiUrl(null);
    }

    await resetPipedHosts();
    expect(pipedTargets()).toEqual([{ url: ENV_URL, source: 'env', host: null }]);
    expect(currentPipedHost()).toBe('env');
    expect(pipedHostForUrl('not a url')).toBeUndefined();
  });

  it('BE-PHOST-032: PIPED_API_URL off (phones only): healthy phones, then phones marked down, else none', async () => {
    const saved = config.PIPED_API_URL;
    config.PIPED_API_URL = 'off';
    try {
      expect(pipedTargets()).toEqual([{ url: NO_PIPED_URL, source: 'none', host: null }]);
      expect(currentPipedHost()).toBe('none');

      await seedPipedHosts([
        seedPhone(PHONE_A, { role: 'active', status: 'down' }),
        seedPhone(PHONE_B, { role: 'standby', priority: 5 }),
        seedPhone(PHONE_C, { role: 'released' }),
      ]);
      expect(pipedTargets().map((t) => t.url)).toEqual([PHONE_B.api_url, PHONE_A.api_url]);
      expect(currentPipedHost()).toEqual({ uuid: PHONE_B.uuid, name: PHONE_B.name });

      // Every phone down: still tried, the active one first, and never a released one.
      markPipedHostDown(PHONE_B.uuid, 'ECONNREFUSED');
      expect(pipedTargets().map((t) => t.url)).toEqual([PHONE_A.api_url, PHONE_B.api_url]);
    } finally {
      config.PIPED_API_URL = saved;
    }
  });
});

describe('Piped hosts: health checks', () => {
  let agent: MockAgent;
  let original: Dispatcher;
  const savedKey = config.PIPED_KEY;

  beforeEach(async () => {
    config.PIPED_KEY = HOST_KEY;
    await resetPipedHosts();
    original = getGlobalDispatcher();
    agent = new MockAgent();
    agent.disableNetConnect();
    agent.enableNetConnect(isLocalTestHost);
    setGlobalDispatcher(agent);
  });
  afterEach(async () => {
    config.PIPED_KEY = savedKey;
    await agent.close();
    setGlobalDispatcher(original);
  });
  afterAll(resetPipedHosts);

  it('BE-PHOST-015: the loop checks each non-released host with the key, backs off a down one, and brings it back', async () => {
    await seedPipedHosts([
      seedPhone(PHONE_A, { role: 'active' }),
      seedPhone(PHONE_B, { role: 'standby', status: 'unknown' }),
      seedPhone(PHONE_C, { role: 'released' }),
    ]);
    let keySeen: unknown;
    agent
      .get(PHONE_A.api_url)
      .intercept({ path: '/healthcheck', method: 'GET' })
      .reply(200, (opts) => {
        keySeen = (opts.headers as Record<string, string>)['X-Sonare-Key'];
        return 'OK';
      });
    agent.get(PHONE_B.api_url).intercept({ path: '/healthcheck', method: 'GET' }).replyWithError(refused());
    // No interceptor for C: checking a released phone would fail the test.

    await runPipedHostChecks();
    expect(keySeen).toBe(HOST_KEY);
    expect(getPipedHost(PHONE_A.uuid)).toMatchObject({ status: 'ok', failures: 0 });
    const b = getPipedHost(PHONE_B.uuid)!;
    expect(b).toMatchObject({ status: 'down', failures: 1 });
    expect(b.retryAt!.getTime() - Date.now()).toBeGreaterThan(50_000);
    expect(getPipedHost(PHONE_C.uuid)?.status).toBe('ok');

    // Down until its retry time: not checked before then.
    expect(isPipedHostCheckDue(b)).toBe(false);
    expect(isPipedHostCheckDue(b, b.retryAt!.getTime())).toBe(true);

    await flushPipedHostWrites();
    const [row] = await db.select().from(pipedHosts).where(eq(pipedHosts.deviceUuid, PHONE_B.uuid));
    expect(row).toMatchObject({ status: 'down', failures: 1 });

    // A second failed check doubles the wait.
    agent.get(PHONE_B.api_url).intercept({ path: '/healthcheck', method: 'GET' }).reply(503, 'no');
    expect(await checkPipedHost(PHONE_B.uuid)).toMatchObject({ ok: false, error: 'HTTP 503' });
    const b2 = getPipedHost(PHONE_B.uuid)!;
    expect(b2.failures).toBe(2);
    expect(b2.retryAt!.getTime() - Date.now()).toBeGreaterThan(110_000);

    agent.get(PHONE_A.api_url).intercept({ path: '/healthcheck', method: 'GET' }).reply(200, 'OK');
    agent.get(PHONE_B.api_url).intercept({ path: '/healthcheck', method: 'GET' }).reply(200, 'OK');
    await runPipedHostChecks(b2.retryAt!.getTime());
    expect(getPipedHost(PHONE_B.uuid)).toMatchObject({ status: 'ok', failures: 0, retryAt: null });
    await flushPipedHostWrites();
    const [back] = await db.select().from(pipedHosts).where(eq(pipedHosts.deviceUuid, PHONE_B.uuid));
    expect(back).toMatchObject({ status: 'ok', failures: 0, retryAt: null });

    expect(await checkPipedHost('99999999-9999-4999-8999-999999999999')).toBeNull();
  });

  it('BE-PHOST-016: requests failing on a host already down do not push its next check further out', async () => {
    await seedPipedHosts([seedPhone(PHONE_A, { role: 'active' })]);
    markPipedHostDown(PHONE_A.uuid, 'ECONNREFUSED');
    const first = getPipedHost(PHONE_A.uuid)!;
    markPipedHostDown(PHONE_A.uuid, 'ECONNRESET');
    markPipedHostDown(PHONE_A.uuid, 'ECONNRESET');
    expect(getPipedHost(PHONE_A.uuid)).toMatchObject({ failures: 1, retryAt: first.retryAt });
    // Unknown hosts are ignored.
    markPipedHostDown('99999999-9999-4999-8999-999999999999', 'x');
  });

  it('BE-PHOST-033: a request that gets through brings a phone marked down back at once', async () => {
    const saved = config.PIPED_API_URL;
    config.PIPED_API_URL = 'off';
    try {
      await seedPipedHosts([seedPhone(PHONE_A, { role: 'active' })]);
      markPipedHostDown(PHONE_A.uuid, 'UND_ERR_CONNECT_TIMEOUT');
      expect(getPipedHost(PHONE_A.uuid)).toMatchObject({ status: 'down', failures: 1 });

      // Phones only: the phone marked down is still the last resort, and this time it answers.
      agent.get(PHONE_A.api_url).intercept({ path: '/suggestions?query=abc', method: 'GET' }).reply(200, ['abc song']);
      expect(await Piped.suggestions('abc')).toEqual(['abc song']);
      expect(getPipedHost(PHONE_A.uuid)).toMatchObject({ status: 'ok', failures: 0, retryAt: null });
      await flushPipedHostWrites();
      const [row] = await db.select().from(pipedHosts).where(eq(pipedHosts.deviceUuid, PHONE_A.uuid));
      expect(row).toMatchObject({ status: 'ok', failures: 0, retryAt: null });

      // A Piped error that isn't the gate saying Piped is down leaves the health alone.
      markPipedHostDown(PHONE_A.uuid, 'UND_ERR_CONNECT_TIMEOUT');
      agent.get(PHONE_A.api_url).intercept({ path: '/suggestions?query=x', method: 'GET' }).reply(404, 'no').times(2);
      await expect(Piped.suggestions('x')).rejects.toThrow('404');
      expect(getPipedHost(PHONE_A.uuid)?.status).toBe('down');
    } finally {
      config.PIPED_API_URL = saved;
    }
  });
});

describe('Piped hosts: /healthz and the admin page', () => {
  let auth: { Authorization: string };
  let agent: MockAgent;
  let original: Dispatcher;
  const savedKey = config.PIPED_KEY;

  beforeEach(async () => {
    config.PIPED_KEY = HOST_KEY;
    await resetPipedHosts();
    const { token } = await createAdminUser();
    auth = { Authorization: `Bearer ${token}` };
    original = getGlobalDispatcher();
    agent = new MockAgent();
    agent.disableNetConnect();
    agent.enableNetConnect(isLocalTestHost);
    setGlobalDispatcher(agent);
  });
  afterEach(async () => {
    config.PIPED_KEY = savedKey;
    await agent.close();
    setGlobalDispatcher(original);
  });
  afterAll(resetPipedHosts);

  it('BE-PHOST-017: /healthz names the phone in use, or env', async () => {
    agent.get(ENV_URL).intercept({ path: '/healthcheck', method: 'GET' }).reply(200, 'OK');
    const none = await request(app).get('/api/v1/healthz');
    expect(none.body).toMatchObject({ piped: 'up', pipedHost: 'env' });

    await seedPipedHosts([seedPhone(PHONE_A, { role: 'active' })]);
    agent.get(PHONE_A.api_url).intercept({ path: '/healthcheck', method: 'GET' }).reply(200, 'OK');
    const phone = await request(app).get('/api/v1/healthz');
    expect(phone.body).toMatchObject({ piped: 'up', pipedHost: { uuid: PHONE_A.uuid, name: PHONE_A.name } });
  });

  it('BE-PHOST-018: the admin routes need an admin token', async () => {
    expect((await request(app).get('/api/v1/admin/piped-hosts')).status).toBe(401);
    const { token } = await createUser();
    const asUser = await request(app).get('/api/v1/admin/piped-hosts').set('Authorization', `Bearer ${token}`);
    expect(asUser.status).toBe(401);
  });

  it('BE-PHOST-019: the admin lists hosts, changes priority and role, checks and deletes one', async () => {
    await hostRequest(app, 'register', { ...PHONE_A, version: '0.1.0', network: 'mobile', metered: true });
    await hostRequest(app, 'register', PHONE_B);
    await hostRequest(app, 'claim', PHONE_A);

    const list = await request(app).get('/api/v1/admin/piped-hosts').set(auth);
    expect(list.status).toBe(200);
    expect(list.body.current).toEqual({ uuid: PHONE_A.uuid, name: PHONE_A.name });
    expect(list.body.epoch).toBe(1);
    const a = list.body.hosts.find((h: { uuid: string }) => h.uuid === PHONE_A.uuid);
    expect(a).toMatchObject({
      apiUrl: PHONE_A.api_url,
      role: 'active',
      epoch: 1,
      network: 'wifi',
      metered: false,
      status: 'ok',
      lastError: null,
    });
    expect(a.lastRequestAt).toBeGreaterThan(0);

    const prio = await request(app).patch(`/api/v1/admin/piped-hosts/${PHONE_B.uuid}`).set(auth).send({ priority: 7 });
    expect(prio.body).toMatchObject({ priority: 7, role: 'standby' });

    // Making B active: a new epoch, and A becomes standby.
    const promote = await request(app)
      .patch(`/api/v1/admin/piped-hosts/${PHONE_B.uuid}`)
      .set(auth)
      .send({ role: 'active' });
    expect(promote.body).toMatchObject({ role: 'active', epoch: 2 });
    expect(getPipedHost(PHONE_A.uuid)?.role).toBe('standby');
    expect(pipedApiUrl()).toBe(PHONE_B.api_url);
    // A finds out the next time it says anything.
    expect((await hostRequest(app, 'register', { ...PHONE_A, role: 'active' })).body.you).toBe('superseded');

    const release = await request(app)
      .patch(`/api/v1/admin/piped-hosts/${PHONE_B.uuid}`)
      .set(auth)
      .send({ role: 'released' });
    expect(release.body.role).toBe('released');
    expect(pipedApiUrl()).toBe(PHONE_A.api_url);

    expect((await request(app).patch(`/api/v1/admin/piped-hosts/${PHONE_B.uuid}`).set(auth).send({})).status).toBe(400);
    expect(
      (await request(app).patch(`/api/v1/admin/piped-hosts/${PHONE_B.uuid}`).set(auth).send({ priority: -1 })).status,
    ).toBe(400);
    expect(
      (await request(app).patch(`/api/v1/admin/piped-hosts/${PHONE_C.uuid}`).set(auth).send({ priority: 1 })).status,
    ).toBe(404);

    agent.get(PHONE_A.api_url).intercept({ path: '/healthcheck', method: 'GET' }).replyWithError(refused());
    const check = await request(app).post(`/api/v1/admin/piped-hosts/${PHONE_A.uuid}/check`).set(auth);
    expect(check.body).toMatchObject({
      ok: false,
      error: 'ECONNREFUSED',
      host: { status: 'down', lastError: 'ECONNREFUSED' },
    });
    expect((await request(app).post(`/api/v1/admin/piped-hosts/${PHONE_C.uuid}/check`).set(auth)).status).toBe(404);

    expect((await request(app).delete(`/api/v1/admin/piped-hosts/${PHONE_A.uuid}`).set(auth)).body).toEqual({
      ok: true,
    });
    expect((await request(app).delete(`/api/v1/admin/piped-hosts/${PHONE_A.uuid}`).set(auth)).status).toBe(404);
    expect(getPipedHost(PHONE_A.uuid)).toBeUndefined();
  });
});
