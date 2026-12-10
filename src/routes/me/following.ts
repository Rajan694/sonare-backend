import { Router } from 'express';
import { db } from '../../db/index.js';
import { artistFollows } from '../../db/schema.js';
import { eq, and } from 'drizzle-orm';
import { idHelpers } from '../../ids.js';
import { parseArtistMeta } from '../../services/catalogMeta.js';

export const followingRouter = Router();

followingRouter.put('/following/artists/:id', async (req, res) => {
  const artistId = idHelpers.extractYtId(req.params.id);
  const parsedMeta = parseArtistMeta(req.body?.meta);
  await db
    .insert(artistFollows)
    .values({
      userId: req.user!.id,
      artistId,
      addedAt: new Date(),
      meta: parsedMeta || null,
    })
    .onConflictDoUpdate({
      target: [artistFollows.userId, artistFollows.artistId],
      set: {
        addedAt: new Date(),
        ...(parsedMeta ? { meta: parsedMeta } : {}),
      },
    });

  res.json({ ok: true });
});

followingRouter.delete('/following/artists/:id', async (req, res) => {
  const artistId = idHelpers.extractYtId(req.params.id);
  await db
    .delete(artistFollows)
    .where(and(eq(artistFollows.userId, req.user!.id), eq(artistFollows.artistId, artistId)));
  res.json({ ok: true });
});
