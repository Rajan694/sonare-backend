import { Router } from 'express';
import { db } from '../../db/index.js';
import { playlists, playlistTracks } from '../../db/schema.js';
import { eq, and, sql, inArray } from 'drizzle-orm';
import { idHelpers } from '../../ids.js';
import { hydrateTracks } from '../../db/hydrate.js';
import crypto from 'node:crypto';
import { z } from 'zod';
import { coded, parseBody } from '../../validation.js';
import { parseTrackMeta } from '../../services/catalogMeta.js';
import { trackId } from './helpers.js';
import { NotFoundError } from '../../errors.js';

export const playlistsRouter = Router();

const playlistName = z
  .string({ required_error: 'Missing playlist name', invalid_type_error: 'Playlist name must be text' })
  .trim()
  .min(1, coded('PLAYLIST_NAME_MISSING', 'Missing playlist name'))
  .max(100, coded('PLAYLIST_NAME_TOO_LONG', 'Playlist name must be at most 100 characters'));
const playlistDescription = z
  .string()
  .max(500, coded('DESCRIPTION_TOO_LONG', 'Description must be at most 500 characters'));
// `offline` predates the contract's local | synced | online and is still accepted.
const createPlaylistSchema = z.object({
  name: playlistName,
  kind: z.enum(['local', 'synced', 'online', 'offline']).default('online'),
  description: playlistDescription.optional(),
});
const updatePlaylistSchema = z.object({
  name: playlistName.optional(),
  description: playlistDescription.optional(),
});
const addTracksSchema = z.object({
  trackIds: z
    .array(trackId, { required_error: 'trackIds must be an array', invalid_type_error: 'trackIds must be an array' })
    .max(500, 'At most 500 tracks at a time'),
  metas: z.record(z.unknown()).optional(),
});
const removeTracksSchema = z.object({
  entryIds: z.array(z.string().uuid()).max(500).optional(),
  index: z.number().int().min(0).optional(),
  trackIds: z.array(trackId).max(500).optional(),
});
const position = z.number({ required_error: 'Missing from or to' }).int().min(0);
const reorderSchema = z
  .object({
    from: position.optional(),
    to: position,
    entryId: z.string().uuid().optional(),
  })
  .refine((b) => b.from !== undefined || b.entryId !== undefined, 'Send from or entryId');

// Playlists CRUD
playlistsRouter.get('/playlists', async (req, res) => {
  const list = await db
    .select({
      id: playlists.id,
      name: playlists.name,
      description: playlists.description,
      kind: playlists.kind,
      updatedAt: playlists.updatedAt,
      trackCount: sql<number>`count(${playlistTracks.id})::int`,
    })
    .from(playlists)
    .leftJoin(playlistTracks, eq(playlists.id, playlistTracks.playlistId))
    .where(eq(playlists.userId, req.user!.id))
    .groupBy(playlists.id, playlists.name, playlists.description, playlists.kind, playlists.updatedAt)
    .orderBy(sql`lower(${playlists.name}) asc`, playlists.createdAt);

  res.json({
    items: list.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      kind: p.kind,
      updatedAt: p.updatedAt.getTime(),
      trackCount: p.trackCount,
      downloadedCount: 0,
    })),
    meta: { total: list.length },
  });
});

playlistsRouter.post('/playlists', async (req, res) => {
  const { name, kind, description } = parseBody(createPlaylistSchema, req);

  const id = idHelpers.prefixSonare(crypto.randomUUID());
  const [p] = await db
    .insert(playlists)
    .values({
      id,
      userId: req.user!.id,
      name,
      description,
      kind,
    })
    .returning();

  res.status(201).json({
    id: p.id,
    name: p.name,
    description: p.description,
    kind: p.kind,
    trackCount: 0,
    downloadedCount: 0,
    updatedAt: p.updatedAt.getTime(),
  });
});

playlistsRouter.get('/playlists/:id', async (req, res) => {
  const [p] = await db
    .select()
    .from(playlists)
    .where(and(eq(playlists.id, req.params.id), eq(playlists.userId, req.user!.id)))
    .limit(1);

  if (!p) {
    throw new NotFoundError('Playlist not found', 'PLAYLIST_NOT_FOUND');
  }

  const [{ count }] = await db
    .select({
      count: sql<number>`count(*)::int`,
    })
    .from(playlistTracks)
    .where(eq(playlistTracks.playlistId, p.id));

  res.json({
    id: p.id,
    name: p.name,
    description: p.description,
    kind: p.kind,
    trackCount: count,
    downloadedCount: 0,
    updatedAt: p.updatedAt.getTime(),
  });
});

playlistsRouter.get('/playlists/:id/tracks', async (req, res) => {
  const [p] = await db
    .select()
    .from(playlists)
    .where(and(eq(playlists.id, req.params.id), eq(playlists.userId, req.user!.id)))
    .limit(1);

  if (!p) {
    throw new NotFoundError('Playlist not found', 'PLAYLIST_NOT_FOUND');
  }

  const rows = await db
    .select()
    .from(playlistTracks)
    .where(eq(playlistTracks.playlistId, p.id))
    .orderBy(playlistTracks.position, playlistTracks.id);

  const items = await hydrateTracks(
    req.user!.id,
    rows.map((r) => ({
      trackRefKind: r.trackRefKind,
      trackRefId: r.trackRefId,
      rowMeta: r.meta,
    })),
  );

  res.json({
    items: items.map((item, i) => ({ ...item, entryId: rows[i].id })),
    meta: { total: items.length },
  });
});

playlistsRouter.patch('/playlists/:id', async (req, res) => {
  const { name, description } = parseBody(updatePlaylistSchema, req);
  const set: { name?: string; description?: string | null; updatedAt: Date } = { updatedAt: new Date() };
  if (name !== undefined) set.name = name;
  if (description !== undefined) set.description = description === '' ? null : description;
  const [updated] = await db
    .update(playlists)
    .set(set)
    .where(and(eq(playlists.id, req.params.id), eq(playlists.userId, req.user!.id)))
    .returning();

  if (!updated) {
    throw new NotFoundError('Playlist not found', 'PLAYLIST_NOT_FOUND');
  }

  const [{ count }] = await db
    .select({
      count: sql<number>`count(*)::int`,
    })
    .from(playlistTracks)
    .where(eq(playlistTracks.playlistId, updated.id));

  res.json({
    id: updated.id,
    name: updated.name,
    description: updated.description,
    kind: updated.kind,
    trackCount: count,
    downloadedCount: 0,
    updatedAt: updated.updatedAt.getTime(),
  });
});

playlistsRouter.delete('/playlists/:id', async (req, res) => {
  await db.delete(playlists).where(and(eq(playlists.id, req.params.id), eq(playlists.userId, req.user!.id)));
  res.json({ ok: true });
});

playlistsRouter.post('/playlists/:id/tracks', async (req, res) => {
  const { trackIds, metas = {} } = parseBody(addTracksSchema, req);
  const playlistId = req.params.id;

  if (!(await ownsPlaylist(req.user!.id, playlistId))) {
    throw new NotFoundError('Playlist not found', 'PLAYLIST_NOT_FOUND');
  }

  await db.transaction(async (tx) => {
    const [{ max }] = await tx
      .select({ max: sql<number>`coalesce(max(${playlistTracks.position}), -1)::int` })
      .from(playlistTracks)
      .where(eq(playlistTracks.playlistId, playlistId));
    if (trackIds.length > 0) {
      const rows = trackIds.map((fullId, i) => {
        const isYt = String(fullId).startsWith('yt:');
        const kind = isYt ? 'server' : 'local';
        const trackRefId = isYt ? idHelpers.extractYtId(fullId) : String(fullId).replace(/^local:/, '');
        const rawMeta = metas[fullId] ?? metas[trackRefId];
        const parsedMeta = parseTrackMeta(rawMeta);
        return {
          playlistId,
          position: max + 1 + i,
          trackRefKind: kind,
          trackRefId,
          meta: parsedMeta || null,
        };
      });
      await tx.insert(playlistTracks).values(rows);
    }
    await tx.update(playlists).set({ updatedAt: new Date() }).where(eq(playlists.id, playlistId));
  });
  res.json({ ok: true });
});

// Every playlist mutation must be scoped to the caller: ids are guessable once shared.
const ownsPlaylist = async (userId: string, playlistId: string): Promise<boolean> => {
  const [p] = await db
    .select({ id: playlists.id })
    .from(playlists)
    .where(and(eq(playlists.id, playlistId), eq(playlists.userId, userId)))
    .limit(1);
  return !!p;
};

playlistsRouter.delete('/playlists/:id/tracks', async (req, res) => {
  const { entryIds, index, trackIds } = parseBody(removeTracksSchema, req);
  const playlistId = req.params.id;
  if (!(await ownsPlaylist(req.user!.id, playlistId))) {
    throw new NotFoundError('Playlist not found', 'PLAYLIST_NOT_FOUND');
  }

  await db.transaction(async (tx) => {
    if (entryIds) {
      await tx
        .delete(playlistTracks)
        .where(and(eq(playlistTracks.playlistId, playlistId), inArray(playlistTracks.id, entryIds)));
    } else if (index !== undefined) {
      await tx
        .delete(playlistTracks)
        .where(and(eq(playlistTracks.playlistId, playlistId), eq(playlistTracks.position, index)));
    } else if (trackIds) {
      const rawIds = trackIds.map((id) =>
        String(id).startsWith('yt:') ? idHelpers.extractYtId(id) : String(id).replace(/^local:/, ''),
      );
      await tx
        .delete(playlistTracks)
        .where(and(eq(playlistTracks.playlistId, playlistId), inArray(playlistTracks.trackRefId, rawIds)));
    }

    await tx.execute(sql`
      UPDATE playlist_tracks p SET position = r.rn
      FROM (
        SELECT id, row_number() OVER (ORDER BY position, id) - 1 AS rn
        FROM playlist_tracks WHERE playlist_id = ${playlistId}
      ) r
      WHERE p.id = r.id AND p.position <> r.rn
    `);
    await tx.update(playlists).set({ updatedAt: new Date() }).where(eq(playlists.id, playlistId));
  });
  res.json({ ok: true });
});

playlistsRouter.patch('/playlists/:id/tracks/order', async (req, res) => {
  const { from, to, entryId } = parseBody(reorderSchema, req);

  const playlistId = req.params.id;
  if (!(await ownsPlaylist(req.user!.id, playlistId))) {
    throw new NotFoundError('Playlist not found', 'PLAYLIST_NOT_FOUND');
  }

  let notFound = false;
  await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: playlistTracks.id, position: playlistTracks.position })
      .from(playlistTracks)
      .where(eq(playlistTracks.playlistId, playlistId))
      .orderBy(playlistTracks.position, playlistTracks.id);
    let fromIndex = from;
    if (entryId) {
      fromIndex = rows.findIndex((r) => r.id === entryId);
      if (fromIndex === -1) {
        notFound = true;
        return;
      }
    }
    if (fromIndex === undefined) {
      notFound = true;
      return;
    }
    if (!rows[fromIndex] || to < 0 || to >= rows.length) {
      return;
    }
    const reordered = rows.slice();
    const [moved] = reordered.splice(fromIndex, 1);
    reordered.splice(to, 0, moved);
    const moves = sql.join(
      reordered.map((r, i) => sql`(${r.id}::uuid, ${i}::int)`),
      sql`, `,
    );
    await tx.execute(sql`
      UPDATE playlist_tracks AS p SET position = v.pos
      FROM (VALUES ${moves}) AS v(id, pos)
      WHERE p.id = v.id AND p.position <> v.pos
    `);
    await tx.update(playlists).set({ updatedAt: new Date() }).where(eq(playlists.id, playlistId));
  });

  if (notFound) {
    throw new NotFoundError('Playlist entry not found');
  }
  res.json({ ok: true });
});
