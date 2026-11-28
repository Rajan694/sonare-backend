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
