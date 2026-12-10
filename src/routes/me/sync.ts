import { Router } from 'express';
import { db } from '../../db/index.js';
import { favouriteTracks, playHistory } from '../../db/schema.js';
import { eq, and } from 'drizzle-orm';
import { prunePlayHistoryForUser } from '../../services/playHistory.js';
import { z } from 'zod';
import { parseBody } from '../../validation.js';
import { parseTrackMeta } from '../../services/catalogMeta.js';
import { refId, trackRef } from './helpers.js';

export const syncRouter = Router();

/** Optional metadata passed when favouriting/following a track, album, or artist. */
const metaParam = z.unknown().optional();

const syncSchema = z.object({
  since: z.number().optional(),
  plays: z
    .array(
      z.object({
        trackRef,
        at: z.number().positive(),
        ms: z.number().min(0).transform(Math.round).optional(),
        // What the app knew about the song (it may have found it in-app, unknown to the backend).
        meta: metaParam,
      }),
    )
    .max(1000)
    .optional(),
  favourites: z
    .array(z.object({ trackRef, at: z.number().positive().optional(), meta: metaParam }))
    .max(1000)
    .optional(),
  // Sent by the desktop app; not used yet.
  playlists: z.array(z.unknown()).optional(),
});

// Sync & State
syncRouter.post('/sync', async (req, res) => {
  const { plays, favourites } = parseBody(syncSchema, req);

  // Count a play on sync receipt from client, where playback met client-side duration threshold (≥30s or ≥50%), ensuring honest count instead of stream URL request.
  // Clients retry a sync whose response they never saw, so this is idempotent: all or
  // nothing, and a listen (user + track + start time) already recorded is skipped.
  if (plays) {
    await db.transaction(async (tx) => {
      for (const p of plays) {
        const trackRefKind = p.trackRef.kind;
        const trackRefId = refId(p.trackRef);
        const playedAt = new Date(p.at);
        const [seen] = await tx
          .select({ id: playHistory.id })
          .from(playHistory)
          .where(
            and(
              eq(playHistory.userId, req.user!.id),
              eq(playHistory.trackRefKind, trackRefKind),
              eq(playHistory.trackRefId, trackRefId),
              eq(playHistory.playedAt, playedAt),
            ),
          )
          .limit(1);
        if (seen) continue;
        await tx.insert(playHistory).values({
          userId: req.user!.id,
          trackRefKind,
          trackRefId,
          playedAt,
          msPlayed: p.ms || 0,
          meta: parseTrackMeta(p.meta),
        });
      }
    });
    await prunePlayHistoryForUser(req.user!.id);
  }

  if (favourites) {
    for (const f of favourites) {
      const parsedMeta = parseTrackMeta(f.meta);
      await db
        .insert(favouriteTracks)
        .values({
          userId: req.user!.id,
          trackRefKind: f.trackRef.kind,
          trackRefId: refId(f.trackRef),
          addedAt: new Date(f.at || Date.now()),
          meta: parsedMeta || null,
        })
        .onConflictDoUpdate({
          target: [favouriteTracks.userId, favouriteTracks.trackRefKind, favouriteTracks.trackRefId],
          set: {
            addedAt: new Date(f.at || Date.now()),
            ...(parsedMeta ? { meta: parsedMeta } : {}),
          },
        });
    }
  }

  res.json({ ok: true, syncedAt: Date.now() });
});
