import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from 'undici';
import { createApp } from '../../src/app.js';
import { config } from '../../src/config.js';
import { getPipedHost } from '../../src/services/pipedHosts.js';
import { pipedHostActionTimeoutMs, pipedHostControlTimeouts } from '../../src/services/pipedHostControl.js';
import { createAdminUser, createUser, isLocalTestHost } from '../factories.js';
import { HOST_KEY, PHONE_A, PHONE_C, refused, resetPipedHosts, seedPhone, seedPipedHosts } from '../pipedHostFakes.js';

// The admin page's remote control of a phone: /admin/piped-hosts/:uuid/live and /actions/:action,
// forwarded to sonare-hostd's /_sonare/* (sonare-piped-host docs/CONTROL-API.md).

const app = createApp();

const LIVE = {
  version: '0.2.0',
  host: { uuid: PHONE_A.uuid, name: 'Realme X2', hostname: 'sonare-host-rmx1992', mode: 'handover', priority: 100 },
  phase: 'serving',
  serving: true,
  publicUrl: PHONE_A.api_url,
  parts: [{ name: 'piped', state: 'running', pid: 123, restarts: 0, lastError: '' }],
  device: {
    model: 'RMX1992',
    battery: { level: 91, temperature: 33.1, charging: true, health: 'GOOD' },
    network: { type: 'wifi', metered: false },
    data: { month: '2026-11', wifiBytes: 120_000_000, mobileBytes: 0 },
  },
};

describe('Piped hosts: remote control from the admin page', () => {
  let auth: { Authorization: string };
  let agent: MockAgent;
  let original: Dispatcher;
  const savedKey = config.PIPED_KEY;
  const savedTimeouts = { ...pipedHostControlTimeouts };

  const phone = () => agent.get(PHONE_A.api_url);
  const withKey = (path: string, method: 'GET' | 'POST') => ({ path, method, headers: { 'x-sonare-key': HOST_KEY } });

  beforeEach(async () => {
    config.PIPED_KEY = HOST_KEY;
    await resetPipedHosts();
    await seedPipedHosts([seedPhone(PHONE_A, { role: 'active' })]);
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
    Object.assign(pipedHostControlTimeouts, savedTimeouts);
    await agent.close();
    setGlobalDispatcher(original);
  });
  afterAll(resetPipedHosts);

  it('BE-PHOST-027: /live reads the phone’s /_sonare/status with the key; admin only; unknown phone 404', async () => {
    phone().intercept(withKey('/_sonare/status', 'GET')).reply(200, LIVE);
    const before = Date.now();
    const res = await request(app).get(`/api/v1/admin/piped-hosts/${PHONE_A.uuid}/live`).set(auth);
    expect(res.status).toBe(200);
    expect(res.body.live).toEqual(LIVE);
    expect(res.body.fetchedAt).toBeGreaterThanOrEqual(before);
    expect(res.body.ms).toBeGreaterThanOrEqual(0);

    expect((await request(app).get(`/api/v1/admin/piped-hosts/${PHONE_C.uuid}/live`).set(auth)).status).toBe(404);
    expect((await request(app).get(`/api/v1/admin/piped-hosts/${PHONE_A.uuid}/live`)).status).toBe(401);
    const { token } = await createUser();
    const asUser = { Authorization: `Bearer ${token}` };
    expect((await request(app).get(`/api/v1/admin/piped-hosts/${PHONE_A.uuid}/live`).set(asUser)).status).toBe(401);
    expect(
      (await request(app).post(`/api/v1/admin/piped-hosts/${PHONE_A.uuid}/actions/connect`).set(asUser)).status,
    ).toBe(401);
  });

  it('BE-PHOST-028: /live answers 502 for a phone that is unreachable, slow, too old or not sending JSON', async () => {
    const live = () => request(app).get(`/api/v1/admin/piped-hosts/${PHONE_A.uuid}/live`).set(auth);

    phone().intercept(withKey('/_sonare/status', 'GET')).replyWithError(refused());
    expect((await live()).body).toEqual({ error: { code: 'UPSTREAM_UNAVAILABLE', message: 'ECONNREFUSED' } });
    // Reading the status is not a health check: the registry's health is left to /healthcheck.
    expect(getPipedHost(PHONE_A.uuid)?.status).toBe('ok');

    pipedHostControlTimeouts.live = 100;
    phone().intercept(withKey('/_sonare/status', 'GET')).reply(200, LIVE).delay(1_000);
    expect((await live()).body).toEqual({ error: { code: 'UPSTREAM_UNAVAILABLE', message: 'No answer in 100 ms' } });

    phone().intercept(withKey('/_sonare/status', 'GET')).reply(404, '404 page not found');
    expect((await live()).body).toEqual({
      error: {
        code: 'UPSTREAM_ERROR',
        message: 'The phone answered HTTP 404: its sonare-hostd is too old for remote control',
      },
    });

    phone().intercept(withKey('/_sonare/status', 'GET')).reply(403, 'forbidden');
    expect((await live()).body.error.message).toBe('The phone answered HTTP 403: it has a different PIPED_KEY');
    // As the real phone answers a backend with no key at all.
    config.PIPED_KEY = undefined;
    phone().intercept({ path: '/_sonare/status', method: 'GET' }).reply(403, 'forbidden');
    expect((await live()).body.error.message).toBe(
      'The phone answered HTTP 403: this server has no PIPED_KEY to send it',
    );
    config.PIPED_KEY = HOST_KEY;

    phone().intercept(withKey('/_sonare/status', 'GET')).reply(200, '<html>not status</html>');
    const notJson = await live();
    expect(notJson.status).toBe(502);
    expect(notJson.body.error).toEqual({ code: 'UPSTREAM_ERROR', message: 'The phone’s status is not JSON' });
  });

  it('BE-PHOST-029: each action is POSTed to /_sonare/<action> with the key, and the phone’s answer passed through', async () => {
    const act = (action: string) =>
      request(app).post(`/api/v1/admin/piped-hosts/${PHONE_A.uuid}/actions/${action}`).set(auth);

    phone().intercept(withKey('/_sonare/connect', 'POST')).reply(202, { status: 'connecting' });
    const connect = await act('connect');
    expect([connect.status, connect.body]).toEqual([202, { status: 'connecting' }]);

    phone().intercept(withKey('/_sonare/disconnect', 'POST')).reply(200, { status: 'stopped' });
    const disconnect = await act('disconnect');
    expect([disconnect.status, disconnect.body]).toEqual([200, { status: 'stopped' }]);

    const result = { at: '2026-11-28T10:00:00Z', ok: true, steps: [{ name: 'search', ok: true, ms: 870 }] };
    phone().intercept(withKey('/_sonare/check', 'POST')).reply(200, result);
    expect((await act('check')).body).toEqual(result);

    phone().intercept(withKey('/_sonare/check', 'POST')).reply(409, { error: 'not serving' });
    const notServing = await act('check');
    expect([notServing.status, notServing.body]).toEqual([409, { error: 'not serving' }]);

    phone().intercept(withKey('/_sonare/update', 'POST')).reply(202, { status: 'updating' });
    expect((await act('update')).status).toBe(202);

    // An empty 2xx is still a success.
    phone().intercept(withKey('/_sonare/update', 'POST')).reply(204, '');
    expect((await act('update')).status).toBe(204);
  });

  it('BE-PHOST-030: an unknown action gets 400, an unknown phone 404, an unreachable or refusing phone 502', async () => {
    const act = (action: string, uuid = PHONE_A.uuid) =>
      request(app).post(`/api/v1/admin/piped-hosts/${uuid}/actions/${action}`).set(auth);

    const bad = await act('reboot');
    expect([bad.status, bad.body.error.code]).toEqual([400, 'BAD_REQUEST']);
    expect((await act('reboot', PHONE_C.uuid)).status).toBe(400);
    expect((await act('connect', PHONE_C.uuid)).status).toBe(404);

    phone().intercept(withKey('/_sonare/connect', 'POST')).replyWithError(refused());
    expect((await act('connect')).body).toEqual({ error: { code: 'UPSTREAM_UNAVAILABLE', message: 'ECONNREFUSED' } });

    // The phone's 401 must not reach the page as a 401, which would sign the admin out.
    phone().intercept(withKey('/_sonare/connect', 'POST')).reply(401, { error: 'unauthorized' });
    const refusing = await act('connect');
    expect(refusing.status).toBe(502);
    expect(refusing.body.error).toEqual({
      code: 'UPSTREAM_ERROR',
      message: 'The phone answered HTTP 401: it has a different PIPED_KEY',
    });

    phone().intercept(withKey('/_sonare/disconnect', 'POST')).reply(404, 'not found');
    expect((await act('disconnect')).body.error.message).toMatch(/too old for remote control/);

    expect(pipedHostActionTimeoutMs('check')).toBe(200_000);
    expect(pipedHostActionTimeoutMs('connect')).toBe(15_000);
    pipedHostControlTimeouts.other = 100;
    phone().intercept(withKey('/_sonare/update', 'POST')).reply(202, { status: 'updating' }).delay(1_000);
    expect((await act('update')).body).toEqual({
      error: { code: 'UPSTREAM_UNAVAILABLE', message: 'No answer in 100 ms' },
    });
  });

  it('BE-PHOST-031: actions are rate limited per admin', async () => {
    phone().intercept(withKey('/_sonare/update', 'POST')).reply(202, { status: 'updating' }).times(20);
    for (let i = 0; i < 20; i += 1) {
      const ok = await request(app).post(`/api/v1/admin/piped-hosts/${PHONE_A.uuid}/actions/update`).set(auth);
      expect(ok.status).toBe(202);
    }
    const limited = await request(app).post(`/api/v1/admin/piped-hosts/${PHONE_A.uuid}/actions/update`).set(auth);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    // Reading the status is not limited.
    phone().intercept(withKey('/_sonare/status', 'GET')).reply(200, LIVE);
    expect((await request(app).get(`/api/v1/admin/piped-hosts/${PHONE_A.uuid}/live`).set(auth)).status).toBe(200);
  });
});
