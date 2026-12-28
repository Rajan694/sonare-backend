import { Router } from 'express';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.js';
import { recentQueues, users } from '../../db/schema.js';
import { BadRequestError, UnauthorizedError } from '../../errors.js';
import { forgetAuthUser } from '../../middleware/auth.js';
import { waitForQueueName } from '../../services/ai/queueNames.js';
import { thumbnailSchema } from '../../services/catalogMeta.js';
import type { RecentQueue, Track } from '../../shared/apiTypes.js';
import { parseBody } from '../../validation.js';
import { trackId } from './helpers.js';

// Recent queues: the last 10 queues a user played before the current one, so starting another song
// doesn't lose the old queue. The apps save one when something else takes over the player.

export const queuesRouter = Router();

export const MAX_QUEUES = 10;
export const MAX_QUEUE_SONGS = 10;
/** An online queue that shares this much of an older one is the same queue, played again. */
const SAME_QUEUE = 0.8;
/** With at least this much of its songs left, a queue keeps the name the AI gave it. */
const SAME_NAME = 0.5;

/** Cut rather than refused: one song file with an endless title shouldn't lose the whole queue. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .transform((s) => s.slice(0, max));
const requiredText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .transform((s) => s.slice(0, max));
const optional = <T extends z.ZodTypeAny>(schema: T) => schema.nullable().optional().catch(null);

/** What the apps need to list and play a song; anything else (a file's path, for one) is dropped. */
const songSchema = z
  .object({
    id: trackId,
    title: requiredText(300),
    artist: text(300).catch(''),
    artistId: text(300).catch(''),
    album: optional(text(300)),
    albumId: optional(text(300)),
    durationMs: optional(z.number().min(0).max(86_400_000)),
    source: z.enum(['server', 'local']),
    codec: optional(text(40)),
    bitrateKbps: optional(z.number().min(0).max(100_000)),
    bitDepth: z.number().int().min(0).max(64).optional().catch(undefined),
    thumbnail: thumbnailSchema,
  })
  .transform((t): Track => ({
    ...t,
    album: t.album ?? null,
    albumId: t.albumId ?? null,
    durationMs: t.durationMs ?? null,
    playCount: 0,
    favourite: false,
    addedAt: 0,
  }));

const queueSchema = z
  .object({
    sourceKey: z.string().min(1).max(300).nullable(),
    playingFrom: z
      .object({
        kind: z.string().min(1).max(40),
        name: text(300),
        nameKey: z.string().max(100).optional(),
        nameArgs: z.record(z.string().max(40), z.union([text(300), z.number()])).optional(),
        id: z.string().max(1000).optional(),
      })
      .nullable(),
    tracks: z.array(songSchema).min(1).max(MAX_QUEUE_SONGS),
    trackCount: z.number().int().min(1).max(1_000_000),
    position: z.number().int().min(0),
    positionMs: z.number().int().min(0).max(86_400_000),
    shuffle: z.boolean(),
    repeat: z.enum(['off', 'all', 'one']),
    name: requiredText(300),
    lastPlayedAt: z.number().int().min(0),
  })
  .refine((q) => q.position < q.tracks.length, 'position must be inside tracks');

const queueId = (raw: unknown): string => {
  const id = z.string().uuid().safeParse(raw);
  if (!id.success) throw new BadRequestError('Queue ids are UUIDs');
  return id.data.toLowerCase();
};

/** How much of the longer list the two have in common, 0 to 1. */
const overlap = (a: Track[], b: Track[]): number => {
  const ids = new Set(a.map((t) => t.id));
  const other = new Set(b.map((t) => t.id));
  const shared = [...other].filter((id) => ids.has(id)).length;
  return shared / Math.max(ids.size, other.size, 1);
};

const toRecentQueue = (row: typeof recentQueues.$inferSelect): RecentQueue => ({
  id: row.id,
  sourceKey: row.sourceKey,
  playingFrom: row.playingFrom,
  tracks: row.tracks,
  trackCount: row.trackCount,
  position: row.position,
  positionMs: row.positionMs,
  shuffle: row.shuffle,
  repeat: row.repeat,
  name: row.name,
  nameState: row.nameState,
  lastPlayedAt: row.lastPlayedAt.getTime(),
});

queuesRouter.get('/queues', async (req, res) => {
  const rows = await db
    .select()
    .from(recentQueues)
    .where(eq(recentQueues.userId, req.user!.id))
    .orderBy(desc(recentQueues.lastPlayedAt))
    .limit(MAX_QUEUES);
  // The waiting list doesn't survive a restart: unnamed queues join it again here.
  for (const row of rows) if (row.nameState === 'pending') waitForQueueName(row.userId, row.id);
  res.json({ items: rows.map(toRecentQueue) });
});

queuesRouter.put('/queues/:id', async (req, res) => {
  const userId = req.user!.id;
  const id = queueId(req.params.id);
  const body = parseBody(queueSchema, req);
  // A device clock running ahead must not pin its queue to the top.
  const lastPlayedAt = new Date(Math.min(body.lastPlayedAt, Date.now()));

  const pending = await db.transaction(async (tx) => {
    // One save at a time per account: two devices could otherwise both leave an 11th queue.
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update');
    if (!user) {
      forgetAuthUser(userId);
      throw new UnauthorizedError('User no longer exists');
    }
    const rows = await tx
      .select()
      .from(recentQueues)
      .where(eq(recentQueues.userId, userId))
      .orderBy(desc(recentQueues.lastPlayedAt));

    const same = rows.filter(
      (row) =>
        row.id === id ||
        (body.sourceKey !== null
          ? row.sourceKey === body.sourceKey
          : row.sourceKey === null && overlap(row.tracks, body.tracks) >= SAME_QUEUE),
    );
    // Played since on another device: this save waited offline and has nothing newer to say.
    if (same.some((row) => row.lastPlayedAt > lastPlayedAt)) return false;

    const named = same.find((row) => row.nameState === 'ai' && overlap(row.tracks, body.tracks) >= SAME_NAME);
    const nameState = body.sourceKey !== null ? 'given' : named ? 'ai' : 'pending';
    const others = rows.filter((row) => !same.includes(row));
    const dropped = [
      ...same,
      ...others.filter((row, i) => i >= MAX_QUEUES - 1 && row.lastPlayedAt <= lastPlayedAt),
    ].map((row) => row.id);
    if (dropped.length) {
      await tx.delete(recentQueues).where(and(eq(recentQueues.userId, userId), inArray(recentQueues.id, dropped)));
    }
    // Older than all 10 kept: it would be the one to drop.
    if (others.length - (dropped.length - same.length) >= MAX_QUEUES) return false;

    await tx.insert(recentQueues).values({
      userId,
      id,
      sourceKey: body.sourceKey,
      playingFrom: body.playingFrom,
      tracks: body.tracks,
      trackCount: Math.max(body.trackCount, body.tracks.length),
      position: body.position,
      positionMs: body.positionMs,
      shuffle: body.shuffle,
      repeat: body.repeat,
      name: nameState === 'ai' && named ? named.name : body.name,
      nameState,
      lastPlayedAt,
    });
    if (nameState !== 'pending') return false;
    return { newSongs: !same.some((row) => row.id === id && overlap(row.tracks, body.tracks) === 1) };
  });

  if (pending) waitForQueueName(userId, id, pending.newSongs);
  res.json({ ok: true });
});

queuesRouter.delete('/queues/:id', async (req, res) => {
  const id = queueId(req.params.id);
  await db.delete(recentQueues).where(and(eq(recentQueues.userId, req.user!.id), eq(recentQueues.id, id)));
  res.json({ ok: true });
});
