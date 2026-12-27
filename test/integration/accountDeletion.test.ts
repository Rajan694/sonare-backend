import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createApp } from '../../src/app.js';
import { db } from '../../src/db/index.js';
import { activityDaily, errorLogs, users } from '../../src/db/schema.js';
import { redis } from '../../src/services/cache.js';
import {
  _resetTelemetryStateForTesting,
  flushTelemetry,
  recordError,
  stopRecordingUser,
} from '../../src/services/telemetry.js';
import { createUser } from '../factories.js';

// What deleting an account must remove beyond the tables that cascade from users (BE-ME-048).
describe('Account deletion: activity, error reports and cached suggestions', () => {
  const app = createApp();

  const clear = async () => {
    vi.restoreAllMocks();
    _resetTelemetryStateForTesting();
    await db.delete(activityDaily);
    await db.delete(errorLogs);
  };
  beforeEach(clear);
  afterEach(clear);

  const getMe = (token: string, install?: string) => {
    const req = request(app).get('/api/v1/me').set('Authorization', `Bearer ${token}`).set('x-sonare-client', 'web');
    return install ? req.set('x-sonare-install', install) : req;
  };
  const deleteMe = (token: string) =>
    request(app)
      .delete('/api/v1/me')
      .set('Authorization', `Bearer ${token}`)
      .set('x-sonare-client', 'web')
      .send({ password: 'password123' });
  const activityOf = (actor: string) => db.select().from(activityDaily).where(eq(activityDaily.actor, actor));

  it('BE-ME-083: its daily activity goes, and nothing is recorded under its id afterwards', async () => {
    const { user, token } = await createUser();
    const other = await createUser();
    const install = crypto.randomUUID();
    // Stored on an earlier day, stored today, and still in the buffer.
    await db.insert(activityDaily).values({ day: '2026-01-05', actor: user.id, kind: 'user', client: 'mobile' });
    await getMe(token, install);
    await getMe(other.token);
    await flushTelemetry();
    expect(await activityOf(user.id)).toHaveLength(2);
    await request(app).get('/api/v1/me').set('Authorization', `Bearer ${token}`).set('x-sonare-client', 'linux');

    expect((await deleteMe(token)).status).toBe(200);
    // Another device whose access token hasn't expired yet.
    expect((await getMe(token, install)).status).toBe(401);
    await flushTelemetry();

    expect(await activityOf(user.id)).toHaveLength(0);
    expect(await activityOf(other.user.id)).toHaveLength(1);

    // This device carries on as a guest, and is counted as one.
    await request(app).get('/api/v1/me').set('x-sonare-client', 'web').set('x-sonare-install', install);
    await flushTelemetry();
    expect((await activityOf(install)).map((r) => r.kind)).toEqual(['guest']);
  });

  it('BE-ME-084: error reports stay but no longer say whose they were', async () => {
    const { user, token } = await createUser();
    const other = await createUser();
    recordError({ source: 'web', message: 'stored', userId: user.id });
    recordError({ source: 'web', message: 'theirs', userId: other.user.id });
    await flushTelemetry();
    recordError({ source: 'web', message: 'buffered', userId: user.id });

    expect((await deleteMe(token)).status).toBe(200);
    const late = await request(app)
      .post('/api/v1/client-errors')
      .set('Authorization', `Bearer ${token}`)
      .send({ source: 'web', message: 'late' });
    expect(late.status).toBe(204);
    await flushTelemetry();

    const rows = await db.select({ message: errorLogs.message, userId: errorLogs.userId }).from(errorLogs);
    expect(Object.fromEntries(rows.map((r) => [r.message, r.userId]))).toEqual({
      stored: null,
      buffered: null,
      late: null,
      theirs: other.user.id,
    });
  });

  it('BE-ME-085: its cached "You may like" goes; another account keeps its own', async () => {
    const { user, token } = await createUser();
    const other = await createUser();
    await redis.set(`ai:ymal:${user.id}`, '{"picks":[]}');
    await redis.set(`ai:ymal:${other.user.id}`, '{"picks":[]}');

    expect((await deleteMe(token)).status).toBe(200);

    expect(await redis.get(`ai:ymal:${user.id}`)).toBeNull();
    expect(await redis.get(`ai:ymal:${other.user.id}`)).not.toBeNull();
  });

  it('BE-ME-086: stopRecordingUser waits for a flush that is already writing', async () => {
    const { user, token } = await createUser();
    await getMe(token);
    let written = false;
    const flush = flushTelemetry().then(() => {
      written = true;
    });

    await stopRecordingUser(user.id);

    expect(written).toBe(true);
    await flush;
  });

  it('BE-ME-087: when the deletion fails, the account keeps its activity and is still recorded', async () => {
    const { user, token } = await createUser();
    await db.insert(activityDaily).values({ day: '2026-01-05', actor: user.id, kind: 'user', client: 'mobile' });
    vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('database went away'));

    expect((await deleteMe(token)).status).toBe(500);

    expect(await db.select().from(users).where(eq(users.id, user.id))).toHaveLength(1);
    await getMe(token);
    await flushTelemetry();
    expect(await activityOf(user.id)).toHaveLength(2);
  });
});
