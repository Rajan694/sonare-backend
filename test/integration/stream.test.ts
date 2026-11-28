import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from 'undici';
import { samplePipedStream, isLocalTestHost } from '../factories.js';
import { signStreamToken } from '../../src/services/token.js';
import type { PipedStream } from '../../src/upstream/piped.types.js';
import { config } from '../../src/config.js';
import { pipedRelayUrl } from '../../src/upstream/piped.js';
import { getPipedHost } from '../../src/services/pipedHosts.js';
import { PHONE_A, PHONE_B, refused, resetPipedHosts, seedPhone, seedPipedHosts } from '../pipedHostFakes.js';

describe('Stream relay & stream tokens', () => {
  const app = createApp();
  let mockAgent: MockAgent | null = null;
  let originalDispatcher: Dispatcher;

  beforeEach(() => {
    originalDispatcher = getGlobalDispatcher();
    mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    mockAgent.enableNetConnect(isLocalTestHost);
    setGlobalDispatcher(mockAgent);
  });

  afterEach(async () => {
    if (mockAgent) {
      await mockAgent.close();
      mockAgent = null;
    }
    setGlobalDispatcher(originalDispatcher);
  });

  it('BE-STREAM-001: GET /api/v1/tracks/:id/stream returns signed stream URL and stream metadata', async () => {
    const pipedMock = mockAgent!.get('http://localhost:8090');
    pipedMock.intercept({ path: '/streams/streamTrack1', method: 'GET' }).reply(200, samplePipedStream('streamTrack1'));

    const res = await request(app).get('/api/v1/tracks/yt:streamTrack1/stream');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('url');
    expect(res.body).toHaveProperty('mimeType');
    expect(res.body).toHaveProperty('bitrateKbps');
    expect(res.body).toHaveProperty('expiresAt');
    expect(res.body.url).toMatch(/^\/api\/v1\/stream\//);
  });

  it('BE-STREAM-002: GET /api/v1/tracks/:id/stream respects quality=low query parameter', async () => {
    const pipedMock = mockAgent!.get('http://localhost:8090');
    pipedMock.intercept({ path: '/streams/streamLow', method: 'GET' }).reply(200, samplePipedStream('streamLow'));

    const res = await request(app).get('/api/v1/tracks/yt:streamLow/stream?quality=low');
    expect(res.status).toBe(200);
    expect(res.body.bitrateKbps).toBeLessThanOrEqual(160);
  });

  it('BE-STREAM-003: GET /api/v1/tracks/:id/stream respects format=mp4a query parameter', async () => {
    const pipedMock = mockAgent!.get('http://localhost:8090');
    pipedMock.intercept({ path: '/streams/streamMp4a', method: 'GET' }).reply(200, samplePipedStream('streamMp4a'));

    const res = await request(app).get('/api/v1/tracks/yt:streamMp4a/stream?format=mp4a');
    expect(res.status).toBe(200);
    expect(res.body.mimeType).toContain('mp4');
  });

  it('BE-STREAM-004: GET /api/v1/tracks/:id/stream throws 503 if no audio streams are present', async () => {
    const emptyStream = samplePipedStream('noAudio');
    emptyStream.audioStreams = [];
    const pipedMock = mockAgent!.get('http://localhost:8090');
    pipedMock.intercept({ path: '/streams/noAudio', method: 'GET' }).reply(200, emptyStream);

    const res = await request(app).get('/api/v1/tracks/yt:noAudio/stream');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('NO_AUDIO_STREAM');
  });

  it('BE-STREAM-005: GET /api/v1/stream/:token streams audio chunks from upstream', async () => {
    const targetUrl = 'https://googlevideo.mock/audio/stream1.opus';
    const streamToken = signStreamToken(targetUrl, 3600000);

    const audioMock = mockAgent!.get('https://googlevideo.mock');
    audioMock
      .intercept({ path: '/audio/stream1.opus', method: 'GET' })
      .reply(200, Buffer.from('RIFF....mockaudiobytes'), {
        headers: {
          'content-type': 'audio/webm',
          'content-length': '22',
        },
      });

    const res = await request(app).get(`/api/v1/stream/${streamToken}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('audio');
  });

  it('BE-STREAM-006: GET /api/v1/stream/:token forwards HTTP Range header to upstream for audio seeking', async () => {
    const targetUrl = 'https://googlevideo.mock/audio/range.opus';
    const streamToken = signStreamToken(targetUrl, 3600000);

    const audioMock = mockAgent!.get('https://googlevideo.mock');
    audioMock
      .intercept({
        path: '/audio/range.opus',
        method: 'GET',
        headers: { range: 'bytes=100-200' },
      })
      .reply(206, Buffer.alloc(101), {
        headers: {
          'content-type': 'audio/webm',
          'content-range': 'bytes 100-200/1000',
          'content-length': '101',
        },
      });

    const res = await request(app).get(`/api/v1/stream/${streamToken}`).set('Range', 'bytes=100-200');

    expect(res.status).toBe(206);
    expect(res.headers['content-range']).toBe('bytes 100-200/1000');
  });

  it('BE-STREAM-007: GET /api/v1/stream/:token rejects invalid or forged stream token with 500 or error handler', async () => {
    const res = await request(app).get('/api/v1/stream/invalid_or_corrupt_stream_token');
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});

describe('Stream relay: mid-stream failover', () => {
  const app = createApp();
  let mockAgent: MockAgent | null = null;
  let originalDispatcher: Dispatcher;

  beforeEach(() => {
    originalDispatcher = getGlobalDispatcher();
    mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    mockAgent.enableNetConnect(isLocalTestHost);
    setGlobalDispatcher(mockAgent);
  });

  afterEach(async () => {
    if (mockAgent) {
      await mockAgent.close();
      mockAgent = null;
    }
    setGlobalDispatcher(originalDispatcher);
  });

  it('BE-STREAM-MID-001: stream relay handles 403 by refreshing stream from piped and swapping url', async () => {
    const originalDeadUrl = 'https://googlevideo.mock/audio/dead.opus';
    const streamToken = signStreamToken(originalDeadUrl, 3600000, { vid: 'failVid1', itag: 251 });

    const deadMock = mockAgent!.get('https://googlevideo.mock');
    deadMock.intercept({ path: '/audio/dead.opus', method: 'GET' }).reply(403, '');

    const pipedMock = mockAgent!.get('http://localhost:8090');
    const refreshed = samplePipedStream('failVid1');
    refreshed.audioStreams[0].url = 'https://googlevideo-fresh.mock/audio/fresh.opus';
    refreshed.audioStreams[0].itag = 251;
    pipedMock.intercept({ path: '/streams/failVid1', method: 'GET' }).reply(200, refreshed);

    const freshMock = mockAgent!.get('https://googlevideo-fresh.mock');
    freshMock.intercept({ path: '/audio/fresh.opus', method: 'GET' }).reply(200, Buffer.alloc(100), {
      headers: { 'content-type': 'audio/webm', 'content-length': '100' },
    });

    const res = await request(app).get(`/api/v1/stream/${streamToken}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('audio/webm');
  });

  it('BE-STREAM-MID-002: stream relay handles upstream 500 cleanly with 502 UPSTREAM_ERROR', async () => {
    const url = 'https://googlevideo.mock/audio/error500.opus';
    const streamToken = signStreamToken(url, 3600000);

    const deadMock = mockAgent!.get('https://googlevideo.mock');
    deadMock.intercept({ path: '/audio/error500.opus', method: 'GET' }).reply(500, '');

    const res = await request(app).get(`/api/v1/stream/${streamToken}`);
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('UPSTREAM_ERROR');
  });
});

describe('Stream: ranges & quality selection', () => {
  const app = createApp();
  let mockAgent: MockAgent | null = null;
  let originalDispatcher: Dispatcher;

  beforeEach(() => {
    originalDispatcher = getGlobalDispatcher();
    mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    mockAgent.enableNetConnect(isLocalTestHost);
    setGlobalDispatcher(mockAgent);
  });

  afterEach(async () => {
    if (mockAgent) {
      await mockAgent.close();
      mockAgent = null;
    }
    setGlobalDispatcher(originalDispatcher);
  });

  it('BE-RESIL-002: GET /api/v1/stream/:token with valid range request returns audio slice', async () => {
    const targetUrl = 'https://googlevideo.mock/audio/slice.opus';
    const streamToken = signStreamToken(targetUrl, 3600000);

    const audioMock = mockAgent!.get('https://googlevideo.mock');
    audioMock
      .intercept({
        path: '/audio/slice.opus',
        method: 'GET',
        headers: { range: 'bytes=0-1023' },
      })
      .reply(206, Buffer.alloc(1024), {
        headers: {
          'content-type': 'audio/webm',
          'content-range': 'bytes 0-1023/10000',
          'content-length': '1024',
        },
      });

    const res = await request(app).get(`/api/v1/stream/${streamToken}`).set('Range', 'bytes=0-1023');

    expect(res.status).toBe(206);
    expect(res.headers['content-length']).toBe('1024');
  });

  it('BE-RESIL-004: GET /api/v1/tracks/:id/stream handles quality=high request correctly', async () => {
    const pipedMock = mockAgent!.get('http://localhost:8090');
    pipedMock.intercept({ path: '/streams/highQual', method: 'GET' }).reply(200, samplePipedStream('highQual'));

    const res = await request(app).get('/api/v1/tracks/yt:highQual/stream?quality=high');
    expect(res.status).toBe(200);
    expect(res.body.bitrateKbps).toBeGreaterThan(0);
  });

  it('BE-RESIL-005: GET /api/v1/tracks/:id/stream handles quality=normal request correctly', async () => {
    const pipedMock = mockAgent!.get('http://localhost:8090');
    pipedMock.intercept({ path: '/streams/normalQual', method: 'GET' }).reply(200, samplePipedStream('normalQual'));

    const res = await request(app).get('/api/v1/tracks/yt:normalQual/stream?quality=normal');
    expect(res.status).toBe(200);
    expect(res.body.bitrateKbps).toBeGreaterThan(0);
  });

  it('BE-RESIL-006: GET /api/v1/tracks/:id/stream handles muxed video stream fallback when no separate audio streams exist', async () => {
    const videoOnly = samplePipedStream('muxedVid');
    videoOnly.audioStreams = [];
    videoOnly.videoStreams = [
      {
        url: 'https://video.google.mock/muxed.mp4',
        format: 'mp4',
        quality: '720p',
        mimeType: 'video/mp4; codecs="avc1.4d401f, mp4a.40.2"',
        codec: 'mp4a.40.2',
        videoOnly: false,
        itag: 18,
        bitrate: 500000,
        contentLength: 10000000,
      } as PipedStream,
    ];

    const pipedMock = mockAgent!.get('http://localhost:8090');
    pipedMock.intercept({ path: '/streams/muxedVid', method: 'GET' }).reply(200, videoOnly);

    const res = await request(app).get('/api/v1/tracks/yt:muxedVid/stream');
    expect(res.status).toBe(200);
    expect(res.body.muxed).toBe(true);
  });
});

describe('Stream: unsatisfiable ranges', () => {
  const app = createApp();
  let mockAgent: MockAgent | null = null;
  let originalDispatcher: Dispatcher;

  beforeEach(() => {
    originalDispatcher = getGlobalDispatcher();
    mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    mockAgent.enableNetConnect(isLocalTestHost);
    setGlobalDispatcher(mockAgent);
  });

  afterEach(async () => {
    if (mockAgent) {
      await mockAgent.close();
      mockAgent = null;
    }
    setGlobalDispatcher(originalDispatcher);
  });

  it('BE-APP-011: GET /api/v1/stream/:token handles 416 range requests correctly', async () => {
    const targetUrl = 'https://googlevideo.mock/audio/past_end.opus';
    const token = signStreamToken(targetUrl, 3600000);

    const audioMock = mockAgent!.get('https://googlevideo.mock');
    audioMock
      .intercept({
        path: '/audio/past_end.opus',
        method: 'GET',
        headers: { range: 'bytes=5000-' },
      })
      .reply(416, '');

    audioMock
      .intercept({
        path: '/audio/past_end.opus',
        method: 'GET',
        headers: { range: 'bytes=0-1' },
      })
      .reply(206, Buffer.alloc(2), {
        headers: {
          'content-range': 'bytes 0-1/5000',
        },
      });

    const res = await request(app).get(`/api/v1/stream/${token}`).set('Range', 'bytes=5000-');

    expect(res.status).toBe(416);
    expect(res.headers['content-range']).toBe('bytes */5000');
  });
});

// Phones hosting Piped (services/pipedHosts.ts): stream urls name the proxy of the phone that
// extracted them, https://<phone>:8443/...&host=<googlevideo>. The relay sends them to the
// current Piped's proxy, and gets past a phone that went away.
describe('Stream relay: Piped hosts', () => {
  const app = createApp();
  let mockAgent: MockAgent;
  let originalDispatcher: Dispatcher;
  const savedKey = config.PIPED_KEY;
  const savedEnv = config.PIPED_API_URL;
  const savedLocal = config.PIPED_LOCAL_PROXY_URL;

  const proxyOf = (apiUrl: string) => `${apiUrl}:8443`;
  // The relay remembers a refreshed url per token url, so each case has its own.
  const pathFor = (id: string) => `/videoplayback?id=${id}&host=rr1---sn-abc.googlevideo.com`;
  const path = pathFor('9');
  const fromA = `${proxyOf(PHONE_A.api_url)}${path}`;
  const audio = { headers: { 'content-type': 'audio/webm', 'content-range': 'bytes 0-3/4' } };

  beforeEach(async () => {
    config.PIPED_KEY = 'gate-key';
    config.PIPED_LOCAL_PROXY_URL = undefined;
    await resetPipedHosts();
    originalDispatcher = getGlobalDispatcher();
    mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    mockAgent.enableNetConnect(isLocalTestHost);
    setGlobalDispatcher(mockAgent);
  });

  afterEach(async () => {
    config.PIPED_KEY = savedKey;
    config.PIPED_API_URL = savedEnv;
    config.PIPED_LOCAL_PROXY_URL = savedLocal;
    await mockAgent.close();
    setGlobalDispatcher(originalDispatcher);
  });
  afterAll(resetPipedHosts);

  it("BE-PHOST-023: a token from a phone that handed over plays from the current phone's proxy, with the key", async () => {
    await seedPipedHosts([
      seedPhone(PHONE_A, { role: 'released', epoch: 1 }),
      seedPhone(PHONE_B, { role: 'active', epoch: 2 }),
    ]);
    let key: unknown;
    mockAgent
      .get(proxyOf(PHONE_B.api_url))
      .intercept({ path, method: 'GET' })
      .reply(
        206,
        (opts) => {
          key = (opts.headers as Record<string, string>)['X-Sonare-Key'];
          return 'abcd';
        },
        audio,
      );
    // No interceptor for A's proxy: going there would fail the request.
    const res = await request(app)
      .get(`/api/v1/stream/${signStreamToken(fromA)}`)
      .set('Range', 'bytes=0-3');
    expect(res.status).toBe(206);
    expect(key).toBe('gate-key');
  });

  it("BE-PHOST-024: only Funnel proxy urls are rewritten, to the env laptop's proxy when no phone is up", async () => {
    // No phones: env PIPED_API_URL, here the laptop's Funnel, is the current Piped.
    config.PIPED_API_URL = 'https://sonare-piped.tailb61775.ts.net';
    expect(pipedRelayUrl(fromA)).toBe(`https://sonare-piped.tailb61775.ts.net:8443${path}`);
    const google = 'https://rr1---sn-abc.googlevideo.com/videoplayback?id=2';
    expect(pipedRelayUrl(google)).toBe(google);
    const noHostParam = `${proxyOf(PHONE_A.api_url)}/videoplayback?id=9`;
    expect(pipedRelayUrl(noHostParam)).toBe(noHostParam);
    const publicPiped = `https://proxy.example.com:8443${path}`;
    expect(pipedRelayUrl(publicPiped)).toBe(publicPiped);
    expect(pipedRelayUrl('not a url')).toBe('not a url');

    // A local env Piped has no telling proxy origin; PIPED_LOCAL_PROXY_URL still applies to it...
    config.PIPED_API_URL = 'http://localhost:8090';
    config.PIPED_LOCAL_PROXY_URL = 'http://localhost:8091';
    expect(pipedRelayUrl(fromA)).toBe(`http://localhost:8091${path}`);
    // ...but not to a phone's proxy.
    await seedPipedHosts([seedPhone(PHONE_B, { role: 'active', epoch: 1 })]);
    expect(pipedRelayUrl(fromA)).toBe(`${proxyOf(PHONE_B.api_url)}${path}`);
  });

  it('BE-PHOST-025: an unreachable phone is marked down and the relay plays a fresh url from the next Piped', async () => {
    await seedPipedHosts([seedPhone(PHONE_A, { role: 'active', epoch: 1 })]);
    const gone = pathFor('25');
    mockAgent.get(proxyOf(PHONE_A.api_url)).intercept({ path: gone, method: 'GET' }).replyWithError(refused());
    const fresh = samplePipedStream('hostGone1');
    fresh.audioStreams[0].url = 'https://googlevideo-fresh.mock/audio/fresh.opus';
    mockAgent.get('http://localhost:8090').intercept({ path: '/streams/hostGone1', method: 'GET' }).reply(200, fresh);
    mockAgent
      .get('https://googlevideo-fresh.mock')
      .intercept({ path: '/audio/fresh.opus', method: 'GET' })
      .reply(200, Buffer.alloc(100), { headers: { 'content-type': 'audio/webm', 'content-length': '100' } });

    const token = signStreamToken(`${proxyOf(PHONE_A.api_url)}${gone}`, 3600_000, { vid: 'hostGone1', itag: 251 });
    const res = await request(app).get(`/api/v1/stream/${token}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('audio/webm');
    expect(getPipedHost(PHONE_A.uuid)?.status).toBe('down');
  });

  it('BE-PHOST-026: a host-down 502 from the proxy is handled the same way; with nothing to refresh, 502 not 500', async () => {
    await seedPipedHosts([seedPhone(PHONE_A, { role: 'active', epoch: 1 })]);
    const down = pathFor('26');
    mockAgent
      .get(proxyOf(PHONE_A.api_url))
      .intercept({ path: down, method: 'GET' })
      .reply(502, 'proxy down', { headers: { 'x-sonare-host-down': '1' } });
    const fresh = samplePipedStream('hostGone2');
    fresh.audioStreams[0].url = 'https://googlevideo-fresh.mock/audio/fresh2.opus';
    mockAgent.get('http://localhost:8090').intercept({ path: '/streams/hostGone2', method: 'GET' }).reply(200, fresh);
    mockAgent
      .get('https://googlevideo-fresh.mock')
      .intercept({ path: '/audio/fresh2.opus', method: 'GET' })
      .reply(206, 'abcd', audio);
    const token = signStreamToken(`${proxyOf(PHONE_A.api_url)}${down}`, 3600_000, { vid: 'hostGone2', itag: 251 });
    const res = await request(app).get(`/api/v1/stream/${token}`).set('Range', 'bytes=0-3');
    expect(res.status).toBe(206);
    expect(getPipedHost(PHONE_A.uuid)?.status).toBe('down');

    // An old token without a video id can't be refreshed: a clear 502, not a 500.
    await seedPipedHosts([seedPhone(PHONE_B, { role: 'standby', priority: 1 })]);
    const bare26 = pathFor('26-bare');
    mockAgent.get(proxyOf(PHONE_B.api_url)).intercept({ path: bare26, method: 'GET' }).replyWithError(refused());
    const bare = await request(app).get(`/api/v1/stream/${signStreamToken(`${proxyOf(PHONE_A.api_url)}${bare26}`)}`);
    expect(bare.status).toBe(502);
    expect(bare.body.error.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(getPipedHost(PHONE_B.uuid)?.status).toBe('down');
  });
});
