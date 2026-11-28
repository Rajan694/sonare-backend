import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { Express } from 'express';
import { db } from '../src/db/index.js';
import { appSettings, pipedHosts } from '../src/db/schema.js';
import {
  flushPipedHostWrites,
  loadPipedHosts,
  signPipedHostRequest,
  type PipedHost,
  type PipedHostAction,
} from '../src/services/pipedHosts.js';

// Phones for the Piped host tests (services/pipedHosts.ts), on the default tailnet.

export const HOST_KEY = 'host-gate-key';

export const PHONE_A = {
  uuid: '11111111-1111-4111-8111-111111111111',
  name: 'realme-x2',
  api_url: 'https://sonare-host-rmx1992.tailb61775.ts.net',
};
export const PHONE_B = {
  uuid: '22222222-2222-4222-8222-222222222222',
  name: 'pixel-6',
  api_url: 'https://sonare-host-pixel6.tailb61775.ts.net',
};
export const PHONE_C = {
  uuid: '33333333-3333-4333-8333-333333333333',
  name: 'moto-g',
  api_url: 'https://sonare-host-motog.tailb61775.ts.net',
};

/** Empties the registry, in the database and in memory. */
export const resetPipedHosts = async (): Promise<void> => {
  await flushPipedHostWrites();
  await db.delete(pipedHosts);
  await db.delete(appSettings).where(eq(appSettings.key, 'piped_hosts_epoch'));
  await loadPipedHosts();
};

/** Puts hosts straight into the database and loads them, for tests that don't exercise the protocol. */
export const seedPipedHosts = async (rows: Partial<PipedHost>[]): Promise<void> => {
  await db.insert(pipedHosts).values(
    rows.map((r) => ({
      deviceUuid: r.deviceUuid!,
      name: r.name ?? 'phone',
      apiUrl: r.apiUrl!,
      role: r.role ?? 'standby',
      priority: r.priority ?? 100,
      epoch: r.epoch ?? 0,
      lastTs: r.lastTs ?? 0,
      network: r.network ?? 'wifi',
      metered: r.metered ?? false,
      status: r.status ?? 'ok',
      failures: r.failures ?? 0,
      retryAt: r.retryAt ?? null,
    })),
  );
  await loadPipedHosts();
};

export const seedPhone = (phone: typeof PHONE_A, extra: Partial<PipedHost> = {}): Partial<PipedHost> => ({
  deviceUuid: phone.uuid,
  name: phone.name,
  apiUrl: phone.api_url,
  ...extra,
});

let clock = Date.now() - 60_000;
/** Each call is a millisecond later than the last, so no two requests look like a replay. */
export const nextTs = (): number => {
  clock = Math.max(clock + 1, Date.now() - 60_000);
  return clock;
};

const ROLE_FOR: Record<PipedHostAction, string> = { register: 'standby', claim: 'active', release: 'released' };

/** A signed request from a phone. `signature` replaces the right one; `key` signs with another key. */
export const hostRequest = (
  app: Express,
  action: PipedHostAction,
  fields: Record<string, unknown>,
  { signature, key = HOST_KEY }: { signature?: string; key?: string } = {},
) => {
  const body = { action, role: ROLE_FOR[action], ts: nextTs(), network: 'wifi', metered: false, ...fields };
  const sig = signature ?? signPipedHostRequest(body as unknown as Parameters<typeof signPipedHostRequest>[0], key);
  return request(app).post(`/api/v1/piped-hosts/${action}`).set('X-Sonare-Signature', sig).send(body);
};

/** An error that undici reports when nothing answers. */
export const refused = (): Error => Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
