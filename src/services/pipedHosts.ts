import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { request } from 'undici';
import { db } from '../db/index.js';
import { appSettings, pipedHosts } from '../db/schema.js';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { describeError } from '../errors.js';
import { pipedDispatcher } from '../upstream/pipedNet.js';

// Phones hosting Piped (sonare-hostd in sonare-piped-host), each behind its own Funnel URL. They
// tell the backend about themselves with signed register / claim / release requests, sent only
// when their state changes (no heartbeat, so Render's free instance can sleep). The backend sends
// Piped traffic to the active phone, then to healthy standbys, then to env PIPED_API_URL
// (settings.ts pipedTargets). All hosts are kept in memory; every change is written through to
// piped_hosts. A 60 s loop checks each one's /healthcheck while the instance is awake.

export type PipedHost = typeof pipedHosts.$inferSelect;
export type PipedHostRole = 'active' | 'standby' | 'released';
export type PipedHostStatus = 'ok' | 'down' | 'unknown';
export type PipedHostAction = 'register' | 'claim' | 'release';
export type PipedHostNetwork = 'wifi' | 'mobile' | 'unknown';
/** `superseded`: the phone said it was active, but another phone claimed after it. */
export type PipedHostYou = PipedHostRole | 'superseded' | 'unknown';

let hosts: PipedHost[] = [];
/** The newest epoch ever handed out; claims count up from it. */
let epochHighWater = 0;
/** Kept in app_settings only when the host holding the newest epoch is deleted, so epochs never repeat. */
const EPOCH_KEY = 'piped_hosts_epoch';

/** What the last check found, for the admin page. Not stored: a restart forgets it. */
interface CheckInfo {
  lastCheckedAt: Date | null;
  lastError: string | null;
  latencyMs: number | null;
}
const checks = new Map<string, CheckInfo>();

// Requests and admin changes are applied one at a time: each reads the registry, writes the
// database, then updates memory, and two at once could otherwise interleave.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
};

/** Resolves once every change made so far is in the database (shutdown waits for it). */
export const flushPipedHostWrites = (): Promise<void> => serial(async () => {});

export const loadPipedHosts = async (): Promise<void> => {
  const rows = await db.select().from(pipedHosts);
  const [saved] = await db.select().from(appSettings).where(eq(appSettings.key, EPOCH_KEY)).limit(1);
  hosts = rows;
  checks.clear();
  epochHighWater = Math.max(0, Number(saved?.value) || 0, ...rows.map((h) => h.epoch));
};

export const listPipedHosts = (): readonly PipedHost[] => hosts;

export const getPipedHost = (uuid: string): PipedHost | undefined => hosts.find((h) => h.deviceUuid === uuid);

export const activePipedHost = (): PipedHost | undefined => hosts.find((h) => h.role === 'active');

/** The newest claim's epoch. */
export const pipedHostsEpoch = (): number => epochHighWater;

/** The registered host a url (API or proxy, any port) points at. */
export const pipedHostForUrl = (url: string): PipedHost | undefined => {
  try {
    const hostname = new URL(url).hostname;
    return hosts.find((h) => new URL(h.apiUrl).hostname === hostname);
  } catch {
    return undefined;
  }
};

// ---- Choosing a host

/** `unknown` (registered, not checked yet) counts as healthy until a check or a request says otherwise. */
const healthy = (h: PipedHost) => h.status !== 'down';

/**
 * The hosts Piped traffic may go to, best first: the active one, then standbys, those on an
 * unmetered network before metered ones, then by priority (lower first). Down and released
 * hosts are left out. settings.ts puts the admin's pin before these and env PIPED_API_URL after.
 */
export const pipedHostCandidates = (): PipedHost[] => {
  const active = hosts.filter((h) => h.role === 'active' && healthy(h));
  const standby = hosts
    .filter((h) => h.role === 'standby' && healthy(h))
    .sort(
      (a, b) =>
        Number(a.metered) - Number(b.metered) ||
        a.priority - b.priority ||
        b.epoch - a.epoch ||
        a.deviceUuid.localeCompare(b.deviceUuid),
    );
  return [...active, ...standby];
};

/**
 * Phones with a role that are marked down, active first, then by priority: the last resort when
 * PIPED_API_URL is 'off'. A phone that just came back then gets traffic before a check notices.
 */
export const pipedHostLastResort = (): PipedHost[] =>
  hosts
    .filter((h) => (h.role === 'active' || h.role === 'standby') && !healthy(h))
    .sort(
      (a, b) =>
        Number(b.role === 'active') - Number(a.role === 'active') ||
        a.priority - b.priority ||
        b.epoch - a.epoch ||
        a.deviceUuid.localeCompare(b.deviceUuid),
    );

// ---- Health

const CHECK_TICK_MS = 60_000;
/** Room for a Funnel relay to rebuild its tunnel to the phone (see PIPED_CONNECT_TIMEOUT_MS). */
const CHECK_TIMEOUT_MS = 10_000;
/** A down host is checked again after 1, 2, 4 then every 5 minutes. */
const MAX_RETRY_MS = 5 * 60_000;

/**
 * Changes health fields in memory now, and in the database in the background (logged, not
 * thrown). The write saves what memory holds when it runs, so a claim applied in between
 * (which resets health) isn't overwritten by an older value.
 */
const patchHealth = (uuid: string, patch: Pick<PipedHost, 'status' | 'failures' | 'retryAt'>): void => {
  hosts = hosts.map((h) => (h.deviceUuid === uuid ? { ...h, ...patch, updatedAt: new Date() } : h));
  void serial(async () => {
    const h = getPipedHost(uuid);
    if (!h) return;
    try {
      await db
        .update(pipedHosts)
        .set({ status: h.status, failures: h.failures, retryAt: h.retryAt, updatedAt: h.updatedAt })
        .where(eq(pipedHosts.deviceUuid, uuid));
    } catch (err) {
      logger.warn({ err }, 'Piped hosts: could not save a health change');
    }
  });
};

/**
 * Takes a host out of rotation until a check finds it back. Requests that fail on a host
 * already down don't push its next check further out; only failed checks do.
 */
export const markPipedHostDown = (uuid: string, reason: string, { fromCheck = false } = {}): void => {
  const h = getPipedHost(uuid);
  if (!h) return;
  checks.set(uuid, { ...(checks.get(uuid) ?? { latencyMs: null }), lastCheckedAt: new Date(), lastError: reason });
  if (h.status === 'down' && !fromCheck) return;
  const failures = h.failures + 1;
  const retryAt = new Date(Date.now() + Math.min(CHECK_TICK_MS * 2 ** (failures - 1), MAX_RETRY_MS));
  if (h.status !== 'down') logger.warn({ host: h.name, reason }, 'Piped host is down');
  patchHealth(uuid, { status: 'down', failures, retryAt });
};

/** A host found answering. Writes the database only if that changes anything. */
export const markPipedHostOk = (uuid: string, latencyMs: number | null = null): void => {
  const h = getPipedHost(uuid);
  if (!h) return;
  checks.set(uuid, { lastCheckedAt: new Date(), lastError: null, latencyMs });
  if (h.status === 'ok' && h.failures === 0 && h.retryAt === null) return;
  if (h.status === 'down') logger.info({ host: h.name }, 'Piped host is back');
  patchHealth(uuid, { status: 'ok', failures: 0, retryAt: null });
};

/**
 * A Piped request through a host marked down just worked, so it is back. Phones marked down still
 * get traffic when PIPED_API_URL is off, and without this one that came back stayed "Piped down"
 * on the admin page until its next check (up to 5 minutes) while songs played from it.
 */
export const markPipedHostAnswered = (uuid: string): void => {
  const h = getPipedHost(uuid);
  if (!h || h.status !== 'down') return;
  const prev = checks.get(uuid);
  checks.set(uuid, { lastCheckedAt: prev?.lastCheckedAt ?? null, latencyMs: prev?.latencyMs ?? null, lastError: null });
  logger.info({ host: h.name }, 'Piped host is back (a request got through)');
  patchHealth(uuid, { status: 'ok', failures: 0, retryAt: null });
};

export const markPipedHostAnsweredByUrl = (url: string): void => {
  const h = pipedHostForUrl(url);
  if (h) markPipedHostAnswered(h.deviceUuid);
};

export const markPipedHostDownByUrl = (url: string, reason: string): PipedHost | undefined => {
  const h = pipedHostForUrl(url);
  if (h) markPipedHostDown(h.deviceUuid, reason);
  return h;
};

/** The loop's ticks drift; a retry due a moment after a tick is taken on that tick. */
const DUE_SLACK_MS = 5_000;

export const isPipedHostCheckDue = (h: PipedHost, now = Date.now()): boolean =>
  h.role !== 'released' && (h.status !== 'down' || (h.retryAt?.getTime() ?? 0) <= now + DUE_SLACK_MS);

export interface PipedHostCheck {
  ok: boolean;
  ms: number;
  error?: string;
}

/** GET <api_url>/healthcheck with the key, the way Piped itself is called. */
export const checkPipedHost = async (uuid: string): Promise<PipedHostCheck | null> => {
  const h = getPipedHost(uuid);
  if (!h) return null;
  const started = Date.now();
  try {
    const { statusCode, body } = await request(new URL('/healthcheck', h.apiUrl), {
      headers: { 'User-Agent': 'Sonare/1.0', ...(config.PIPED_KEY ? { 'X-Sonare-Key': config.PIPED_KEY } : {}) },
      dispatcher: pipedDispatcher(),
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    await body.dump();
    if (statusCode < 200 || statusCode >= 300) throw new Error(`HTTP ${statusCode}`);
    const ms = Date.now() - started;
    markPipedHostOk(uuid, ms);
    return { ok: true, ms };
  } catch (e) {
    const error = describeError(e);
    markPipedHostDown(uuid, error, { fromCheck: true });
    return { ok: false, ms: Date.now() - started, error };
  }
};

let running = false;

/** Checks every host that is due, one at a time. Overlapping calls do nothing. */
export const runPipedHostChecks = async (now = Date.now()): Promise<void> => {
  if (running) return;
  running = true;
  try {
    for (const h of hosts) {
      if (isPipedHostCheckDue(h, now)) await checkPipedHost(h.deviceUuid);
    }
  } finally {
    running = false;
  }
};

let started = false;

/** `afterRound` runs after each round of checks (pipedAlerts.ts, which can't be imported here: it needs this file). */
export const startPipedHostChecks = (afterRound: () => Promise<void> = async () => {}): void => {
  if (started) return;
  started = true;
  const round = () => void runPipedHostChecks().then(afterRound);
  round();
  setInterval(round, CHECK_TICK_MS).unref();
};

// ---- The phones' protocol

/** api_url must be one of our phones' Funnel URLs: https, no port, no path. */
export const pipedHostUrlPattern = (tailnet: string = config.PIPED_HOSTS_TAILNET): RegExp =>
  new RegExp(`^https://sonare-host-[a-z0-9-]+\\.${tailnet.replace(/\./g, '\\.')}$`);

export interface PipedHostSigned {
  uuid: string;
  action: PipedHostAction;
  role: PipedHostRole;
  api_url: string;
  ts: number;
}

/** The signed string: `uuid|action|role|api_url|ts`, with ts in decimal Unix milliseconds. */
export const pipedHostCanonical = (f: PipedHostSigned): string =>
  `${f.uuid}|${f.action}|${f.role}|${f.api_url}|${f.ts}`;

/** Lowercase hex HMAC-SHA256 of the canonical string, keyed with PIPED_KEY. */
export const signPipedHostRequest = (f: PipedHostSigned, key: string): string =>
  crypto.createHmac('sha256', key).update(pipedHostCanonical(f)).digest('hex');

export const verifyPipedHostSignature = (f: PipedHostSigned, signature: string | undefined, key: string): boolean => {
  if (!signature || !/^[0-9a-fA-F]{64}$/.test(signature)) return false;
  const expected = Buffer.from(signPipedHostRequest(f, key), 'hex');
  return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
};

export interface PipedHostRequest extends PipedHostSigned {
  name: string;
  priority?: number;
  version?: string;
  network: PipedHostNetwork;
  metered: boolean;
  /** On a claim (or a register that turns out superseded): what the previous active phone becomes. */
  mode: 'handover' | 'standby';
}

export interface PipedHostReply {
  ok: boolean;
  you: PipedHostYou;
  epoch: number;
  active: { uuid: string; name: string; api_url: string } | null;
}

export type PipedHostOutcome = { replayed: true } | { replayed: false; reply: PipedHostReply };

const reply = (ok: boolean, you: PipedHostYou): PipedHostOutcome => {
  const active = activePipedHost();
  return {
    replayed: false,
    reply: {
      ok,
      you,
      epoch: epochHighWater,
      active: active ? { uuid: active.deviceUuid, name: active.name, api_url: active.apiUrl } : null,
    },
  };
};

type Changes = Map<string, Partial<PipedHost>>;

/** Writes every change in one transaction, then applies it in memory. */
const commit = async (changes: Changes, inserted: PipedHost | null, epoch: number): Promise<void> => {
  await db.transaction(async (tx) => {
    if (inserted) await tx.insert(pipedHosts).values(inserted);
    for (const [uuid, patch] of changes) {
      await tx.update(pipedHosts).set(patch).where(eq(pipedHosts.deviceUuid, uuid));
    }
  });
  hosts = hosts.map((h) => {
    const patch = changes.get(h.deviceUuid);
    return patch ? { ...h, ...patch } : h;
  });
  if (inserted) hosts = [...hosts, inserted];
  epochHighWater = epoch;
};

/** Takes the active role for `uuid`, at a new epoch; the previous active phone becomes `previousRole`. */
const takeActive = (changes: Changes, uuid: string, previousRole: PipedHostRole, now: Date): number => {
  const epoch = epochHighWater + 1;
  const previous = activePipedHost();
  if (previous && previous.deviceUuid !== uuid) {
    changes.set(previous.deviceUuid, { ...changes.get(previous.deviceUuid), role: previousRole, updatedAt: now });
  }
  changes.set(uuid, { ...changes.get(uuid), role: 'active', epoch, updatedAt: now });
  return epoch;
};

/**
 * Applies a request whose signature and clock the route already checked. A request not newer
 * than the last one accepted from that phone is a replay. An unknown phone's claim or release
 * is answered `unknown` (register first); it is never told to stop.
 */
export const applyPipedHostRequest = (r: PipedHostRequest): Promise<PipedHostOutcome> =>
  serial(async () => {
    const existing = getPipedHost(r.uuid);
    if (existing && r.ts <= existing.lastTs) return { replayed: true };
    const now = new Date();
    const details: Partial<PipedHost> = {
      name: r.name,
      apiUrl: r.api_url,
      lastTs: r.ts,
      network: r.network,
      metered: r.metered,
      updatedAt: now,
      // Left out: kept as they are.
      ...(r.priority !== undefined ? { priority: r.priority } : {}),
      ...(r.version !== undefined ? { version: r.version } : {}),
    };
    const previousRole: PipedHostRole = r.mode === 'standby' ? 'standby' : 'released';
    const changes: Changes = new Map();
    let epoch = epochHighWater;

    if (!existing) {
      if (r.action !== 'register') return reply(false, 'unknown');
      // A phone the backend doesn't know saying it's active: the registry was lost (or the admin
      // deleted it). It is taken back as active if nobody else is, else it was superseded.
      let role: PipedHostRole = r.role;
      let you: PipedHostYou = r.role;
      if (r.role === 'active') {
        if (activePipedHost()) {
          role = previousRole;
          you = 'superseded';
        } else {
          epoch = epochHighWater + 1;
        }
      }
      const inserted: PipedHost = {
        deviceUuid: r.uuid,
        name: r.name,
        apiUrl: r.api_url,
        role,
        priority: r.priority ?? 100,
        epoch: role === 'active' ? epoch : 0,
        lastTs: r.ts,
        version: r.version ?? null,
        network: r.network,
        metered: r.metered,
        status: 'unknown',
        failures: 0,
        retryAt: null,
        updatedAt: now,
      };
      await commit(changes, inserted, epoch);
      logger.info({ host: r.name, role, you }, 'Piped host registered');
      return reply(true, you);
    }

    changes.set(r.uuid, details);
    let you: PipedHostYou;
    if (r.action === 'claim') {
      // The phone passed its own checks before claiming: healthy until found otherwise.
      epoch = takeActive(changes, r.uuid, previousRole, now);
      changes.set(r.uuid, { ...changes.get(r.uuid), status: 'ok', failures: 0, retryAt: null });
      you = 'active';
    } else if (r.action === 'release' || r.role !== 'active') {
      changes.set(r.uuid, { ...details, role: r.role });
      you = r.role;
    } else if (existing.role === 'active') {
      you = 'active';
    } else {
      // It thinks it's active, but another phone claimed after it (or it was released): it
      // learns that here. Its role stays what it is.
      you = 'superseded';
    }
    await commit(changes, null, epoch);
    if (r.action !== 'register' || existing.role !== (changes.get(r.uuid)?.role ?? existing.role)) {
      logger.info({ host: r.name, action: r.action, you, epoch }, 'Piped host changed role');
    }
    return reply(true, you);
  });

// ---- Admin

export interface PipedHostAdminPatch {
  priority?: number;
  role?: PipedHostRole;
}

/**
 * The admin page's changes. Making a host active works like a claim in standby mode: a new
 * epoch, and the previous active host becomes standby. The phone hears of it in the reply to the
 * next request it sends.
 */
export const updatePipedHost = (uuid: string, patch: PipedHostAdminPatch): Promise<PipedHost | null> =>
  serial(async () => {
    const h = getPipedHost(uuid);
    if (!h) return null;
    const now = new Date();
    const changes: Changes = new Map([[uuid, { updatedAt: now }]]);
    let epoch = epochHighWater;
    if (patch.priority !== undefined) changes.set(uuid, { ...changes.get(uuid), priority: patch.priority });
    if (patch.role === 'active' && h.role !== 'active') {
      epoch = takeActive(changes, uuid, 'standby', now);
    } else if (patch.role && patch.role !== 'active') {
      changes.set(uuid, { ...changes.get(uuid), role: patch.role });
    }
    await commit(changes, null, epoch);
    logger.info({ host: h.name, ...patch }, 'Piped host changed by the admin');
    return getPipedHost(uuid)!;
  });

/** Forgets a host. A phone that is still running comes back with its next request. */
export const deletePipedHost = (uuid: string): Promise<boolean> =>
  serial(async () => {
    const h = getPipedHost(uuid);
    if (!h) return false;
    await db.transaction(async (tx) => {
      await tx.delete(pipedHosts).where(eq(pipedHosts.deviceUuid, uuid));
      if (h.epoch === epochHighWater && epochHighWater > 0) {
        const value = String(epochHighWater);
        await tx
          .insert(appSettings)
          .values({ key: EPOCH_KEY, value })
          .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
      }
    });
    hosts = hosts.filter((x) => x.deviceUuid !== uuid);
    checks.delete(uuid);
    return true;
  });

/** What the admin page sees. */
export const pipedHostView = (h: PipedHost) => {
  const check = checks.get(h.deviceUuid);
  return {
    uuid: h.deviceUuid,
    name: h.name,
    apiUrl: h.apiUrl,
    role: h.role as PipedHostRole,
    priority: h.priority,
    epoch: h.epoch,
    version: h.version,
    network: h.network as PipedHostNetwork,
    metered: h.metered,
    status: h.status as PipedHostStatus,
    failures: h.failures,
    retryAt: h.retryAt?.getTime() ?? null,
    lastRequestAt: h.lastTs || null,
    updatedAt: h.updatedAt.getTime(),
    lastCheckedAt: check?.lastCheckedAt?.getTime() ?? null,
    lastError: check?.lastError ?? null,
    latencyMs: check?.latencyMs ?? null,
  };
};

export type PipedHostView = ReturnType<typeof pipedHostView>;
