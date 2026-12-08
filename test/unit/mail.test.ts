import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from 'undici';
import { config } from '../../src/config.js';
import {
  mailConfigured,
  parseAcceptLanguage,
  resetPasswordMessage,
  sendMail,
  verifyEmailMessage,
} from '../../src/services/mail.js';
import { MailError } from '../../src/errors.js';

const mail = { to: 'a@example.com', subject: 'Hi', text: 'Text body', html: '<p>HTML body</p>' };

describe('mail.ts', () => {
  it('BE-MAIL-001: verifyEmailMessage includes the code and the link in text and html', () => {
    const link = 'http://localhost:5183/verify?token=abc123';
    const msg = verifyEmailMessage(link, '042917');
    expect(msg.subject).toBe('Verify your Sonare email address');
    expect(msg.text).include(link);
    expect(msg.html).include(link);
    expect(msg.text).include('042 917');
    expect(msg.html).include('042 917');
    expect(msg.html).include('lang="en"');
  });

  it('BE-MAIL-002: resetPasswordMessage includes the code and the link in text and html', () => {
    const link = 'http://localhost:5183/reset-password?token=xyz789';
    const msg = resetPasswordMessage(link, '123456');
    expect(msg.subject).toBe('Reset your Sonare password');
    expect(msg.text).include(link);
    expect(msg.html).include(link);
    expect(msg.text).include('123 456');
    expect(msg.html).include('123 456');
    expect(msg.html).include('lang="en"');
  });

  it('BE-MAIL-006: verifyEmailMessage in Hindi includes the code, the link, and lang="hi"', () => {
    const link = 'http://localhost:5183/verify?token=abc123';
    const msg = verifyEmailMessage(link, '042917', 'hi');
    expect(msg.subject).toBe('अपना Sonare ईमेल पता सत्यापित करें');
    expect(msg.text).include(link);
    expect(msg.html).include(link);
    expect(msg.text).include('042 917');
    expect(msg.html).include('042 917');
    expect(msg.html).include('lang="hi"');
    expect(msg.html).include('ईमेल सत्यापित करें');
  });

  it('BE-MAIL-007: resetPasswordMessage in Hindi includes the code, the link, and lang="hi"', () => {
    const link = 'http://localhost:5183/reset-password?token=xyz789';
    const msg = resetPasswordMessage(link, '123456', 'hi');
    expect(msg.subject).toBe('अपना Sonare पासवर्ड रीसेट करें');
    expect(msg.text).include(link);
    expect(msg.html).include(link);
    expect(msg.text).include('123 456');
    expect(msg.html).include('123 456');
    expect(msg.html).include('lang="hi"');
    expect(msg.html).include('पासवर्ड रीसेट करें');
  });

  it('BE-MAIL-008: parseAcceptLanguage picks the highest-q supported language, ignoring the rest', () => {
    expect(parseAcceptLanguage('en;q=0.4, hi-IN;q=0.8, fr')).toBe('hi');
    expect(parseAcceptLanguage('hi;q=0.5,en-GB;q=0.5')).toBe('hi');
    expect(parseAcceptLanguage('fr-FR, de;q=0.9')).toBeNull();
    expect(parseAcceptLanguage(undefined)).toBeNull();
  });

  describe('through Resend', () => {
    let agent: MockAgent;
    let original: Dispatcher;
    const savedKey = config.RESEND_API_KEY;

    beforeEach(() => {
      original = getGlobalDispatcher();
      agent = new MockAgent();
      agent.disableNetConnect();
      setGlobalDispatcher(agent);
      config.RESEND_API_KEY = 're_test_key';
    });

    afterEach(async () => {
      config.RESEND_API_KEY = savedKey;
      await agent.close();
      setGlobalDispatcher(original);
    });

    it('BE-MAIL-003: posts the message to the Resend API with the key as a bearer token', async () => {
      let sent: { headers: Record<string, string>; body: unknown } | undefined;
      agent
        .get('https://api.resend.com')
        .intercept({ path: '/emails', method: 'POST' })
        .reply(200, (opts) => {
          sent = { headers: opts.headers as Record<string, string>, body: JSON.parse(String(opts.body)) };
          return { id: 'email_1' };
        });

      await sendMail(mail);

      expect(sent?.headers.Authorization ?? sent?.headers.authorization).toBe('Bearer re_test_key');
      expect(sent?.body).toEqual({
        from: config.MAIL_FROM,
        to: ['a@example.com'],
        subject: 'Hi',
        html: '<p>HTML body</p>',
        text: 'Text body',
      });
      expect(mailConfigured()).toBe(true);
    });

    it("BE-MAIL-004: a refusal throws MAIL_FAILED with Resend's status and message as the cause, never the key", async () => {
      agent
        .get('https://api.resend.com')
        .intercept({ path: '/emails', method: 'POST' })
        .reply(403, { statusCode: 403, name: 'validation_error', message: 'The sonare.vip domain is not verified' });

      const err = (await sendMail(mail).catch((e: unknown) => e)) as MailError;
      expect(err).toBeInstanceOf(MailError);
      expect(err.code).toBe('MAIL_FAILED');
      expect(err.status).toBe(502);
      const cause = err.cause as Error;
      expect(cause.message).toBe('Resend answered 403: The sonare.vip domain is not verified');
      expect(`${err.message} ${cause.message}`).not.toContain('re_test_key');
    });
  });

  it('BE-MAIL-005: without a Resend key nothing is sent and it throws MAIL_UNAVAILABLE', async () => {
    expect(config.RESEND_API_KEY).toBeFalsy();
    expect(mailConfigured()).toBe(false);
    const err = (await sendMail(mail).catch((e: unknown) => e)) as MailError;
    expect(err).toBeInstanceOf(MailError);
    expect(err.code).toBe('MAIL_UNAVAILABLE');
    expect(err.status).toBe(503);
  });
});
