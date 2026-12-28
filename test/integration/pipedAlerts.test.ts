import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from 'undici';
import { config } from '../../src/config.js';
import { db } from '../../src/db/index.js';
import { appSettings } from '../../src/db/schema.js';
import { checkPipedHost } from '../../src/services/pipedHosts.js';
import { _forgetPipedAlertForTesting, alertOnPipedChange } from '../../src/services/pipedAlerts.js';
import { TELEGRAM_API_URL } from '../../src/services/telegram.js';
import { isLocalTestHost } from '../factories.js';
import { PHONE_A, PHONE_B, refused, resetPipedHosts, seedPhone, seedPipedHosts } from '../pipedHostFakes.js';

describe('Piped alerts on Telegram', () => {
  const saved = {
    PIPED_API_URL: config.PIPED_API_URL,
    TELEGRAM_BOT_TOKEN: config.TELEGRAM_BOT_TOKEN,
    TELEGRAM_CHAT_ID: config.TELEGRAM_CHAT_ID,
  };
  let agent: MockAgent;
  let original: Dispatcher;
  let sent: { chat_id: string; text: string }[];

  const reset = async () => {
    await resetPipedHosts();
    await db.delete(appSettings).where(eq(appSettings.key, 'piped_down_alert'));
    _forgetPipedAlertForTesting();
  };

  /** Telegram answers the next message with `status`; only an accepted one counts as sent. */
  const telegram = (status = 200) =>
    agent
      .get(TELEGRAM_API_URL)
      .intercept({ path: '/bottest-token/sendMessage', method: 'POST' })
      .reply(status, (opts) => {
        if (status === 200) sent.push(JSON.parse(String(opts.body)));
        return { ok: status === 200 };
      });

  /** One round of the loop: the phone's check fails or passes, then the alert step runs. */
  const round = async (up: boolean, phone = PHONE_A) => {
    const check = agent.get(phone.api_url).intercept({ path: '/healthcheck', method: 'GET' });
    if (up) check.reply(200, 'OK');
    else check.replyWithError(refused());
    await checkPipedHost(phone.uuid);
    await alertOnPipedChange();
  };

  beforeEach(async () => {
    Object.assign(config, { PIPED_API_URL: 'off', TELEGRAM_BOT_TOKEN: 'test-token', TELEGRAM_CHAT_ID: '42' });
    await reset();
    sent = [];
    original = getGlobalDispatcher();
    agent = new MockAgent();
    agent.disableNetConnect();
    agent.enableNetConnect(isLocalTestHost);
    setGlobalDispatcher(agent);
  });
  afterEach(async () => {
    Object.assign(config, saved);
    await agent.close();
    setGlobalDispatcher(original);
  });
  afterAll(reset);

  it('BE-PHOST-034: three failed checks send one message, the return another, and a blip none', async () => {
    await seedPipedHosts([seedPhone(PHONE_A, { role: 'active' })]);
    telegram();
    await round(false);
    await round(true);
    await round(false);
    await round(false);
    expect(sent).toEqual([]);

    await round(false);
    expect(sent).toHaveLength(1);
    expect(sent[0].chat_id).toBe('42');
    expect(sent[0].text).toContain('Piped is down');
    expect(sent[0].text).toContain(`${PHONE_A.name}: ECONNREFUSED`);

    // No interceptor for a second message: sending one would be logged as a failure, not counted.
    await round(false);
    telegram();
    await round(true);
    await round(true);
    expect(sent).toHaveLength(2);
    expect(sent[1].text).toContain(`Piped is back on ${PHONE_A.name}`);
    agent.assertNoPendingInterceptors();
  });

  it('BE-PHOST-035: silent while something else serves or Telegram is not set up; no phone at all alerts', async () => {
    telegram();
    await seedPipedHosts([seedPhone(PHONE_A, { role: 'active' }), seedPhone(PHONE_B, { role: 'standby' })]);
    for (let i = 0; i < 4; i++) await round(false);
    expect(sent).toEqual([]);

    // The standby goes too, but env has a Piped, then Telegram is off.
    config.PIPED_API_URL = 'http://localhost:8090';
    for (let i = 0; i < 3; i++) await round(false, PHONE_B);
    config.PIPED_API_URL = 'off';
    config.TELEGRAM_CHAT_ID = undefined;
    await alertOnPipedChange();
    expect(sent).toEqual([]);

    config.TELEGRAM_CHAT_ID = '42';
    await reset();
    await alertOnPipedChange();
    await alertOnPipedChange();
    expect(sent).toEqual([]);
    await alertOnPipedChange();
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain('No phone is connected');
  });

  it('BE-PHOST-036: a refused message is retried; a restart neither repeats the alert nor misses the return', async () => {
    await seedPipedHosts([seedPhone(PHONE_A, { role: 'active', status: 'down', failures: 3 })]);
    telegram(500);
    await alertOnPipedChange();
    expect(sent).toEqual([]);
    telegram();
    await alertOnPipedChange();
    expect(sent).toHaveLength(1);

    _forgetPipedAlertForTesting();
    telegram();
    await round(false);
    expect(sent).toHaveLength(1);
    await round(true);
    expect(sent).toHaveLength(2);
    expect(sent[1].text).toContain('Piped is back');
  });
});
