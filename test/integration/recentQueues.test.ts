import crypto from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createApp } from '../../src/app.js';
import { db } from '../../src/db/index.js';
import { recentQueues, userSettings } from '../../src/db/schema.js';
import {
  cleanQueueName,
  resetQueueNames,
  runQueueNameBatch,
  waitForQueueName,
  waitingQueueNames,
} from '../../src/services/ai/queueNames.js';
import type { RecentQueue } from '../../src/shared/apiTypes.js';
import { createUser } from '../factories.js';
import { FIRST_URL, SECOND_URL, failure, replyJson, resetAi, stubProviders, twoProviders } from '../aiFakes.js';

const app = createApp();

const song = (id: string, over: Record<string, unknown> = {}) => ({
  id: `yt:${id}`,
  title: `Title ${id}`,
  artist: `Artist ${id}`,
  artistId: 'yt:UC1',
  album: null,
  albumId: null,
  durationMs: 200_000,
  source: 'server',
  thumbnail: 'https://i.ytimg.com/vi/x/mqdefault.jpg',
  ...over,
});
const songs = (prefix: string, n = 10) => Array.from({ length: n }, (_, i) => song(`${prefix}${i}`));

const queue = (prefix: string, over: Record<string, unknown> = {}) => ({
  sourceKey: null,
  playingFrom: { kind: 'Search', name: prefix },
  tracks: songs(prefix),
  trackCount: 10,
  position: 0,
  positionMs: 61_000,
  shuffle: false,
  repeat: 'off',
  name: `“${prefix}”`,
  lastPlayedAt: Date.now() - 60_000,
  ...over,
});

const account = async () => {
  const { user, token } = await createUser();
  const auth = { Authorization: `Bearer ${token}` };
  return {
    user,
    auth,
    save: (body: object, id: string = crypto.randomUUID()) =>
      request(app).put(`/api/v1/me/queues/${id}`).set(auth).send(body),
    list: async (): Promise<RecentQueue[]> => (await request(app).get('/api/v1/me/queues').set(auth)).body.items,
    remove: (id: string) => request(app).delete(`/api/v1/me/queues/${id}`).set(auth),
  };
};

describe('recent queues', () => {
  beforeEach(async () => {
    await resetAi();
    resetQueueNames();
  });
  afterAll(resetAi);

  it('BE-ME-088: the queue routes answer 401 when signed out', async () => {
    const id = crypto.randomUUID();
    expect((await request(app).get('/api/v1/me/queues')).status).toBe(401);
    expect((await request(app).put(`/api/v1/me/queues/${id}`).send(queue('a'))).status).toBe(401);
    expect((await request(app).delete(`/api/v1/me/queues/${id}`)).status).toBe(401);
  });

  it('BE-ME-089: a saved queue comes back with its songs, song and second, newest first', async () => {
    const me = await account();
    const id = crypto.randomUUID();
    const at = Date.now() - 5000;
    const first = await me.save(
      queue('a', { position: 3, positionMs: 42_000, shuffle: true, repeat: 'all', trackCount: 40, lastPlayedAt: at }),
      id,
    );
    expect(first.status).toBe(200);
    await me.save(queue('b', { lastPlayedAt: at + 1000 }));

    const items = await me.list();
    expect(items.map((q) => q.name)).toEqual(['“b”', '“a”']);
    expect(items[1]).toMatchObject({
      id,
      position: 3,
      positionMs: 42_000,
      shuffle: true,
      repeat: 'all',
      trackCount: 40,
      nameState: 'pending',
      lastPlayedAt: at,
      playingFrom: { kind: 'Search', name: 'a' },
    });
    expect(items[1].tracks.map((t) => t.id)).toEqual(songs('a').map((t) => t.id));
    expect(await (await account()).list()).toEqual([]);
  });

  it("BE-ME-090: only the last 10 stay, whichever order they arrive in, and only the user's own go", async () => {
    const me = await account();
    const other = await account();
    await other.save(queue('other', { lastPlayedAt: 1000 }));
    const base = Date.now() - 100_000;
    for (let i = 0; i < 11; i++) await me.save(queue(`q${i}-`, { lastPlayedAt: base + i * 1000 }));
    let names = (await me.list()).map((q) => q.name);
    expect(names).toHaveLength(10);
    expect(names).not.toContain('“q0-”');

    // An old one sent late (saved while offline) doesn't push a newer one out.
    expect((await me.save(queue('late', { lastPlayedAt: base - 1000 }))).status).toBe(200);
    names = (await me.list()).map((q) => q.name);
    expect(names).not.toContain('“late”');
    expect(names).toContain('“q1-”');
    expect(await other.list()).toHaveLength(1);
  });

  it('BE-ME-091: the same list played again updates its entry and keeps its own name', async () => {
    const me = await account();
    const list = { sourceKey: 'playlist:yt:PL1', playingFrom: { kind: 'Playlist', name: 'Road trip', id: 'yt:PL1' } };
    const at = Date.now() - 50_000;
    await me.save(queue('a', { ...list, name: 'Road trip', trackCount: 200, lastPlayedAt: at }));
    await me.save(queue('b', { lastPlayedAt: at + 1000 }));
    const id = crypto.randomUUID();
    await me.save(queue('c', { ...list, name: 'Road trip', position: 5, lastPlayedAt: at + 2000 }), id);

    const items = await me.list();
    expect(items.map((q) => q.name)).toEqual(['Road trip', '“b”']);
    expect(items[0]).toMatchObject({ id, position: 5, nameState: 'given', sourceKey: 'playlist:yt:PL1' });
    expect(items[0].playingFrom?.id).toBe('yt:PL1');
    expect(waitingQueueNames()).toBe(1);
  });

  it('BE-ME-092: an online queue sharing 8 of 10 songs replaces the older one; 7 of 10 is another queue', async () => {
    const me = await account();
    const at = Date.now() - 50_000;
    await me.save(queue('a', { lastPlayedAt: at }));
    await me.save(queue('x', { tracks: [...songs('a', 8), ...songs('x', 2)], lastPlayedAt: at + 1000 }));
    expect((await me.list()).map((q) => q.name)).toEqual(['“x”']);
    await me.save(queue('y', { tracks: [...songs('a', 7), ...songs('y', 3)], lastPlayedAt: at + 2000 }));
    expect((await me.list()).map((q) => q.name)).toEqual(['“y”', '“x”']);
  });

  it('BE-ME-093: a save older than the entry it matches changes nothing', async () => {
    const me = await account();
    const id = crypto.randomUUID();
    const at = Date.now() - 50_000;
    await me.save(queue('a', { position: 6, lastPlayedAt: at }), id);
    expect((await me.save(queue('a', { position: 1, lastPlayedAt: at - 1000 }), id)).status).toBe(200);
    expect((await me.list())[0]).toMatchObject({ position: 6, lastPlayedAt: at });
  });

  it('BE-ME-094: a time in the future counts as now', async () => {
    const me = await account();
    await me.save(queue('a', { lastPlayedAt: Date.now() + 86_400_000 }));
    expect((await me.list())[0].lastPlayedAt).toBeLessThanOrEqual(Date.now());
  });

  it("BE-ME-095: unusable queues are refused, and a file's path is never stored", async () => {
    const me = await account();
    const bad = [
      queue('a', { tracks: [] }),
      queue('a', { tracks: songs('a', 11) }),
      queue('a', { position: 10 }),
      queue('a', { repeat: 'some' }),
      queue('a', { name: ' ' }),
    ];
    for (const body of bad) expect((await me.save(body)).status).toBe(400);
    expect((await me.save(queue('a'), 'not-a-uuid')).status).toBe(400);
    expect((await me.remove('not-a-uuid')).status).toBe(400);

    const file = song('a', {
      id: 'local:abc',
      source: 'local',
      title: 'T'.repeat(400),
      localPath: '/home/someone/Music/a.mp3',
      thumbnail: 'blob:x',
    });
    expect((await me.save(queue('a', { tracks: [file], trackCount: 1 }))).status).toBe(200);
    const [saved] = (await me.list())[0].tracks;
    expect(saved.id).toBe('local:abc');
    expect(saved.title).toHaveLength(300);
    expect(saved).not.toHaveProperty('localPath');
    expect(saved).not.toHaveProperty('thumbnail');
  });

  it('BE-ME-099: a very long playlist name is cut and a long id is kept, not refused', async () => {
    const me = await account();
    const id = `local:${'f'.repeat(900)}`;
    const playingFrom = { kind: 'Album', name: 'N'.repeat(400), nameArgs: { name: 'A'.repeat(400), count: 2 }, id };
    expect((await me.save(queue('a', { sourceKey: 'album:a', playingFrom }))).status).toBe(200);
    expect((await me.list())[0].playingFrom).toEqual({
      kind: 'Album',
      name: 'N'.repeat(300),
      nameArgs: { name: 'A'.repeat(300), count: 2 },
      id,
    });
  });

  it('BE-ME-096: removing one leaves the others and other accounts alone', async () => {
    const me = await account();
    const other = await account();
    const id = crypto.randomUUID();
    await me.save(queue('a'), id);
    await me.save(queue('b'));
    await other.save(queue('a'), id);
    expect((await me.remove(id)).status).toBe(200);
    expect((await me.remove(id)).status).toBe(200);
    expect((await me.list()).map((q) => q.name)).toEqual(['“b”']);
    expect(await other.list()).toHaveLength(1);
  });

  it('BE-ME-097: two devices saving at once never leave more than 10', async () => {
    const me = await account();
    const base = Date.now() - 100_000;
    for (let i = 0; i < 9; i++) await me.save(queue(`q${i}-`, { lastPlayedAt: base + i }));
    await Promise.all([1, 2, 3, 4].map((n) => me.save(queue(`n${n}-`, { lastPlayedAt: base + 1000 + n }))));
    const rows = await db.select().from(recentQueues).where(eq(recentQueues.userId, me.user.id));
    expect(rows).toHaveLength(10);
  });

  it('BE-ME-098: deleting the account deletes its queues and what waits to be named', async () => {
    const me = await account();
    const other = await account();
    await me.save(queue('a'));
    await other.save(queue('b'));
    expect(waitingQueueNames()).toBe(2);
    const gone = await request(app).delete('/api/v1/me').set(me.auth).send({ password: 'password123' });
    expect(gone.status).toBe(200);
    expect(await db.select().from(recentQueues).where(eq(recentQueues.userId, me.user.id))).toHaveLength(0);
    expect(waitingQueueNames()).toBe(1);
  });

  it('BE-AI-038: waiting queues are named in one call, in the language of their owner', async () => {
    await twoProviders();
    const calls = stubProviders({
      [FIRST_URL]: [
        replyJson({
          names: [
            { n: 1, name: '"Late-night Hindi romance."' },
            { n: 2, name: 'Rock alternativo' },
          ],
        }),
      ],
    });
    const me = await account();
    const other = await account();
    await db.insert(userSettings).values({ userId: other.user.id, language: 'es' });
    await me.save(queue('a'));
    await other.save(queue('b'));

    expect(await runQueueNameBatch()).toBe(2);
    expect(calls).toHaveLength(1);
    const all = [...(await me.list()), ...(await other.list())];
    expect(all.map((q) => q.nameState)).toEqual(['ai', 'ai']);
    expect(all.map((q) => q.name).sort()).toEqual(['Late-night Hindi romance', 'Rock alternativo']);
    expect(waitingQueueNames()).toBe(0);

    const prompt = calls[0].body.messages[1].content;
    expect(prompt).toContain('Title a0 — Artist a0');
    expect(prompt).toContain('"language":"Spanish"');
    // Nothing that says whose they are, or what they searched for.
    for (const secret of [me.user.id, me.user.email, other.user.id, '“a”']) expect(prompt).not.toContain(secret);
  });

  it('BE-AI-039: a name that is too long, empty or already taken is not used', async () => {
    await twoProviders();
    const me = await account();
    const at = Date.now() - 50_000;
    await me.save(queue('a', { lastPlayedAt: at }));
    const calls = stubProviders({
      [FIRST_URL]: [
        replyJson({ names: [{ n: 1, name: 'Lofi rain for study' }] }),
        replyJson({ names: [{ n: 1, name: 'lofi rain for study' }] }),
      ],
    });
    expect(await runQueueNameBatch()).toBe(1);
    await me.save(queue('b', { lastPlayedAt: at + 1000 }));
    expect(await runQueueNameBatch()).toBe(0);
    expect(calls[1].body.messages[1].content).toContain('"taken":["Lofi rain for study"]');
    expect((await me.list())[0]).toMatchObject({ name: '“b”', nameState: 'pending' });

    expect(cleanQueueName('x'.repeat(31))).toBeNull();
    expect(cleanQueueName(' "" ')).toBeNull();
    expect(cleanQueueName('  “90s   rock” ')).toBe('90s rock');
  });

  it('BE-AI-040: the AI name stays while half the songs do, then the queue is named again', async () => {
    await twoProviders();
    stubProviders({ [FIRST_URL]: [replyJson({ names: [{ n: 1, name: 'First name' }] })] });
    const me = await account();
    const id = crypto.randomUUID();
    const at = Date.now() - 50_000;
    await me.save(queue('a', { lastPlayedAt: at }), id);
    await runQueueNameBatch();

    await me.save(queue('b', { tracks: [...songs('a', 5), ...songs('b', 5)], lastPlayedAt: at + 1000 }), id);
    expect((await me.list())[0]).toMatchObject({ name: 'First name', nameState: 'ai' });
    expect(waitingQueueNames()).toBe(0);
    await me.save(queue('c', { tracks: [...songs('b', 4), ...songs('c', 6)], lastPlayedAt: at + 2000 }), id);
    expect((await me.list())[0]).toMatchObject({ name: '“c”', nameState: 'pending' });
    expect(waitingQueueNames()).toBe(1);
  });

  it('BE-AI-041: with every provider failing the stand-in name stays, and listing asks again', async () => {
    await twoProviders();
    const calls = stubProviders({ [FIRST_URL]: [failure(500, 'down')], [SECOND_URL]: [failure(500, 'down')] });
    const me = await account();
    await me.save(queue('a'));
    expect(await runQueueNameBatch()).toBe(0);
    expect(calls).toHaveLength(2);
    expect((await me.list())[0]).toMatchObject({ name: '“a”', nameState: 'pending' });

    // A restart empties the waiting list; opening Recent queues fills it again.
    resetQueueNames();
    await me.list();
    expect(waitingQueueNames()).toBe(1);
  });

  it('BE-AI-042: a queue removed or saved again while the AI answered does not get that name', async () => {
    await twoProviders();
    const me = await account();
    const id = crypto.randomUUID();
    const at = Date.now() - 50_000;
    await me.save(queue('a', { lastPlayedAt: at }), id);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      await me.save(queue('a', { position: 4, lastPlayedAt: at + 1000 }), id);
      return replyJson({ names: [{ n: 1, name: 'Old songs' }] });
    });
    expect(await runQueueNameBatch()).toBe(0);
    expect((await me.list())[0]).toMatchObject({ name: '“a”', nameState: 'pending', position: 4 });

    await me.remove(id);
    expect(await runQueueNameBatch()).toBe(0);
    expect(await me.list()).toEqual([]);
  });

  it('BE-AI-043: after three answers without a usable name, listing asks again only hours later', async () => {
    await twoProviders();
    const calls = stubProviders({ [FIRST_URL]: Array.from({ length: 9 }, () => replyJson({ names: [] })) });
    const me = await account();
    const id = crypto.randomUUID();
    const at = Date.now() - 50_000;
    await me.save(queue('a', { lastPlayedAt: at }), id);
    const askUntilQuiet = async () => {
      const before = calls.length;
      for (let i = 0; i < 5; i++) {
        await me.list();
        await runQueueNameBatch();
      }
      return calls.length - before;
    };
    expect(await askUntilQuiet()).toBe(3);

    // The same songs again are no reason to ask; other songs are, and so is time.
    await me.save(queue('a', { position: 2, lastPlayedAt: at + 1000 }), id);
    expect(await askUntilQuiet()).toBe(0);
    await me.save(queue('b', { lastPlayedAt: at + 2000 }), id);
    expect(await askUntilQuiet()).toBe(3);

    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 6 * 60 * 60_000 + 1000);
    // What listing does for each unnamed queue; the sign-in itself would have run out by now.
    waitForQueueName(me.user.id, id);
    expect(waitingQueueNames()).toBe(1);
  });
});
