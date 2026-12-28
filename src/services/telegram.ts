import { request } from 'undici';
import { config } from '../config.js';

// Messages to the owner's Telegram chat, through the same bot as the CI notifications. Off unless
// both TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set.

export const TELEGRAM_API_URL = 'https://api.telegram.org';

export const telegramConfigured = (): boolean => Boolean(config.TELEGRAM_BOT_TOKEN && config.TELEGRAM_CHAT_ID);

/** Sends plain text; throws when Telegram doesn't take it. The url holds the token: never log it. */
export const sendTelegram = async (text: string): Promise<void> => {
  const { statusCode, body } = await request(`${TELEGRAM_API_URL}/bot${config.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: config.TELEGRAM_CHAT_ID, text, link_preview_options: { is_disabled: true } }),
    signal: AbortSignal.timeout(10_000),
  });
  const answer = await body.text();
  if (statusCode >= 200 && statusCode < 300) return;
  throw new Error(`Telegram answered ${statusCode}: ${answer.slice(0, 200)}`);
};
