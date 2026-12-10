import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcrypt';
import { and, eq, sql as sqlExpr } from 'drizzle-orm';
import { z } from 'zod';
import { signAdminToken } from '../../middleware/adminAuth.js';
import { db } from '../../db/index.js';
import { users } from '../../db/schema.js';
import { createRateLimiter } from '../../middleware/rateLimit.js';
import { parseBody } from '../../validation.js';
import { BadRequestError, RateLimitedError, UnauthorizedError } from '../../errors.js';

// ---- Sign-in and account ----

const BCRYPT_COST = 12;
// Five wrong passwords from one address lock it out for 15 minutes.
const signInLimiter = createRateLimiter({ name: 'admin', max: 5, windowMs: 15 * 60_000 });
// Compared against when no admin has that email, so both failures take as long.
const dummyHash = bcrypt.hash(crypto.randomUUID(), BCRYPT_COST);

const accountView = (admin: typeof users.$inferSelect) => {
  return {
    email: admin.email,
    lastLoginAt: admin.lastLoginAt,
    passwordChangedAt: admin.passwordChangedAt,
  };
};

const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().min(1, 'Enter the email').max(200),
  password: z.string().min(1, 'Enter the password').max(200),
});

export const loginRouter = Router();

loginRouter.post('/login', async (req, res) => {
  const ip = req.ip ?? 'unknown';
  const lockout = await signInLimiter.blocked(ip);
  if (lockout.blocked) {
    throw new RateLimitedError(
      `Too many attempts. Try again in ${Math.ceil(lockout.retryAfterSec / 60)} min.`,
      lockout.retryAfterSec,
    );
  }

  const body = parseBody(credentialsSchema, req);

  const [admin] = await db
    .select()
    .from(users)
    .where(and(eq(sqlExpr`lower(${users.email})`, body.email), eq(users.role, 'admin')))
    .limit(1);
  const valid = await bcrypt.compare(body.password, admin?.passwordHash ?? (await dummyHash));
  if (!admin || !valid) {
    await signInLimiter.hit(ip);
    throw new UnauthorizedError('Wrong email or password', 'INVALID_CREDENTIALS');
  }

  await signInLimiter.reset(ip);
  const [signedIn] = await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, admin.id)).returning();
  res.json({ token: signAdminToken(signedIn), admin: accountView(signedIn) });
});

export const accountRouter = Router();

accountRouter.get('/me', async (req, res) => {
  const [admin] = await db.select().from(users).where(eq(users.id, req.admin!.id)).limit(1);
  res.json(accountView(admin));
});

const passwordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password').max(200),
  newPassword: z
    .string()
    .min(8, 'The new password needs at least 8 characters')
    // bcrypt ignores everything past 72 bytes.
    .refine((p) => Buffer.byteLength(p) <= 72, 'The new password is too long (72 bytes at most)'),
});

accountRouter.post('/password', async (req, res) => {
  const limitKey = `password:${req.admin!.id}`;
  const lockout = await signInLimiter.blocked(limitKey);
  if (lockout.blocked) {
    throw new RateLimitedError(
      `Too many attempts. Try again in ${Math.ceil(lockout.retryAfterSec / 60)} min.`,
      lockout.retryAfterSec,
    );
  }

  const body = parseBody(passwordSchema, req);

  const [admin] = await db.select().from(users).where(eq(users.id, req.admin!.id)).limit(1);
  if (!(await bcrypt.compare(body.currentPassword, admin.passwordHash))) {
    await signInLimiter.hit(limitKey);
    throw new BadRequestError('The current password is wrong', 'WRONG_PASSWORD');
  }
  if (body.newPassword === body.currentPassword) {
    throw new BadRequestError('The new password is the same as the current one');
  }

  await signInLimiter.reset(limitKey);
  // A new token version signs out every other admin session; this one gets a fresh token.
  const [updated] = await db
    .update(users)
    .set({
      passwordHash: await bcrypt.hash(body.newPassword, BCRYPT_COST),
      tokenVersion: admin.tokenVersion + 1,
      passwordChangedAt: new Date(),
    })
    .where(eq(users.id, admin.id))
    .returning();
  res.json({ token: signAdminToken(updated), admin: accountView(updated) });
});
