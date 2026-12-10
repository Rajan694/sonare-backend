import { Router, type Request } from 'express';
import { and, count, desc, eq, ilike, sum, type SQL } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { errorLogs } from '../../db/schema.js';
import { intQuery } from './helpers.js';
import { BadRequestError, NotFoundError } from '../../errors.js';

// ---- Error logs ----

const SOURCES = ['backend', 'web', 'linux', 'windows', 'mobile'] as const;

const errorFilter = (req: Request): SQL | undefined => {
  const source =
    typeof req.query.source === 'string' && (SOURCES as readonly string[]).includes(req.query.source)
      ? req.query.source
      : undefined;
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
  return and(
    source ? eq(errorLogs.source, source) : undefined,
    q ? ilike(errorLogs.message, `%${q.replace(/[\\%_]/g, '\\$&')}%`) : undefined,
  );
};

export const errorsRouter = Router();

errorsRouter.get('/errors', async (req, res) => {
  const limit = intQuery(req, 'limit', 50, 1, 200);
  const offset = intQuery(req, 'offset', 0, 0, 1_000_000);
  const where = errorFilter(req);

  const [items, [{ total }], bySource] = await Promise.all([
    db.select().from(errorLogs).where(where).orderBy(desc(errorLogs.lastSeenAt)).limit(limit).offset(offset),
    db.select({ total: count() }).from(errorLogs).where(where),
    db
      .select({ source: errorLogs.source, groups: count(), events: sum(errorLogs.count).mapWith(Number) })
      .from(errorLogs)
      .groupBy(errorLogs.source),
  ]);
  res.json({ items, total, bySource });
});

errorsRouter.delete('/errors/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id)) throw new BadRequestError('Bad error id');
  const deleted = await db.delete(errorLogs).where(eq(errorLogs.id, id)).returning({ id: errorLogs.id });
  if (deleted.length === 0) throw new NotFoundError('That error is already gone');
  res.status(204).end();
});

/** Clears every error matching the same filters as the list (?source=, ?q=). */
errorsRouter.delete('/errors', async (req, res) => {
  const deleted = await db.delete(errorLogs).where(errorFilter(req)).returning({ id: errorLogs.id });
  res.json({ deleted: deleted.length });
});
