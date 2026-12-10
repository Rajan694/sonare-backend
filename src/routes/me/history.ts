import { Router } from 'express';
import { db } from '../../db/index.js';
import { playHistory } from '../../db/schema.js';
import { eq, and, desc, asc, sql, gte } from 'drizzle-orm';
import { hydrateTracks } from '../../db/hydrate.js';
import { forgetYouMayLike } from '../../services/ai/features.js';
import { z } from 'zod';
import { parseQuery, queryInt } from '../../validation.js';

export const historyRouter = Router();

const recentlyPlayedQuery = z.object({ limit: queryInt(1, 100).default(10) });
const mostPlayedQuery = z.object({
  limit: queryInt(1, 100).default(20),
  window: z.enum(['30d', '365d']).optional(),
});
const notPlayedLatelyQuery = z.object({ limit: queryInt(1, 50).default(20) });

// Recently & Most Played
historyRouter.get('/recently-played', async (req, res) => {
  const { limit } = parseQuery(recentlyPlayedQuery, req);
  const history = await db
    .select()
    .from(playHistory)
    .where(eq(playHistory.userId, req.user!.id))
    .orderBy(desc(playHistory.playedAt))
    .limit(limit);

  const items = await hydrateTracks(
    req.user!.id,
    history.map((h) => ({
      trackRefKind: h.trackRefKind,
      trackRefId: h.trackRefId,
      lastPlayedAt: h.playedAt.getTime(),
      rowMeta: h.meta,
    })),
    { failIfPipedDown: true },
  );

  res.json({
    items,
    meta: { total: items.length },
  });
});

historyRouter.get('/most-played', async (req, res) => {
  const query = parseQuery(mostPlayedQuery, req);
  const limit = query.limit;
  const windowDays = query.window === '30d' ? 30 : 365;
  const since = new Date(Date.now() - windowDays * 24 * 3600 * 1000);

  const plays = await db
    .select({
      trackRefKind: playHistory.trackRefKind,
      trackRefId: playHistory.trackRefId,
      count: sql<number>`count(*)::int`,
      // The newest snapshot an app sent with a play, if any.
      meta: sql<unknown>`(array_agg(${playHistory.meta} order by ${playHistory.playedAt} desc) filter (where ${playHistory.meta} is not null))[1]`,
    })
    .from(playHistory)
    .where(and(eq(playHistory.userId, req.user!.id), gte(playHistory.playedAt, since)))
    .groupBy(playHistory.trackRefKind, playHistory.trackRefId)
    .orderBy(desc(sql`count(*)`))
    .limit(limit);

  const items = await hydrateTracks(
    req.user!.id,
    plays.map((p) => ({
      trackRefKind: p.trackRefKind,
      trackRefId: p.trackRefId,
      playCount: p.count,
      rowMeta: p.meta,
    })),
    { failIfPipedDown: true },
  );

  res.json({
    items,
    meta: { total: items.length },
  });
});

// Songs played at least twice whose newest play is more than 30 days old.
// Note: history is capped at the newest 1000 plays per user (services/playHistory.ts),
// so "a while" only reaches back that far.
historyRouter.get('/not-played-lately', async (req, res) => {
  const { limit } = parseQuery(notPlayedLatelyQuery, req);
  const before = new Date(Date.now() - 30 * 24 * 3600 * 1000);

  const plays = await db
    .select({
      trackRefKind: playHistory.trackRefKind,
      trackRefId: playHistory.trackRefId,
      count: sql<number>`count(*)::int`,
      lastPlayedAt: sql<Date>`max(${playHistory.playedAt})`,
      // The newest snapshot an app sent with a play, if any.
      meta: sql<unknown>`(array_agg(${playHistory.meta} order by ${playHistory.playedAt} desc) filter (where ${playHistory.meta} is not null))[1]`,
    })
    .from(playHistory)
    .where(eq(playHistory.userId, req.user!.id))
    .groupBy(playHistory.trackRefKind, playHistory.trackRefId)
    .having(sql`count(*) >= 2 and max(${playHistory.playedAt}) < ${sql.param(before, playHistory.playedAt)}`)
    .orderBy(desc(sql`count(*)`), asc(sql`max(${playHistory.playedAt})`))
    .limit(limit);

  const items = await hydrateTracks(
    req.user!.id,
    plays.map((p) => ({
      trackRefKind: p.trackRefKind,
      trackRefId: p.trackRefId,
      playCount: p.count,
      lastPlayedAt: p.lastPlayedAt ? new Date(p.lastPlayedAt).getTime() : undefined,
      rowMeta: p.meta,
    })),
    { failIfPipedDown: true },
  );

  res.json({
    items,
    meta: { total: items.length },
  });
});

// Clear play history and cached AI "You may like" recommendation.
historyRouter.delete('/history', async (req, res) => {
  const removed = await db
    .delete(playHistory)
    .where(eq(playHistory.userId, req.user!.id))
    .returning({ id: playHistory.id });

  await forgetYouMayLike(req.user!.id);

  res.json({ ok: true, removed: removed.length });
});

// Placeholder: the apps call it, but followed artists' releases aren't tracked yet.
historyRouter.get('/new-releases', async (req, res) => {
  res.json({ items: [], meta: { total: 0 } });
});
