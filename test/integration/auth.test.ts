import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { db } from '../../src/db/index.js';
import { users, refreshTokens, userSettings } from '../../src/db/schema.js';
import { eq } from 'drizzle-orm';
import { createUser } from '../factories.js';
import { generateRefreshToken, signAccessToken, hashToken, forgetAuthUser } from '../../src/middleware/auth.js';
import { pruneRefreshTokens } from '../../src/services/telemetry.js';
import jwt from 'jsonwebtoken';
import { config } from '../../src/config.js';

describe('Auth routes & token lifecycle', () => {
  const app = createApp();

  it('BE-AUTH-001: Register user returns 201 with valid tokens and profile', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'reg_test1@example.com',
      displayName: 'Reg User 1',
      password: 'password123',
    });
    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('accessToken');
    expect(res.body).toHaveProperty('refreshToken');
    expect(res.body.user.email).toBe('reg_test1@example.com');
    expect(res.body.user.displayName).toBe('Reg User 1');
  });

  it('BE-AUTH-002: Register user rejects missing email with 400', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      displayName: 'No Email',
      password: 'password123',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('BE-AUTH-003: Register user rejects missing password with 400', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'nopass@example.com',
      displayName: 'No Pass',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('BE-AUTH-004: Register user rejects missing displayName with 400', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'noname@example.com',
      password: 'password123',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('BE-AUTH-005: Register user rejects duplicate email with 409 EMAIL_TAKEN', async () => {
    await createUser({ email: 'duplicate@example.com' });
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'duplicate@example.com',
      displayName: 'Duplicate',
      password: 'password123',
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it("BE-AUTH-022: Register with language 'hi' stores it in user_settings", async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'reg_hi@example.com',
      displayName: 'Reg Hi',
      password: 'password123',
      language: 'hi',
    });
    expect(res.status).toBe(201);
    const [row] = await db.select().from(userSettings).where(eq(userSettings.userId, res.body.user.id));
    expect(row).toBeDefined();
    expect(row.language).toBe('hi');
  });

  it('BE-AUTH-023: Register with unsupported language code returns 400 BAD_REQUEST', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'reg_xx@example.com',
      displayName: 'Reg XX',
      password: 'password123',
      language: 'xx',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('BE-AUTH-025: Register gives form mistakes codes of their own, keeping the English message', async () => {
    const short = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: 'short@example.com', displayName: 'Short', password: 'abc' });
    expect(short.status).toBe(400);
    expect(short.body.error).toEqual({ code: 'PASSWORD_TOO_SHORT', message: 'Password must be at least 8 characters' });

    const email = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: 'not-an-email', displayName: 'Bad', password: 'password123' });
    expect(email.body.error).toEqual({ code: 'INVALID_EMAIL', message: 'Enter a valid email address' });
  });

  it('BE-AUTH-024: Register without language leaves user_settings language as null', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'reg_nolang@example.com',
      displayName: 'Reg NoLang',
      password: 'password123',
    });
    expect(res.status).toBe(201);
    const rows = await db.select().from(userSettings).where(eq(userSettings.userId, res.body.user.id));
    expect(rows).toHaveLength(0);
  });

  it('BE-AUTH-006: Login succeeds with correct credentials and returns tokens', async () => {
    const { rawPassword } = await createUser({ email: 'login_ok@example.com' });
    const res = await request(app).post('/api/v1/auth/login').send({
      email: 'login_ok@example.com',
      password: rawPassword,
    });
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('accessToken');
    expect(res.body).toHaveProperty('refreshToken');
    expect(res.body.user.email).toBe('login_ok@example.com');
  });

  it('BE-AUTH-007: Login rejects non-existent email with 401 INVALID_CREDENTIALS', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({
      email: 'nonexistent@example.com',
      password: 'password123',
    });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('BE-AUTH-008: Login rejects incorrect password with 401 INVALID_CREDENTIALS', async () => {
    await createUser({ email: 'wrong_pw@example.com' });
    const res = await request(app).post('/api/v1/auth/login').send({
      email: 'wrong_pw@example.com',
      password: 'wrong_password_attempt',
    });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('BE-AUTH-009: Login rejects missing email with 400 BAD_REQUEST', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({
      password: 'password123',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('BE-AUTH-010: Login rejects missing password with 400 BAD_REQUEST', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({
      email: 'any@example.com',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('BE-AUTH-011: Token refresh rotates refresh token and returns new tokens', async () => {
    const { refreshToken } = await createUser();
    const res = await request(app).post('/api/v1/auth/refresh').send({
      refreshToken,
    });
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('accessToken');
    expect(res.body).toHaveProperty('refreshToken');
    expect(res.body.refreshToken).not.toBe(refreshToken);

    // Old token is revoked and cannot be reused
    const reuseRes = await request(app).post('/api/v1/auth/refresh').send({
      refreshToken,
    });
    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.error.code).toBe('UNAUTHORIZED');
  });

  it('BE-AUTH-012: Token refresh rejects missing refreshToken with 400', async () => {
    const res = await request(app).post('/api/v1/auth/refresh').send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('BE-AUTH-013: Token refresh rejects invalid refreshToken with 401', async () => {
    const res = await request(app).post('/api/v1/auth/refresh').send({
      refreshToken: 'totally-invalid-refresh-token',
    });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('BE-AUTH-014: Token refresh rejects deleted user with 401', async () => {
    const { user, refreshToken } = await createUser();
    // Delete user from db directly
    await db.delete(users).where(eq(users.id, user.id));
    const res = await request(app).post('/api/v1/auth/refresh').send({
      refreshToken,
    });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('BE-AUTH-015: Logout revokes refresh token successfully', async () => {
    const { refreshToken } = await createUser();
    const logoutRes = await request(app).post('/api/v1/auth/logout').send({
      refreshToken,
    });
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.ok).toBe(true);

    // Refreshing with revoked token fails
    const refreshRes = await request(app).post('/api/v1/auth/refresh').send({
      refreshToken,
    });
    expect(refreshRes.status).toBe(401);
  });

  it('BE-AUTH-016: Logout handles request without refreshToken gracefully', async () => {
    const res = await request(app).post('/api/v1/auth/logout').send({});
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it('BE-VAL-020: Logout rejects a refreshToken that is not a string', async () => {
    const res = await request(app).post('/api/v1/auth/logout').send({ refreshToken: 12345 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('BE-AUTH-017: requireAuth middleware rejects requests missing auth header', async () => {
    const res = await request(app).get('/api/v1/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('BE-AUTH-018: requireAuth middleware rejects malformed authorization header', async () => {
    const res = await request(app).get('/api/v1/me').set('Authorization', 'Basic 12345');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('BE-AUTH-019: requireAuth middleware rejects invalid jwt signature or structure', async () => {
    const res = await request(app).get('/api/v1/me').set('Authorization', 'Bearer invalid.jwt.payload');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('BE-AUTH-020: signAccessToken creates valid token string', () => {
    const payload = { id: 'usr_123', email: 'test@example.com' };
    const token = signAccessToken(payload);
    expect(typeof token).toBe('string');
    expect(token.length).toBeGreaterThan(20);
  });

  it('BE-AUTH-021: generateRefreshToken generates unique hex tokens', () => {
    const t1 = generateRefreshToken();
    const t2 = generateRefreshToken();
    expect(typeof t1).toBe('string');
    expect(t1.length).toBeGreaterThan(20);
    expect(t1).not.toBe(t2);
  });
});

describe('Auth routes: edge cases', () => {
  const app = createApp();

  it('BE-AUTH-EXTRA-001: rejects login when password hash in database is malformed', async () => {
    const { user } = await createUser();
    // Update hash to invalid bcrypt string
    await db.update(users).set({ passwordHash: 'corrupted_hash' }).where(eq(users.id, user.id));

    const res = await request(app).post('/api/v1/auth/login').send({
      email: user.email,
      password: 'password123',
    });

    expect(res.status).toBe(401);
  });

  it('BE-AUTH-EXTRA-002: requireAuth middleware rejects expired accessToken', async () => {
    const { user } = await createUser();
    const expiredToken = jwt.sign({ id: user.id, email: user.email }, config.JWT_SECRET, { expiresIn: -100 });

    const res = await request(app).get('/api/v1/me').set('Authorization', `Bearer ${expiredToken}`);

    expect(res.status).toBe(401);
  });

  it('BE-AUTH-EXTRA-003: requireAuth middleware rejects token signed with wrong secret', async () => {
    const { user } = await createUser();
    const fakeToken = jwt.sign({ id: user.id, email: user.email }, 'wrong_secret_key_123');

    const res = await request(app).get('/api/v1/me').set('Authorization', `Bearer ${fakeToken}`);

    expect(res.status).toBe(401);
  });

  it('BE-AUTH-EXTRA-004: POST /api/v1/auth/logout with empty body succeeds (no-op)', async () => {
    const res = await request(app).post('/api/v1/auth/logout').send({});
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });
});

describe('Auth routes: error branches', () => {
  const app = createApp();

  it('BE-AUTH-BR-001: authRouter handles error when user lookup fails during refresh', async () => {
    const { user, refreshToken } = await createUser();
    // Delete user after getting refresh token
    await db.delete(users).where(eq(users.id, user.id));

    const res = await request(app).post('/api/v1/auth/refresh').send({ refreshToken });
    expect(res.status).toBe(401);
  });

  it('BE-AUTH-BR-002: requireAuth sets user on req object and continues', async () => {
    const { user, token } = await createUser();
    const res = await request(app).get('/api/v1/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(user.id);
  });
});

describe('Auth: refresh token hashing and rate limiting', () => {
  const app = createApp();

  it('BE-AUTH-SEC-001: stores hashed refresh token in database matching sha256 of returned token', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'hash_test@example.com',
      displayName: 'Hash Test User',
      password: 'password123',
    });
    expect(res.status).toBe(201);
    const { refreshToken, user } = res.body;

    const [stored] = await db.select().from(refreshTokens).where(eq(refreshTokens.userId, user.id));
    expect(stored).toBeDefined();
    expect(stored.token).not.toBe(refreshToken);
    expect(stored.token).toBe(hashToken(refreshToken));

    // Refresh with returned token still works
    const refreshRes = await request(app).post('/api/v1/auth/refresh').send({ refreshToken });
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body).toHaveProperty('refreshToken');

    // Logout revokes it
    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .send({ refreshToken: refreshRes.body.refreshToken });
    expect(logoutRes.status).toBe(200);

    const revokedRefreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: refreshRes.body.refreshToken });
    expect(revokedRefreshRes.status).toBe(401);
  });

  it('BE-AUTH-SEC-002: rate limits login after 5 failed attempts and returns 429 on 6th attempt', async () => {
    const { user, rawPassword } = await createUser({ email: 'ratelimit_login@example.com' });

    // 5 failed attempts
    for (let i = 0; i < 5; i++) {
      const failRes = await request(app).post('/api/v1/auth/login').send({
        email: user.email,
        password: 'wrong_password',
      });
      expect(failRes.status).toBe(401);
    }

    // 6th attempt is rate limited
    const blockedRes = await request(app).post('/api/v1/auth/login').send({
      email: user.email,
      password: 'wrong_password',
    });
    expect(blockedRes.status).toBe(429);
    expect(blockedRes.body.error.code).toBe('RATE_LIMITED');
    expect(blockedRes.headers['retry-after']).toBeDefined();
    // The apps say how long to wait in their own language.
    expect(blockedRes.body.error.retryAfter).toBe(Number(blockedRes.headers['retry-after']));

    // Even with correct password, still blocked while locked out
    const blockedCorrectRes = await request(app).post('/api/v1/auth/login').send({
      email: user.email,
      password: rawPassword,
    });
    expect(blockedCorrectRes.status).toBe(429);
    expect(blockedCorrectRes.body.error.code).toBe('RATE_LIMITED');
  });

  it('BE-AUTH-SEC-003: successful login resets failed login attempt counter', async () => {
    const { user, rawPassword } = await createUser({ email: 'ratelimit_reset@example.com' });

    // 4 failed attempts
    for (let i = 0; i < 4; i++) {
      const failRes = await request(app).post('/api/v1/auth/login').send({
        email: user.email,
        password: 'wrong_password',
      });
      expect(failRes.status).toBe(401);
    }

    // 5th attempt succeeds and resets counter
    const successRes = await request(app).post('/api/v1/auth/login').send({
      email: user.email,
      password: rawPassword,
    });
    expect(successRes.status).toBe(200);

    // Another wrong attempt should only be 1st failed attempt, not blocked
    const afterRes = await request(app).post('/api/v1/auth/login').send({
      email: user.email,
      password: 'wrong_password',
    });
    expect(afterRes.status).toBe(401);
  });

  it('BE-AUTH-SEC-004: requireAuth serves a known user from its short-lived cache', async () => {
    const { user, token } = await createUser();

    const first = await request(app).get('/api/v1/me/favourites/ids').set('Authorization', `Bearer ${token}`);
    expect(first.status).toBe(200);

    // Same token again: the row is gone but the first request cached that the user exists.
    await db.delete(users).where(eq(users.id, user.id));
    const second = await request(app).get('/api/v1/me/favourites/ids').set('Authorization', `Bearer ${token}`);
    expect(second.status).toBe(200);

    // Forget the user, as a deletion route would, and the next request reads the database again.
    forgetAuthUser(user.id);
    const third = await request(app).get('/api/v1/me/favourites/ids').set('Authorization', `Bearer ${token}`);
    expect(third.status).toBe(401);
    expect(third.body.error.code).toBe('UNAUTHORIZED');
  });

  it('BE-AUTH-SEC-005: forgetAuthUser makes a deleted user fail immediately', async () => {
    const { user, token } = await createUser();
    await request(app).get('/api/v1/me/favourites/ids').set('Authorization', `Bearer ${token}`);

    await db.delete(users).where(eq(users.id, user.id));
    forgetAuthUser(user.id);

    const res = await request(app).get('/api/v1/me/favourites/ids').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe('User no longer exists');
  });

  it('BE-AUTH-SEC-006: a refresh token older than 90 days is refused', async () => {
    const { user, refreshToken } = await createUser();
    await db
      .update(refreshTokens)
      .set({ createdAt: new Date(Date.now() - 91 * 24 * 60 * 60 * 1000) })
      .where(eq(refreshTokens.userId, user.id));

    const res = await request(app).post('/api/v1/auth/refresh').send({ refreshToken });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('BE-AUTH-SEC-007: rotation leaves exactly one row for the session', async () => {
    const { user, refreshToken } = await createUser();

    const res = await request(app).post('/api/v1/auth/refresh').send({ refreshToken });
    expect(res.status).toBe(200);

    // The spent row went and the new one arrived: still one row.
    let rows = await db.select().from(refreshTokens).where(eq(refreshTokens.userId, user.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].token).toBe(hashToken(res.body.refreshToken));

    // The new token still works and again leaves one row.
    const again = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: res.body.refreshToken });
    expect(again.status).toBe(200);
    rows = await db.select().from(refreshTokens).where(eq(refreshTokens.userId, user.id));
    expect(rows).toHaveLength(1);
  });

  it('BE-AUTH-SEC-008: pruneRefreshTokens removes revoked and expired rows and keeps live ones', async () => {
    const { user } = await createUser();
    const old = new Date(Date.now() - 91 * 24 * 60 * 60 * 1000);
    await db.insert(refreshTokens).values([
      { userId: user.id, token: hashToken('revoked-token'), revoked: true },
      { userId: user.id, token: hashToken('expired-token'), createdAt: old },
    ]);

    await pruneRefreshTokens();

    const rows = await db.select().from(refreshTokens).where(eq(refreshTokens.userId, user.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].revoked).toBe(false);
  });
});
