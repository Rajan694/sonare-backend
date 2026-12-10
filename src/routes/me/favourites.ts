import { Router } from 'express';
import { db } from '../../db/index.js';
import { favouriteTracks, favouriteAlbums } from '../../db/schema.js';
import { eq, and, desc, inArray } from 'drizzle-orm';
import { idHelpers } from '../../ids.js';
import { hydrateTracks } from '../../db/hydrate.js';
import { z } from 'zod';
import { parseBody } from '../../validation.js';
import { parseTrackMeta, parseAlbumMeta } from '../../services/catalogMeta.js';
import { trackId } from './helpers.js';

export const favouritesRouter = Router();

// Bulk unlike: `yt:…` or `local:…` ids, 1..500 at a time.
const bulkUnlikeSchema = z.object({
  ids: z
    .array(trackId, { required_error: 'ids must be an array', invalid_type_error: 'ids must be an array' })
    .min(1, 'Send at least one id')
    .max(500, 'At most 500 ids at a time'),
});

// Favourites
favouritesRouter.get('/favourites/tracks', async (req, res) => {
  const favs = await db.select().from(favouriteTracks).where(eq(favouriteTracks.userId, req.user!.id));
  const items = await hydrateTracks(
    req.user!.id,
    favs.map((f) => ({
      trackRefKind: f.trackRefKind,
      trackRefId: f.trackRefId,
      addedAt: f.addedAt.getTime(),
      favourite: true,
      rowMeta: f.meta,
    })),
  );

  res.json({
    items,
    meta: { total: items.length },
  });
});

// Ids only, for the apps' heart state: no metadata lookups, no Piped.
favouritesRouter.get('/favourites/ids', async (req, res) => {
  const rows = await db
    .select({ trackRefKind: favouriteTracks.trackRefKind, trackRefId: favouriteTracks.trackRefId })
    .from(favouriteTracks)
    .where(eq(favouriteTracks.userId, req.user!.id))
    .orderBy(desc(favouriteTracks.addedAt));

  res.json({
    ids: rows.map((r) =>
      r.trackRefKind === 'server' ? idHelpers.prefixYt(r.trackRefId) : idHelpers.prefixLocal(r.trackRefId),
    ),
  });
});

favouritesRouter.put('/favourites/tracks/:id', async (req, res) => {
  const fullId = req.params.id;
  const isYt = fullId.startsWith('yt:');
  const kind = isYt ? 'server' : 'local';
  const trackRefId = isYt ? idHelpers.extractYtId(fullId) : fullId.replace(/^local:/, '');

  const parsedMeta = parseTrackMeta(req.body?.meta);
  await db
    .insert(favouriteTracks)
    .values({
      userId: req.user!.id,
      trackRefKind: kind,
      trackRefId,
      addedAt: new Date(),
      meta: parsedMeta || null,
    })
    .onConflictDoUpdate({
      target: [favouriteTracks.userId, favouriteTracks.trackRefKind, favouriteTracks.trackRefId],
      set: {
        addedAt: new Date(),
        ...(parsedMeta ? { meta: parsedMeta } : {}),
      },
    });

  res.json({ ok: true });
});

favouritesRouter.delete('/favourites/tracks/:id', async (req, res) => {
  const fullId = req.params.id;
  const isYt = fullId.startsWith('yt:');
  const trackRefId = isYt ? idHelpers.extractYtId(fullId) : fullId.replace(/^local:/, '');

  await db
    .delete(favouriteTracks)
    .where(and(eq(favouriteTracks.userId, req.user!.id), eq(favouriteTracks.trackRefId, trackRefId)));

  res.json({ ok: true });
});

// Bulk unlike: strip prefixes, delete all listed ids belonging to this user in one query.
favouritesRouter.delete('/favourites/tracks', async (req, res) => {
  const { ids } = parseBody(bulkUnlikeSchema, req);
  const rawIds = ids.map((id) => (id.startsWith('yt:') ? idHelpers.extractYtId(id) : id.replace(/^local:/, '')));

  const result = await db
    .delete(favouriteTracks)
    .where(and(eq(favouriteTracks.userId, req.user!.id), inArray(favouriteTracks.trackRefId, rawIds)))
    .returning({ trackRefId: favouriteTracks.trackRefId });

  res.json({ ok: true, removed: result.length });
});

favouritesRouter.put('/favourites/albums/:id', async (req, res) => {
  const albumId = idHelpers.extractYtId(req.params.id);
  const parsedMeta = parseAlbumMeta(req.body?.meta);
  await db
    .insert(favouriteAlbums)
    .values({
      userId: req.user!.id,
      albumId,
      addedAt: new Date(),
      meta: parsedMeta || null,
    })
    .onConflictDoUpdate({
      target: [favouriteAlbums.userId, favouriteAlbums.albumId],
      set: {
        addedAt: new Date(),
        ...(parsedMeta ? { meta: parsedMeta } : {}),
      },
    });

  res.json({ ok: true });
});

favouritesRouter.delete('/favourites/albums/:id', async (req, res) => {
  const albumId = idHelpers.extractYtId(req.params.id);
  await db
    .delete(favouriteAlbums)
    .where(and(eq(favouriteAlbums.userId, req.user!.id), eq(favouriteAlbums.albumId, albumId)));
  res.json({ ok: true });
});
