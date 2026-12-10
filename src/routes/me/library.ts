import { Router } from 'express';
import { db } from '../../db/index.js';
import {
  favouriteTracks,
  favouriteAlbums,
  artistFollows,
  playHistory,
  playlists,
  playlistTracks,
} from '../../db/schema.js';
import { eq, and, desc, sql, like, notLike } from 'drizzle-orm';
import { idHelpers } from '../../ids.js';
import { hydrateTracks } from '../../db/hydrate.js';
import { CachedPiped, PIPED_LOOKUP_CONCURRENCY } from '../../services/cache.js';
import { mapLimit } from '../../mapLimit.js';
import { normalizeChannelToArtist, normalizePlaylistToAlbum, normalizeStreamToTrack } from '../../normalize/index.js';
import { z } from 'zod';
import { parseQuery, queryInt } from '../../validation.js';
import {
  parseTrackMeta,
  parseAlbumMeta,
  parseArtistMeta,
  rememberCatalogItem,
  getCatalogItems,
  toCatalogTrackData,
  type AlbumMeta,
  type ArtistMeta,
  type TrackMeta,
} from '../../services/catalogMeta.js';

export const libraryRouter = Router();

const LIBRARY_SORTS = ['addedAt', 'title', 'artist', 'album', 'durationMs', 'playCount'] as const;
const libraryQuery = z.object({
  sort: z.enum(LIBRARY_SORTS).default('addedAt'),
  // Unset: newest and most played first, the text and duration sorts A-Z / shortest first.
  order: z.enum(['asc', 'desc']).optional(),
  // Every song the user collected (liked or put in a playlist), or only the liked ones.
  filter: z.enum(['all', 'liked']).default('all'),
  // Unset: the whole library in one answer, as app versions before paging expect.
  limit: queryInt(1, 500).optional(),
  cursor: z.string().regex(/^\d+$/, 'Unknown cursor').optional(),
});

// Library
interface LibraryEntry {
  kind: string;
  id: string;
  /** The newest time the song was liked or put in a playlist. */
  addedAt: number;
  favourite: boolean;
  /** Newest snapshot first: the liked row's, then the playlist rows'. */
  rowMeta: unknown;
  meta: TrackMeta | null;
  playCount: number;
}

const textKey = { title: 'title', artist: 'artist', album: 'album' } as const;

/** Orders the whole library by what the database already knows, so only one page needs hydrating. */
const sortLibrary = (entries: LibraryEntry[], sort: (typeof LIBRARY_SORTS)[number], descending: boolean) => {
  const value = (e: LibraryEntry): string | number | null => {
    if (sort === 'addedAt') return e.addedAt;
    if (sort === 'playCount') return e.playCount;
    if (sort === 'durationMs') return e.meta?.durationMs ?? null;
    return e.meta?.[textKey[sort]]?.trim() || null;
  };
  return entries.sort((a, b) => {
    const x = value(a);
    const y = value(b);
    // Songs whose detail is unknown go last either way; ties keep the newest first.
    if (x === null || y === null) return x === y ? b.addedAt - a.addedAt : x === null ? 1 : -1;
    const diff =
      typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x).localeCompare(String(y), undefined, { sensitivity: 'base' });
    return (descending ? -diff : diff) || b.addedAt - a.addedAt;
  });
};

// Liked songs plus the songs in the user's playlists, each once. A song only in another device's
// playlist as a local file can't play anywhere else, so playlists contribute server songs only.
libraryRouter.get('/library/tracks', async (req, res) => {
  const userId = req.user!.id;
  const { sort, order, filter, limit, cursor } = parseQuery(libraryQuery, req);
  const descending = order ? order === 'desc' : sort === 'addedAt' || sort === 'playCount';

  const [favs, listed, plays] = await Promise.all([
    db.select().from(favouriteTracks).where(eq(favouriteTracks.userId, userId)),
    filter === 'all'
      ? db
          .select({
            trackRefKind: playlistTracks.trackRefKind,
            trackRefId: playlistTracks.trackRefId,
            addedAt: playlistTracks.addedAt,
            meta: playlistTracks.meta,
          })
          .from(playlistTracks)
          .innerJoin(playlists, eq(playlists.id, playlistTracks.playlistId))
          .where(and(eq(playlists.userId, userId), eq(playlistTracks.trackRefKind, 'server')))
          .orderBy(desc(playlistTracks.addedAt))
      : Promise.resolve([]),
    db
      .select({ trackRefId: playHistory.trackRefId, count: sql<number>`count(*)::int` })
      .from(playHistory)
      .where(eq(playHistory.userId, userId))
      .groupBy(playHistory.trackRefId),
  ]);

  const entries = new Map<string, LibraryEntry>();
  const add = (kind: string, id: string, at: Date, meta: unknown, favourite: boolean) => {
    const key = `${kind}:${id}`;
    const known = entries.get(key);
    if (!known) {
      entries.set(key, { kind, id, addedAt: at.getTime(), favourite, rowMeta: meta, meta: null, playCount: 0 });
      return;
    }
    known.addedAt = Math.max(known.addedAt, at.getTime());
    known.favourite ||= favourite;
    known.rowMeta ??= meta;
  };
  for (const f of favs) add(f.trackRefKind, f.trackRefId, f.addedAt, f.meta, true);
  for (const p of listed) add(p.trackRefKind, p.trackRefId, p.addedAt, p.meta, false);

  // Sort keys: the rows' own snapshots, then catalog_items in one query. Unknown songs sort last.
  const all = [...entries.values()];
  for (const e of all) e.meta = parseTrackMeta(e.rowMeta);
  const unknown = all.filter((e) => e.kind === 'server' && !e.meta).map((e) => e.id);
  if (unknown.length > 0) {
    const catalog = await getCatalogItems<TrackMeta>('track', unknown);
    for (const e of all) if (!e.meta && e.kind === 'server') e.meta = catalog.get(e.id) ?? null;
  }
  const playCounts = new Map(plays.map((p) => [p.trackRefId, p.count]));
  for (const e of all) e.playCount = playCounts.get(e.id) ?? 0;

  sortLibrary(all, sort, descending);
  const start = cursor ? Number(cursor) : 0;
  const page = limit === undefined ? all.slice(start) : all.slice(start, start + limit);

  const hydrated = await hydrateTracks(
    userId,
    page.map((e) => ({
      trackRefKind: e.kind,
      trackRefId: e.id,
      addedAt: e.addedAt,
      favourite: e.favourite,
      playCount: e.playCount,
      rowMeta: e.meta ?? e.rowMeta,
    })),
  );
  // hydrateTracks reads addedAt from favourites only; a playlist song's comes from its entry.
  const items = hydrated.map((t, i) => ({ ...t, addedAt: page[i].addedAt, favourite: page[i].favourite }));

  const end = start + page.length;
  res.json({ items, meta: { total: all.length, ...(end < all.length && { nextCursor: String(end) }) } });
});

// Saved albums and saved YouTube playlists share favourite_albums; albums are the OLAK5uy_ ids.
// The underscore is escaped: in LIKE it would match any character.
const ALBUM_ID_PATTERN = 'OLAK5uy\\_%';

libraryRouter.get('/library/albums', async (req, res) => {
  const favs = await db
    .select()
    .from(favouriteAlbums)
    .where(and(eq(favouriteAlbums.userId, req.user!.id), like(favouriteAlbums.albumId, ALBUM_ID_PATTERN)));

  // 1. Check row meta; missing ones fetch from catalog_items in ONE batch query
  const missingCatalogIds = favs.filter((f) => !parseAlbumMeta(f.meta)).map((f) => f.albumId);

  const catalogMap =
    missingCatalogIds.length > 0
      ? await getCatalogItems<AlbumMeta>('album', missingCatalogIds)
      : new Map<string, AlbumMeta>();

  const items = await mapLimit(favs, PIPED_LOOKUP_CONCURRENCY, async (f) => {
    const base = { id: idHelpers.prefixYt(f.albumId), addedAt: f.addedAt.getTime() };
    const parsedRow = parseAlbumMeta(f.meta);
    const meta = parsedRow ?? catalogMap.get(f.albumId);

    if (meta) {
      return {
        id: base.id,
        title: meta.title,
        artist: meta.artist,
        artistId: meta.artistId ?? '',
        year: meta.year ?? null,
        trackCount: meta.trackCount ?? null,
        genre: null,
        source: 'server' as const,
        downloaded: false,
        thumbnail: meta.thumbnail || `/api/v1/albums/${base.id}/artwork`,
        addedAt: base.addedAt,
      };
    }

    // Fall back to Piped
    try {
      const playlist = await CachedPiped.playlist(f.albumId);
      const normalized = normalizePlaylistToAlbum(playlist, f.albumId);
      await rememberCatalogItem('album', f.albumId, normalized);
      return { ...normalized, ...base };
    } catch {
      return {
        ...base,
        title: 'Unavailable album',
        artist: '',
        artistId: '',
        year: null,
        trackCount: null,
        genre: null,
        source: 'server' as const,
        downloaded: false,
        thumbnail: `/api/v1/albums/${base.id}/artwork`,
      };
    }
  });
  res.json({ items, meta: { total: favs.length } });
});

// Saved YouTube playlists (favourite_albums rows whose id does NOT start with OLAK5uy_).
libraryRouter.get('/saved-playlists', async (req, res) => {
  const favs = await db
    .select()
    .from(favouriteAlbums)
    .where(and(eq(favouriteAlbums.userId, req.user!.id), notLike(favouriteAlbums.albumId, ALBUM_ID_PATTERN)))
    .orderBy(desc(favouriteAlbums.addedAt));

  // 1. Check row meta; missing ones fetch from catalog_items in ONE batch query
  const missingCatalogIds = favs.filter((f) => !parseAlbumMeta(f.meta)).map((f) => f.albumId);

  const catalogMap =
    missingCatalogIds.length > 0
      ? await getCatalogItems<AlbumMeta>('album', missingCatalogIds)
      : new Map<string, AlbumMeta>();

  const items = await mapLimit(favs, PIPED_LOOKUP_CONCURRENCY, async (f) => {
    const base = { id: idHelpers.prefixYt(f.albumId), addedAt: f.addedAt.getTime() };
    const parsedRow = parseAlbumMeta(f.meta);
    const meta = parsedRow ?? catalogMap.get(f.albumId);

    if (meta) {
      return {
        id: base.id,
        name: meta.title,
        owner: meta.artist,
        trackCount: meta.trackCount ?? null,
        ...(meta.thumbnail ? { thumbnail: meta.thumbnail } : {}),
        addedAt: base.addedAt,
      };
    }

    // Fall back to Piped
    try {
      const playlist = await CachedPiped.playlist(f.albumId);
      const normalized = normalizePlaylistToAlbum(playlist, f.albumId);
      await rememberCatalogItem('album', f.albumId, normalized);
      return {
        id: base.id,
        name: normalized.title,
        owner: normalized.artist,
        trackCount: normalized.trackCount ?? null,
        ...(normalized.thumbnail ? { thumbnail: normalized.thumbnail } : {}),
        addedAt: base.addedAt,
      };
    } catch {
      return {
        id: base.id,
        name: 'Unavailable playlist',
        owner: '',
        trackCount: null,
        addedAt: base.addedAt,
      };
    }
  });

  res.json({ items, meta: { total: items.length } });
});

// How many liked / playlisted songs are looked at to find artists. Their metadata comes
// through the stream cache, so this bounds the Piped calls on a cold cache.
const DERIVED_ARTIST_SCAN = 150;

// Followed artists first, then the artists of songs the user liked or put in a playlist,
// most songs first. Derived ones carry `following: false` and `songCount`.
libraryRouter.get('/library/artists', async (req, res) => {
  const userId = req.user!.id;
  const follows = await db.select().from(artistFollows).where(eq(artistFollows.userId, userId));

  // 1. Followed artists: row meta -> catalog_items (ONE batch query) -> Piped
  const missingArtistIds = follows.filter((f) => !parseArtistMeta(f.meta)).map((f) => f.artistId);

  const artistCatalogMap =
    missingArtistIds.length > 0
      ? await getCatalogItems<ArtistMeta>('artist', missingArtistIds)
      : new Map<string, ArtistMeta>();

  const followed = await mapLimit(follows, PIPED_LOOKUP_CONCURRENCY, async (f) => {
    const base = { id: idHelpers.prefixYt(f.artistId), following: true };
    const parsedRow = parseArtistMeta(f.meta);
    const meta = parsedRow ?? artistCatalogMap.get(f.artistId);

    if (meta) {
      return {
        id: base.id,
        name: meta.name,
        albumCount: 0,
        localTrackCount: 0,
        following: true,
        monthlyListeners: meta.monthlyListeners ?? null,
        thumbnail: meta.thumbnail || `/api/v1/artists/${base.id}/artwork`,
      };
    }

    try {
      const channel = await CachedPiped.channel(f.artistId);
      const normalized = normalizeChannelToArtist(channel, f.artistId);
      await rememberCatalogItem('artist', f.artistId, normalized);
      return { ...normalized, ...base };
    } catch {
      return { ...base, name: 'Unavailable artist', albumCount: 0, localTrackCount: 0 };
    }
  });

  // 2. Artists from liked / playlisted songs: row meta -> catalog_items -> Piped
  const [favs, listed] = await Promise.all([
    db
      .select({ id: favouriteTracks.trackRefId, meta: favouriteTracks.meta })
      .from(favouriteTracks)
      .where(and(eq(favouriteTracks.userId, userId), eq(favouriteTracks.trackRefKind, 'server')))
      .orderBy(desc(favouriteTracks.addedAt)),
    db
      .select({ id: playlistTracks.trackRefId, meta: playlistTracks.meta })
      .from(playlistTracks)
      .innerJoin(playlists, eq(playlists.id, playlistTracks.playlistId))
      .where(and(eq(playlists.userId, userId), eq(playlistTracks.trackRefKind, 'server')))
      .orderBy(desc(playlists.updatedAt)),
  ]);

  const rawRows = [...favs, ...listed];
  const uniqueTracks = new Map<string, unknown>();
  for (const r of rawRows) {
    const rawId = r.id.startsWith('yt:') ? r.id.slice(3) : r.id;
    if (!uniqueTracks.has(rawId)) {
      uniqueTracks.set(rawId, r.meta);
    }
    if (uniqueTracks.size >= DERIVED_ARTIST_SCAN) break;
  }

  // Check which tracks have artist info from row meta
  const trackArtistMap = new Map<string, { artistId: string; artist: string }>();
  const missingTrackIds: string[] = [];

  for (const [trackId, rowMeta] of uniqueTracks.entries()) {
    const parsed = parseTrackMeta(rowMeta);
    if (parsed && parsed.artist && parsed.artistId) {
      trackArtistMap.set(trackId, { artistId: parsed.artistId, artist: parsed.artist });
    } else {
      missingTrackIds.push(trackId);
    }
  }

  // Batch-fetch missing from catalog_items
  if (missingTrackIds.length > 0) {
    const trackCatalogMap = await getCatalogItems<TrackMeta>('track', missingTrackIds);
    for (const trackId of [...missingTrackIds]) {
      const cat = trackCatalogMap.get(trackId);
      if (cat && cat.artist && cat.artistId) {
        trackArtistMap.set(trackId, { artistId: cat.artistId, artist: cat.artist });
        const idx = missingTrackIds.indexOf(trackId);
        if (idx !== -1) missingTrackIds.splice(idx, 1);
      }
    }
  }

  // Only call Piped for ids it knows nothing about
  if (missingTrackIds.length > 0) {
    const streams = await mapLimit(missingTrackIds, PIPED_LOOKUP_CONCURRENCY, async (id) => {
      try {
        const s = await CachedPiped.getStream(id);
        const rawTrack = normalizeStreamToTrack(s, id);
        await rememberCatalogItem('track', id, toCatalogTrackData(rawTrack));
        return { id, stream: s };
      } catch {
        return null;
      }
    });

    for (const item of streams) {
      if (!item) continue;
      const artistId = idHelpers.artistIdFromUrl(item.stream.uploaderUrl);
      const artist = item.stream.uploader.replace(/\s*-\s*Topic$/i, '').trim();
      if (artistId && artist) {
        trackArtistMap.set(item.id, { artistId, artist });
      }
    }
  }

  const followedIds = new Set<string>(followed.map((a) => a.id));
  const derived = new Map<string, { id: string; name: string; songCount: number }>();

  for (const { artistId, artist } of trackArtistMap.values()) {
    if (!artistId || followedIds.has(artistId)) continue;
    const known = derived.get(artistId);
    if (known) {
      known.songCount += 1;
    } else {
      derived.set(artistId, { id: artistId, name: artist, songCount: 1 });
    }
  }

  const items = [
    ...followed,
    ...[...derived.values()]
      .sort((a, b) => b.songCount - a.songCount || a.name.localeCompare(b.name))
      .map((a) => ({
        ...a,
        albumCount: 0,
        localTrackCount: 0,
        following: false,
        thumbnail: `/api/v1/artists/${a.id}/artwork`,
      })),
  ];
  res.json({ items, meta: { total: items.length } });
});

// Placeholder: the apps call it, but tracks carry no genre yet.
libraryRouter.get('/library/genres', async (req, res) => {
  res.json({ items: [], meta: { total: 0 } });
});
