import { eq } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { appSettings } from '../db/schema.js';
import { describeError } from '../errors.js';
import { logger } from '../logger.js';
import { listPipedHosts, pipedHostView } from './pipedHosts.js';
import { pipedTargets } from './settings.js';
import { sendTelegram, telegramConfigured } from './telegram.js';

// One Telegram message when Piped goes down and one when it is back. Down means no phone can
// serve: a phone that fails while a standby takes over sends nothing. Runs after each round of
// the health checks (pipedHosts.ts).

/**
 * Rounds of bad news before a message. A phone's checks run about 1 and 2 minutes after the first
 * failure, so this is 3-4 minutes: an idle Funnel tunnel often fails one check and passes the next.
 */
const FAILURES_BEFORE_ALERT = 3;

/** Set while an outage has been announced, to its time in Unix ms, so a restart neither repeats it nor misses its end. */
const ALERT_KEY = 'piped_down_alert';

/** When the announced outage was announced; null: none; undefined: not read from the database yet. */
let alertedAt: number | null | undefined;
let roundsWithoutPhone = 0;

/** `unsure`: failing, but not for long enough, or a phone not checked yet. */
const pipedState = (): 'up' | 'down' | 'unsure' => {
  const [target] = pipedTargets();
  roundsWithoutPhone = target.source === 'none' ? roundsWithoutPhone + 1 : 0;
  if (target.source === 'none') return roundsWithoutPhone >= FAILURES_BEFORE_ALERT ? 'down' : 'unsure';
  // The admin's pin or env PIPED_API_URL: the phones don't matter.
  if (!target.host) return 'up';
  if (target.host.status !== 'down') return target.host.status === 'ok' ? 'up' : 'unsure';
  // Healthy phones come first, so every phone in rotation is down.
  const phones = listPipedHosts().filter((h) => h.role !== 'released');
  return phones.every((h) => h.failures >= FAILURES_BEFORE_ALERT) ? 'down' : 'unsure';
};

const downMessage = (): string => {
  const phones = listPipedHosts().filter((h) => h.role !== 'released');
  const lines = phones.map((h) => `• ${h.name}: ${pipedHostView(h).lastError ?? 'not answering'}`);
  return [
    '🔴 Sonare: Piped is down',
    '',
    ...(lines.length > 0 ? lines : ['No phone is connected.']),
    '',
    'Open Sonare Host on the phone and check that it is running and online.',
    `${config.APP_URL}/admin`,
  ].join('\n');
};

const upMessage = (since: number): string => {
  const [target] = pipedTargets();
  const minutes = Math.max(1, Math.round((Date.now() - since) / 60_000));
  const ago = minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `🟢 Sonare: Piped is back${target.host ? ` on ${target.host.name}` : ''}, ${ago} after the alert.`;
};

const readAlert = async (): Promise<number | null> => {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, ALERT_KEY)).limit(1);
  return Number(row?.value) || null;
};

/** Memory first: if the write fails, this instance still doesn't send the message again. */
const saveAlert = async (at: number | null): Promise<void> => {
  alertedAt = at;
  if (at === null) {
    await db.delete(appSettings).where(eq(appSettings.key, ALERT_KEY));
    return;
  }
  const value = String(at);
  await db
    .insert(appSettings)
    .values({ key: ALERT_KEY, value })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
};

let running = false;

/** Sends a message if Piped went down or came back. One that fails to send is tried again next round. */
export const alertOnPipedChange = async (): Promise<void> => {
  if (running || !telegramConfigured()) return;
  running = true;
  try {
    if (alertedAt === undefined) alertedAt = await readAlert();
    const state = pipedState();
    if (state === 'down' && alertedAt === null) {
      await sendTelegram(downMessage());
      await saveAlert(Date.now());
    } else if (state === 'up' && alertedAt !== null) {
      await sendTelegram(upMessage(alertedAt));
      await saveAlert(null);
    }
  } catch (err) {
    logger.warn({ err: describeError(err) }, 'Piped alert failed');
  } finally {
    running = false;
  }
};

/** Tests only: what a restart does. */
export const _forgetPipedAlertForTesting = (): void => {
  alertedAt = undefined;
  roundsWithoutPhone = 0;
};
