import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from 'undici';
import { createApp } from '../../src/app.js';
import { config } from '../../src/config.js';
import { Piped, pipedAuthHeaders, pipedMediaUrl } from '../../src/upstream/piped.js';
import { signStreamToken } from '../../src/services/token.js';
import { getPipedHost } from '../../src/services/pipedHosts.js';
import { PHONE_A, PHONE_B, refused, resetPipedHosts, seedPhone, seedPipedHosts } from '../pipedHostFakes.js';

// A Piped published with Tailscale Funnel sits behind a gate that wants X-Sonare-Key
// (../sonare-piped-backend/funnel.sh). The backend sends it to Piped's host only.

describe('PIPED_KEY', () => {
  const app = createApp();
  let agent: MockAgent;
  let original: Dispatcher;
  const saved = config.PIPED_KEY;
  const savedLocal = config.PIPED_LOCAL_PROXY_URL;

  beforeEach(() => {
    config.PIPED_KEY = 'gate-key';
    // Independent of a developer's .env.
    config.PIPED_LOCAL_PROXY_URL = undefined;
    original = getGlobalDispatcher();
    agent = new MockAgent();
    agent.disableNetConnect();
    agent.enableNetConnect(/127\.0\.0\.1/);
    setGlobalDispatcher(agent);
  });

  afterEach(async () => {
    config.PIPED_KEY = saved;
    config.PIPED_LOCAL_PROXY_URL = savedLocal;
    await agent.close();
    setGlobalDispatcher(original);
  });

  it("BE-PKEY-001: only Piped's host gets the key, on any port; nothing without a key", () => {
    // pipedApiUrl() is http://localhost:8090 in tests; the proxy is localhost:8091.
    expect(pipedAuthHeaders('http://localhost:8090/streams/abc')).toEqual({ 'X-Sonare-Key': 'gate-key' });
    expect(pipedAuthHeaders('http://localhost:8091/videoplayback?id=1')).toEqual({ 'X-Sonare-Key': 'gate-key' });
    expect(pipedAuthHeaders('https://rr1---sn-abc.googlevideo.com/videoplayback')).toEqual({});
    expect(pipedAuthHeaders('https://i.ytimg.com/vi/abc/hqdefault.jpg')).toEqual({});
    expect(pipedAuthHeaders('not a url')).toEqual({});
    // The admin page's "test this URL" checks a candidate Piped: it is the base there.
    expect(pipedAuthHeaders('https://pc.tail1.ts.net/healthcheck', 'https://pc.tail1.ts.net')).toEqual({
      'X-Sonare-Key': 'gate-key',
    });
    config.PIPED_KEY = undefined;
    expect(pipedAuthHeaders('http://localhost:8090/streams/abc')).toEqual({});
  });

  it('BE-PKEY-002: API calls to Piped carry the key', async () => {
    let key: unknown;
    agent
      .get('http://localhost:8090')
      .intercept({ path: '/suggestions?query=tum', method: 'GET' })
      .reply(200, (opts) => {
        key = (opts.headers as Record<string, string>)['X-Sonare-Key'];
        return ['tum hi ho'];
      });
    expect(await Piped.suggestions('tum')).toEqual(['tum hi ho']);
    expect(key).toBe('gate-key');
  });

  it('BE-PKEY-003: the stream relay sends the key to the Piped proxy and not to googlevideo', async () => {
    const seen: Record<string, unknown> = {};
    agent
      .get('http://localhost:8091')
      .intercept({ path: '/videoplayback?id=1', method: 'GET' })
      .reply(
        206,
        (opts) => {
          seen.proxy = (opts.headers as Record<string, string>)['X-Sonare-Key'];
          return 'abcd';
        },
        { headers: { 'content-range': 'bytes 0-3/4', 'content-type': 'audio/webm' } },
      );
    agent
      .get('https://rr1---sn-abc.googlevideo.com')
      .intercept({ path: '/videoplayback?id=2', method: 'GET' })
      .reply(
        206,
        (opts) => {
          seen.google = (opts.headers as Record<string, string>)['X-Sonare-Key'];
          return 'efgh';
        },
        { headers: { 'content-range': 'bytes 0-3/4', 'content-type': 'audio/webm' } },
      );

    const viaProxy = await request(app)
      .get(`/api/v1/stream/${signStreamToken('http://localhost:8091/videoplayback?id=1')}`)
      .set('Range', 'bytes=0-3');
    expect(viaProxy.status).toBe(206);
    expect(seen.proxy).toBe('gate-key');

    const direct = await request(app)
      .get(`/api/v1/stream/${signStreamToken('https://rr1---sn-abc.googlevideo.com/videoplayback?id=2')}`)
      .set('Range', 'bytes=0-3');
    expect(direct.status).toBe(206);
    expect(seen.google).toBeUndefined();
  });

  const funnelUrl = 'https://pc.tail1.ts.net:8443/videoplayback?id=3&host=rr1---sn-abc.googlevideo.com';

  it("BE-PKEY-004: PIPED_LOCAL_PROXY_URL sends Piped's proxy urls to the local proxy, nothing else", () => {
    expect(pipedMediaUrl(funnelUrl)).toBe(funnelUrl);
    config.PIPED_LOCAL_PROXY_URL = 'http://localhost:8091';
    expect(pipedMediaUrl(funnelUrl)).toBe('http://localhost:8091/videoplayback?id=3&host=rr1---sn-abc.googlevideo.com');
    // googlevideo's own urls have no host parameter.
    const direct = 'https://rr1---sn-abc.googlevideo.com/videoplayback?id=2';
    expect(pipedMediaUrl(direct)).toBe(direct);
    expect(pipedMediaUrl('not a url')).toBe('not a url');
  });

  it('BE-PKEY-005: with Funnel on, a local relay plays from the local proxy', async () => {
    config.PIPED_LOCAL_PROXY_URL = 'http://localhost:8091';
    let reached = false;
    agent
      .get('http://localhost:8091')
      .intercept({ path: '/videoplayback?id=3&host=rr1---sn-abc.googlevideo.com', method: 'GET' })
      .reply(
        206,
        () => {
          reached = true;
          return 'abcd';
        },
        { headers: { 'content-range': 'bytes 0-3/4', 'content-type': 'audio/webm' } },
      );
    // No interceptor for pc.tail1.ts.net: going there would fail the request.
    const res = await request(app)
      .get(`/api/v1/stream/${signStreamToken(funnelUrl)}`)
      .set('Range', 'bytes=0-3');
    expect(res.status).toBe(206);
    expect(reached).toBe(true);
  });
});

// With phones registered (services/pipedHosts.ts), API calls fail over from a phone that is gone.
describe('PIPED_KEY: failover between Piped hosts', () => {
  let agent: MockAgent;
  let original: Dispatcher;
  const saved = config.PIPED_KEY;

  beforeEach(async () => {
    config.PIPED_KEY = 'gate-key';
    await resetPipedHosts();
    await seedPipedHosts([
      seedPhone(PHONE_A, { role: 'active', epoch: 1 }),
      seedPhone(PHONE_B, { role: 'standby', priority: 1 }),
    ]);
    original = getGlobalDispatcher();
    agent = new MockAgent();
    agent.disableNetConnect();
    agent.enableNetConnect(/127\.0\.0\.1/);
    setGlobalDispatcher(agent);
  });

  afterEach(async () => {
    config.PIPED_KEY = saved;
    await agent.close();
    setGlobalDispatcher(original);
  });
  afterAll(resetPipedHosts);

  const keyOf = (opts: { headers?: unknown }) => (opts.headers as Record<string, string>)['X-Sonare-Key'];

  it('BE-PHOST-020: an unreachable active phone is marked down and the call goes to the standby, with the key', async () => {
    agent.get(PHONE_A.api_url).intercept({ path: '/suggestions?query=tum', method: 'GET' }).replyWithError(refused());
    let key: unknown;
    agent
      .get(PHONE_B.api_url)
      .intercept({ path: '/suggestions?query=tum', method: 'GET' })
      .reply(200, (opts) => {
        key = keyOf(opts);
        return ['tum hi ho'];
      })
      .times(2);

    expect(await Piped.suggestions('tum')).toEqual(['tum hi ho']);
    expect(key).toBe('gate-key');
    expect(getPipedHost(PHONE_A.uuid)).toMatchObject({ status: 'down', failures: 1 });
    // The next call goes straight to B: A has no interceptor left.
    expect(await Piped.suggestions('tum')).toEqual(['tum hi ho']);
  });

  it('BE-PHOST-021: a 502 with X-Sonare-Host-Down marks the phone down and tries the next; a plain 502 retries the same one', async () => {
    agent
      .get(PHONE_A.api_url)
      .intercept({ path: '/trending?region=IN', method: 'GET' })
      .reply(502, 'Bad Gateway', { headers: { 'x-sonare-host-down': '1' } });
    agent.get(PHONE_B.api_url).intercept({ path: '/trending?region=IN', method: 'GET' }).reply(200, []);
    expect(await Piped.trending()).toEqual([]);
    expect(getPipedHost(PHONE_A.uuid)?.status).toBe('down');

    // B is in use now: a 502 of its own (an extraction failing) is retried on B and B stays up.
    agent.get(PHONE_B.api_url).intercept({ path: '/trending?region=US', method: 'GET' }).reply(502, 'oops');
    agent.get(PHONE_B.api_url).intercept({ path: '/trending?region=US', method: 'GET' }).reply(200, []);
    expect(await Piped.trending('US')).toEqual([]);
    expect(getPipedHost(PHONE_B.uuid)?.status).toBe('ok');
  });

  it('BE-PHOST-022: when the last Piped is unreachable too, the error says unreachable and names it', async () => {
    agent.get(PHONE_A.api_url).intercept({ path: '/suggestions?query=x', method: 'GET' }).replyWithError(refused());
    agent.get(PHONE_B.api_url).intercept({ path: '/suggestions?query=x', method: 'GET' }).replyWithError(refused());
    await expect(Piped.suggestions('x')).rejects.toMatchObject({
      unreachable: true,
      status: 502,
      message: `Piped is unreachable at ${PHONE_B.api_url} (ECONNREFUSED)`,
    });
    expect(getPipedHost(PHONE_B.uuid)?.status).toBe('down');
  });
});
