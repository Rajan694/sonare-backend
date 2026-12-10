import { Router } from 'express';
import { db } from '../../db/index.js';
import { playerState } from '../../db/schema.js';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { parseBody } from '../../validation.js';
import { refId, trackRef } from './helpers.js';

export const playerStateRouter = Router();

const playerStateSchema = z.object({
  trackRef: trackRef.nullable().optional(),
  positionMs: z.number().int().min(0).optional(),
  queue: z.array(z.unknown()).max(5000).optional(),
  index: z.number().int().min(0).optional(),
  shuffle: z.boolean().optional(),
  repeat: z.enum(['off', 'all', 'one']).optional(),
});

playerStateRouter.get('/player-state', async (req, res) => {
  const [state] = await db.select().from(playerState).where(eq(playerState.userId, req.user!.id)).limit(1);
  let trackRef = null;
  if (state?.trackRefKind && state?.trackRefId) {
    trackRef =
      state.trackRefKind === 'server'
        ? { kind: 'server', id: state.trackRefId }
        : { kind: 'local', fingerprint: state.trackRefId };
  }
  res.json({
    trackRef,
    positionMs: state?.positionMs || 0,
    queue: state?.queue || [],
    index: state?.index || 0,
    shuffle: state?.shuffle || false,
    repeat: state?.repeat || 'off',
    updatedAt: state?.updatedAt ? state.updatedAt.getTime() : 0,
  });
});

playerStateRouter.put('/player-state', async (req, res) => {
  const { positionMs, queue, index, shuffle, repeat, trackRef } = parseBody(playerStateSchema, req);
  await db
    .insert(playerState)
    .values({
      userId: req.user!.id,
      trackRefKind: trackRef?.kind,
      trackRefId: trackRef ? refId(trackRef) : undefined,
      positionMs,
      queue,
      index,
      shuffle,
      repeat,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [playerState.userId],
      set: {
        trackRefKind: trackRef?.kind,
        trackRefId: trackRef ? refId(trackRef) : undefined,
        positionMs,
        queue,
        index,
        shuffle,
        repeat,
        updatedAt: new Date(),
      },
    });

  res.json({ ok: true });
});
