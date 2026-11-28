import { Router, type Response } from 'express';
import { z } from 'zod';
import { parseBody } from '../validation.js';
import {
  checkPipedHost,
  deletePipedHost,
  getPipedHost,
  listPipedHosts,
  pipedHostsEpoch,
  pipedHostView,
  updatePipedHost,
} from '../services/pipedHosts.js';
import { currentPipedHost } from '../services/settings.js';
import {
  callPipedHost,
  isPipedHostAction,
  pipedHostActionTimeoutMs,
  pipedHostAnswerError,
  pipedHostControlTimeouts,
} from '../services/pipedHostControl.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

// The admin page's Piped hosts: mounted at /admin/piped-hosts behind requireAdmin (admin.routes.ts).
export const adminPipedHostsRouter = Router();

const notFound = (res: Response) =>
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No Piped host with that id' } });

const patchSchema = z
  .object({
    priority: z
      .number({ invalid_type_error: 'priority must be a number' })
      .int('priority must be a whole number')
      .min(0, 'priority must be at least 0')
      .max(1000, 'priority must be at most 1000')
      .optional(),
    role: z.enum(['active', 'standby', 'released'], { message: 'role must be active, standby or released' }).optional(),
  })
  .refine((b) => b.priority !== undefined || b.role !== undefined, { message: 'Nothing to update' });

adminPipedHostsRouter.get('/', (_req, res) => {
  res.json({ hosts: listPipedHosts().map(pipedHostView), current: currentPipedHost(), epoch: pipedHostsEpoch() });
});

adminPipedHostsRouter.patch('/:uuid', async (req, res) => {
  if (!getPipedHost(req.params.uuid)) return notFound(res);
  const body = parseBody(patchSchema, req);
  const updated = await updatePipedHost(req.params.uuid, body);
  res.json(pipedHostView(updated!));
});

adminPipedHostsRouter.delete('/:uuid', async (req, res) => {
  if (!(await deletePipedHost(req.params.uuid))) return notFound(res);
  res.json({ ok: true });
});

adminPipedHostsRouter.post('/:uuid/check', async (req, res) => {
  const result = await checkPipedHost(req.params.uuid);
  if (!result) return notFound(res);
  res.json({ ...result, host: pipedHostView(getPipedHost(req.params.uuid)!) });
});

// ---- Remote control of the phone itself (services/pipedHostControl.ts) ----

const actionLimiter = createRateLimiter({ name: 'piped-host-actions', max: 20, windowMs: 60_000 });

const upstream = (res: Response, code: 'UPSTREAM_UNAVAILABLE' | 'UPSTREAM_ERROR', message: string) =>
  res.status(502).json({ error: { code, message } });

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The phone's live status (GET /_sonare/status), or 502 when it can't be reached or read. */
adminPipedHostsRouter.get('/:uuid/live', async (req, res) => {
  const host = getPipedHost(req.params.uuid);
  if (!host) return notFound(res);
  const r = await callPipedHost(host, 'GET', '/_sonare/status', pipedHostControlTimeouts.live);
  if (!r.reached) return upstream(res, 'UPSTREAM_UNAVAILABLE', r.error);
  if (r.statusCode !== 200) return upstream(res, 'UPSTREAM_ERROR', pipedHostAnswerError(r.statusCode));
  if (!isObject(r.json)) return upstream(res, 'UPSTREAM_ERROR', 'The phone’s status is not JSON');
  res.json({ live: r.json, fetchedAt: Date.now(), ms: r.ms });
});

/**
 * Tells the phone to connect, disconnect, run its checks or update its parts, and passes its
 * status code and JSON back. Its 401 (and any answer that isn't JSON) becomes a 502, so the admin
 * page never mistakes the phone's refusal for its own session ending.
 */
adminPipedHostsRouter.post('/:uuid/actions/:action', async (req, res) => {
  const { action } = req.params;
  if (!isPipedHostAction(action)) {
    return res
      .status(400)
      .json({ error: { code: 'BAD_REQUEST', message: 'action must be connect, disconnect, check or update' } });
  }
  const host = getPipedHost(req.params.uuid);
  if (!host) return notFound(res);
  const limit = await actionLimiter.hit(req.admin?.id ?? req.ip ?? 'unknown');
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    return res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many actions, try again shortly' } });
  }
  const r = await callPipedHost(host, 'POST', `/_sonare/${action}`, pipedHostActionTimeoutMs(action));
  if (!r.reached) return upstream(res, 'UPSTREAM_UNAVAILABLE', r.error);
  if (r.statusCode === 401 || (r.json === undefined && r.statusCode >= 400)) {
    return upstream(res, 'UPSTREAM_ERROR', pipedHostAnswerError(r.statusCode));
  }
  res.status(r.statusCode).json(r.json ?? {});
});
