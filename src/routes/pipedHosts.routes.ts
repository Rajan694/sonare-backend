import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { parseBody } from '../validation.js';
import {
  applyPipedHostRequest,
  pipedHostUrlPattern,
  verifyPipedHostSignature,
  type PipedHostAction,
} from '../services/pipedHosts.js';

// The phones hosting Piped (sonare-hostd) report themselves here: POST /piped-hosts/register,
// /claim and /release. Public, so each request is signed with PIPED_KEY (X-Sonare-Signature,
// hex HMAC-SHA256 over `uuid|action|role|api_url|ts`), must be within 5 minutes of the server's
// clock and newer than the last one from that phone, and may only name one of our phones'
// Funnel URLs. The fields are signed rather than the raw bytes, since express.json() has parsed
// the body before this runs.
export const pipedHostsRouter = Router();

const limiter = createRateLimiter({ name: 'piped-hosts', max: 30, windowMs: 60_000 });

/** How far a request's ts may be from the server's clock. */
export const PIPED_HOST_MAX_SKEW_MS = 5 * 60_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const bodySchema = z.object({
  uuid: z.string({ required_error: 'uuid is missing' }).regex(UUID, 'uuid must be a lowercase UUID'),
  action: z.enum(['register', 'claim', 'release'], { message: 'action must be register, claim or release' }),
  role: z.enum(['active', 'standby', 'released'], { message: 'role must be active, standby or released' }),
  // Not trimmed: it is signed as sent.
  api_url: z
    .string({ required_error: 'api_url is missing' })
    .max(253)
    .refine((v) => pipedHostUrlPattern().test(v), {
      message: `api_url must be https://sonare-host-<name>.${config.PIPED_HOSTS_TAILNET}`,
    }),
  ts: z
    .number({ required_error: 'ts is missing', invalid_type_error: 'ts must be Unix milliseconds' })
    .int('ts must be Unix milliseconds')
    .positive('ts must be Unix milliseconds'),
  name: z.string({ required_error: 'name is missing' }).trim().min(1, 'name is missing').max(63, 'name is too long'),
  priority: z.number().int().min(0).max(1000).optional(),
  version: z.string().trim().max(40).optional(),
  network: z.enum(['wifi', 'mobile', 'unknown']).default('unknown'),
  metered: z.boolean().default(false),
  mode: z.enum(['handover', 'standby']).default('handover'),
});

/** The role each action must carry. */
const ROLE_FOR: Partial<Record<PipedHostAction, string>> = { claim: 'active', release: 'released' };

const refuse = (res: Response, status: number, code: string, message: string) => {
  res.status(status).json({ error: { code, message } });
};

const handle = (action: PipedHostAction) =>
  async function pipedHostRequest(req: Request, res: Response) {
    const limit = await limiter.hit(req.ip ?? 'unknown');
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      return refuse(res, 429, 'RATE_LIMITED', 'Too many requests');
    }
    const key = config.PIPED_KEY;
    if (!key) return refuse(res, 401, 'NO_PIPED_KEY', 'This backend has no PIPED_KEY, so it takes no Piped hosts');

    const body = parseBody(bodySchema, req);
    if (body.action !== action) return refuse(res, 400, 'BAD_REQUEST', `action must be ${action} on /${action}`);
    const role = ROLE_FOR[action];
    if (role && body.role !== role) return refuse(res, 400, 'BAD_REQUEST', `role must be ${role} on /${action}`);

    if (!verifyPipedHostSignature(body, req.get('x-sonare-signature'), key)) {
      return refuse(res, 401, 'BAD_SIGNATURE', 'X-Sonare-Signature does not match');
    }
    if (Math.abs(Date.now() - body.ts) > PIPED_HOST_MAX_SKEW_MS) {
      return refuse(res, 401, 'CLOCK_SKEW', 'ts is more than 5 minutes from the server clock (see the Date header)');
    }

    const outcome = await applyPipedHostRequest(body);
    if (outcome.replayed) {
      return refuse(res, 401, 'REPLAYED', 'ts is not newer than the last request accepted from this device');
    }
    res.json(outcome.reply);
  };

pipedHostsRouter.post('/register', handle('register'));
pipedHostsRouter.post('/claim', handle('claim'));
pipedHostsRouter.post('/release', handle('release'));
