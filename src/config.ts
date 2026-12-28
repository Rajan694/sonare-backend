import { z } from 'zod';
import dotenv from 'dotenv';
dotenv.config({ quiet: true });

const DEV_JWT_SECRET = '__sonare_dev_secret__';

/** `KEY=` in a .env file means not set. */
const optionalSecret = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().optional(),
);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3010),
  // The fallback Piped after the registered phones. 'off' means phones only: when none is
  // healthy, the ones marked down are tried, and with no phone at all Piped is unavailable.
  PIPED_API_URL: z.union([z.literal('off'), z.string().url()]).default('http://localhost:8090'),
  // Shared secret for a Piped reached over the internet (Tailscale Funnel): sent as
  // X-Sonare-Key to the Piped host, whose gate in sonare-piped-backend rejects requests without it.
  PIPED_KEY: z.string().optional(),
  // Piped on this machine, published through Funnel: its stream urls name the public proxy
  // (PROXY_PART), which this machine may not resolve. The relay fetches them here instead.
  PIPED_LOCAL_PROXY_URL: z.string().url().optional(),
  // Phones hosting Piped (services/pipedHosts) each publish https://sonare-host-<name>.<tailnet>;
  // a register/claim naming any other URL is refused, so a leaked PIPED_KEY can't point the
  // backend at someone else's server.
  PIPED_HOSTS_TAILNET: z
    .string()
    .regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'PIPED_HOSTS_TAILNET must be a DNS name like tailb61775.ts.net')
    .default('tailb61775.ts.net'),
  LRCLIB_BASE: z.string().url().default('https://lrclib.net'),
  LRCLIB_USER_AGENT: z.string().default('Sonare/1.0'),
  JWT_SECRET: z.string().default(DEV_JWT_SECRET),
  DATABASE_URL: z.string(),
  REDIS_URL: z.string().url().default('redis://127.0.0.1:6379/1'),
  CORS_ORIGINS: z.string().default(''),
  // Set when running behind a reverse proxy so req.ip is the client, not the proxy:
  // a hop count ("1"), "true", or Express's named values ("loopback").
  TRUST_PROXY: z.string().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  // Resend's HTTP API sends account email; without a key the server sends none.
  // (HTTP rather than SMTP: Render's free plan blocks outbound SMTP ports.)
  RESEND_API_KEY: z.string().optional(),
  MAIL_FROM: z.string().default('Sonare <no-reply@sonare.vip>'),
  APP_URL: z.string().url().default('http://localhost:5183'),
  // App builds are GitHub release assets; /releases serves the latest release of this repo.
  // GITHUB_TOKEN is optional: unauthenticated calls get 60 an hour per IP, shared on hosts like Render.
  RELEASES_REPO: z
    .string()
    .regex(/^[\w.-]+\/[\w.-]+$/)
    .default('Rajan694/sonare'),
  GITHUB_TOKEN: z.string().optional(),
  // AI providers (services/ai). Each one with a key is added to the admin's AI page on the first
  // start; from then on the admin page is where they're managed. Any OpenAI-compatible
  // chat-completions endpoint works.
  OPENROUTER_API_KEY: optionalSecret,
  OPENROUTER_BASE_URL: z.string().url().default('https://openrouter.ai/api/v1/chat/completions'),
  OPENROUTER_MODEL: z.string().default('openrouter/free'),
  GEMINI_API_KEY: optionalSecret,
  GEMINI_BASE_URL: z.string().url().default('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'),
  GEMINI_MODEL: z.string().default('gemini-3.1-flash-lite'),
  // Keep-alive (services/keepAlive): the public address the backend pings itself on once it has
  // been idle KEEP_ALIVE_IDLE_MINUTES, so Render's free plan (asleep after 15) doesn't stop it.
  // Unset means Render's RENDER_EXTERNAL_URL, which only Render sets; 'off' turns it off.
  KEEP_ALIVE_URL: z.union([z.literal('off'), z.string().url()]).optional(),
  KEEP_ALIVE_IDLE_MINUTES: z.coerce.number().int().min(1).max(14).default(12),
  // Telegram messages when Piped goes down and comes back (services/pipedAlerts), from the bot the
  // CI notifications use. Both or nothing is sent.
  TELEGRAM_BOT_TOKEN: optionalSecret,
  TELEGRAM_CHAT_ID: optionalSecret,
  // Calendar timezone for bucketing activity rows (activity_daily.day).
  ANALYTICS_TIME_ZONE: z.string().default('Asia/Kolkata'),
});

export type Config = z.infer<typeof envSchema>;

/** Development defaults are unsafe in production; refuse to start with them. */
export const assertProductionConfig = (cfg: Config): void => {
  if (cfg.NODE_ENV !== 'production') return;
  if (cfg.JWT_SECRET === DEV_JWT_SECRET || cfg.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must be set to a non-default value of at least 32 characters in production');
  }
  if (!cfg.RESEND_API_KEY) {
    throw new Error('RESEND_API_KEY must be set in production');
  }
  if (!cfg.APP_URL.startsWith('https://')) {
    throw new Error('APP_URL must be an https URL in production');
  }
};

export const config = envSchema.parse(process.env);
assertProductionConfig(config);

/** Express's `trust proxy` setting from TRUST_PROXY, or undefined to leave it off. */
export const parseTrustProxy = (value: string | undefined): boolean | number | string | undefined => {
  if (!value) return undefined;
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
};

export const corsOrigins: string[] = config.CORS_ORIGINS.split(',')
  .map((s) => s.trim())
  .filter(Boolean);

export interface DbConnectionOptions {
  host: string;
  port?: number;
  database: string;
  user?: string;
  username?: string;
  password?: string;
  ssl?: boolean;
}

export const parseDatabaseUrl = (urlStr: string): DbConnectionOptions => {
  const parsed = new URL(urlStr);
  const socketHost = parsed.searchParams.get('host');
  const database = parsed.pathname.replace(/^\//, '');
  const user = parsed.username || undefined;
  const password = parsed.password || undefined;
  const port = parsed.port ? parseInt(parsed.port, 10) : undefined;

  if (socketHost && socketHost.startsWith('/')) {
    return {
      host: socketHost,
      port: port || 5432,
      database,
      user,
      username: user,
    };
  }

  return {
    host: parsed.hostname || 'localhost',
    port: port || 5432,
    database,
    user,
    username: user,
    password,
    ssl: parsed.searchParams.get('sslmode') === 'require' ? true : undefined,
  };
};

export const dbConfig = parseDatabaseUrl(config.DATABASE_URL);
