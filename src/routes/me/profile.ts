import { Router, type Request } from 'express';
import { db } from '../../db/index.js';
import { users, activityDaily, errorLogs } from '../../db/schema.js';
import { APP_CLIENTS, resumeRecordingUser, stopRecordingUser } from '../../services/telemetry.js';
import { forgetYouMayLike } from '../../services/ai/features.js';
import { forgetQueueNames } from '../../services/ai/queueNames.js';
import { eq, and, inArray } from 'drizzle-orm';
import { forgetAuthUser } from '../../middleware/auth.js';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { coded, parseBody } from '../../validation.js';
import { BadRequestError, ForbiddenError, NotFoundError, UnauthorizedError } from '../../errors.js';

export const profileRouter = Router();

/**
 * The account behind a request, or a 401 when it is gone: requireAuth caches users for a minute,
 * so an account deleted on another device can still get this far.
 */
const accountOr401 = async (req: Request): Promise<typeof users.$inferSelect> => {
  const [user] = await db.select().from(users).where(eq(users.id, req.user!.id)).limit(1);
  if (user) return user;
  forgetAuthUser(req.user!.id);
  throw new UnauthorizedError('User no longer exists');
};

const userResponse = (user: typeof users.$inferSelect) => ({
  id: user.id,
  email: user.email,
  displayName: user.displayName,
  emailVerified: user.emailVerifiedAt !== null,
  createdAt: user.createdAt,
});

profileRouter.get('/', async (req, res) => {
  const [user] = await db.select().from(users).where(eq(users.id, req.user!.id)).limit(1);
  if (!user) {
    throw new NotFoundError('User not found');
  }
  res.json(userResponse(user));
});

/**
 * Whether this account has been used from one of the apps, going by the activity the request
 * logger keeps (400 days). The web build stops suggesting the app to people who have it.
 */
profileRouter.get('/app-usage', async (req, res) => {
  const [row] = await db
    .select({ client: activityDaily.client })
    .from(activityDaily)
    .where(and(eq(activityDaily.actor, req.user!.id), inArray(activityDaily.client, APP_CLIENTS)))
    .limit(1);
  res.json({ usesApp: row !== undefined });
});

const profileSchema = z.object({
  displayName: z
    .string({ required_error: 'Missing displayName' })
    .trim()
    .min(1, coded('NAME_MISSING', 'Enter a name'))
    .max(100, coded('NAME_TOO_LONG', 'Name must be at most 100 characters')),
});
const deleteAccountSchema = z.object({ password: z.string({ required_error: 'Enter your password' }).min(1).max(128) });

profileRouter.patch('/', async (req, res) => {
  const { displayName } = parseBody(profileSchema, req);
  const [user] = await db.update(users).set({ displayName }).where(eq(users.id, req.user!.id)).returning();
  if (!user) {
    forgetAuthUser(req.user!.id);
    throw new UnauthorizedError('User no longer exists');
  }
  res.json(userResponse(user));
});

// Deleting the account takes its library, playlists, plays and settings with it (cascade), plus what
// isn't tied to the users table: its daily activity, its cached AI suggestions, and its id in error
// reports (the reports stay, without saying whose they were).
// The password is asked again so a borrowed, signed-in phone can't do it.
profileRouter.delete('/', async (req, res) => {
  const { password } = parseBody(deleteAccountSchema, req);
  const user = await accountOr401(req);
  if (user.role !== 'user') {
    throw new ForbiddenError('The admin account cannot be deleted here');
  }
  if (!(await bcrypt.compare(password, user.passwordHash))) {
    throw new BadRequestError("That isn't your password", 'WRONG_PASSWORD');
  }

  await stopRecordingUser(user.id);
  try {
    await db.transaction(async (tx) => {
      await tx.delete(users).where(eq(users.id, user.id));
      await tx.delete(activityDaily).where(eq(activityDaily.actor, user.id));
      await tx.update(errorLogs).set({ userId: null }).where(eq(errorLogs.userId, user.id));
    });
  } catch (err) {
    resumeRecordingUser(user.id);
    throw err;
  }
  forgetAuthUser(user.id);
  forgetQueueNames(user.id);
  await forgetYouMayLike(user.id);
  res.json({ ok: true });
});
