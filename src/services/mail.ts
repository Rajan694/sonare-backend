import { request } from 'undici';
import { config } from '../config.js';
import { MailError } from '../errors.js';
import { db } from '../db/index.js';
import { userSettings } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { DEFAULT_LANGUAGE, isLanguageCode, matchLanguage, type LanguageCode } from '../shared/i18n/languages.js';
import { EMAIL_TEXTS } from '../i18n/emails.js';

// Account email goes out through Resend's HTTP API, in development too, so a mail the app
// calls sent really reaches the inbox. Without RESEND_API_KEY nothing can be sent, and the
// routes that send on request answer MAIL_UNAVAILABLE instead of pretending.

export const RESEND_API_URL = 'https://api.resend.com/emails';

export interface MailMessage {
  subject: string;
  text: string;
  html: string;
}

type Mail = MailMessage & { to: string };

/** Mail can only go out once RESEND_API_KEY is set. */
export const mailConfigured = (): boolean => Boolean(config.RESEND_API_KEY);

const sendWithResend = async (apiKey: string, mail: Mail): Promise<void> => {
  const { statusCode, body } = await request(RESEND_API_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: config.MAIL_FROM,
      to: [mail.to],
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    }),
    headersTimeout: 10_000,
    bodyTimeout: 10_000,
  });
  const text = await body.text();
  if (statusCode >= 200 && statusCode < 300) return;
  let detail = text.slice(0, 200);
  try {
    detail = (JSON.parse(text) as { message?: string }).message ?? detail;
  } catch {
    // Not JSON: keep the start of the body.
  }
  throw new Error(`Resend answered ${statusCode}: ${detail}`);
};

/** Throws MailError: MAIL_UNAVAILABLE without a key, MAIL_FAILED (Resend's answer as the cause) otherwise. */
export const sendMail = async (mail: Mail): Promise<void> => {
  if (!config.RESEND_API_KEY) throw new MailError('MAIL_UNAVAILABLE');
  try {
    await sendWithResend(config.RESEND_API_KEY, mail);
  } catch (err) {
    throw new MailError('MAIL_FAILED', { cause: err });
  }
};

/** The supported language the Accept-Language header ranks highest (by q, then order), or null. */
export const parseAcceptLanguage = (header: string | undefined | null): LanguageCode | null => {
  if (!header) return null;
  const parts = header.split(',');
  const candidates: { code: LanguageCode; q: number; order: number }[] = [];

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i].trim();
    if (!part) continue;
    const [tag, ...params] = part.split(';');
    const code = matchLanguage(tag);
    if (!code) continue;

    let q = 1.0;
    for (const param of params) {
      const [k, v] = param.trim().split('=');
      if (k?.toLowerCase() === 'q' && v) {
        const parsedQ = parseFloat(v);
        if (!isNaN(parsedQ)) {
          q = parsedQ;
        }
      }
    }
    candidates.push({ code, q, order: i });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.q - a.q || a.order - b.order);
  return candidates[0].code;
};

/** The language of a mail to this user: their app language, else the request's Accept-Language, else English. */
export const mailLanguage = async (userId: string, acceptLanguage?: string): Promise<LanguageCode> => {
  const [row] = await db
    .select({ language: userSettings.language })
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1);
  if (isLanguageCode(row?.language)) return row.language;
  return parseAcceptLanguage(acceptLanguage) ?? DEFAULT_LANGUAGE;
};

/** The link opens the web app; the code is for typing into whichever app is open (it lasts 30 minutes). */
export const verifyEmailMessage = (link: string, code: string, language: LanguageCode = 'en'): MailMessage => {
  const strings = EMAIL_TEXTS[language].verify;
  const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
  return {
    subject: strings.subject,
    text: strings.text(link, spaced),
    html: `<div lang="${language}" style="font-family:sans-serif;max-width:480px;margin:0 auto">
  <h2 style="color:#111">${strings.heading}</h2>
  <p>${strings.introHtml}</p>
  <p style="margin:24px 0;font-size:32px;font-weight:700;letter-spacing:6px;color:#111;font-family:monospace">${spaced}</p>
  <p>${strings.orClickHtml}</p>
  <p style="margin:24px 0">
    <a href="${link}" style="background:#6366f1;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;display:inline-block">${strings.button}</a>
  </p>
  <p style="color:#666;font-size:13px">${strings.copyLinkPrefix}<a href="${link}" style="color:#6366f1">${link}</a></p>
  <p style="color:#999;font-size:12px">${strings.footerHtml}</p>
</div>`,
  };
};

export const resetPasswordMessage = (link: string, code: string, language: LanguageCode = 'en'): MailMessage => {
  const strings = EMAIL_TEXTS[language].reset;
  const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
  return {
    subject: strings.subject,
    text: strings.text(link, spaced),
    html: `<div lang="${language}" style="font-family:sans-serif;max-width:480px;margin:0 auto">
  <h2 style="color:#111">${strings.heading}</h2>
  <p>${strings.introHtml}</p>
  <p style="margin:24px 0;font-size:32px;font-weight:700;letter-spacing:6px;color:#111;font-family:monospace">${spaced}</p>
  <p>${strings.orClickHtml}</p>
  <p style="margin:24px 0">
    <a href="${link}" style="background:#6366f1;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;display:inline-block">${strings.button}</a>
  </p>
  <p style="color:#666;font-size:13px">${strings.copyLinkPrefix}<a href="${link}" style="color:#6366f1">${link}</a></p>
  <p style="color:#999;font-size:12px">${strings.footerHtml}</p>
</div>`,
  };
};
