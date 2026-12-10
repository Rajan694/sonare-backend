import { Router } from 'express';
import { z } from 'zod';
import { Piped } from '../../upstream/piped.js';
import { config } from '../../config.js';
import { parseBody } from '../../validation.js';
import {
  pipedApiUrl,
  setPipedApiUrl,
  getSavedPipedApiUrl,
  youtubeClients,
  setYoutubeClients,
  getSavedYoutubeClients,
  inAppYoutube,
  setInAppYoutube,
  getSavedInAppYoutube,
  ALLOWED_YOUTUBE_CLIENTS,
  DEFAULT_YOUTUBE_CLIENTS,
} from '../../services/settings.js';

// ---- Settings ----

const httpUrlSchema = z
  .string({ invalid_type_error: 'URL must be a string' })
  .trim()
  .max(2048, 'URL is too long (at most 2048 characters)')
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Must be a valid http or https URL')
  .transform((v) => v.replace(/\/+$/, ''));

const youtubeClientsSchema = z
  .array(z.string({ invalid_type_error: 'Client names must be strings' }))
  .nullable()
  .superRefine((val, ctx) => {
    if (val === null) return;
    if (val.length < 1 || val.length > 5) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Must provide between 1 and 5 YouTube clients',
      });
      return;
    }
    const seen = new Set<string>();
    for (const raw of val) {
      const item = raw.trim().toUpperCase();
      if (!ALLOWED_YOUTUBE_CLIENTS.includes(item as (typeof ALLOWED_YOUTUBE_CLIENTS)[number])) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Unknown YouTube client: "${raw}"`,
        });
        return;
      }
      if (seen.has(item)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate YouTube client: "${item}"`,
        });
        return;
      }
      seen.add(item);
    }
  })
  .transform((val) => {
    if (val === null) return null;
    return val.map((item) => item.trim().toUpperCase());
  });

const putSettingsSchema = z
  .object({
    pipedApiUrl: z
      .preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), httpUrlSchema.nullable())
      .optional(),
    youtubeClients: youtubeClientsSchema.optional(),
    inAppYoutube: z.boolean({ invalid_type_error: 'inAppYoutube must be a boolean' }).nullable().optional(),
  })
  .refine(
    (data) => data.pipedApiUrl !== undefined || data.youtubeClients !== undefined || data.inAppYoutube !== undefined,
    { message: 'Nothing to update' },
  );

const pipedTestSchema = z.object({
  url: httpUrlSchema,
});

const adminSettingsResponse = () => ({
  pipedApiUrl: {
    saved: getSavedPipedApiUrl(),
    effective: pipedApiUrl(),
    envDefault: config.PIPED_API_URL,
  },
  youtubeClients: {
    saved: getSavedYoutubeClients(),
    effective: youtubeClients(),
    default: [...DEFAULT_YOUTUBE_CLIENTS],
    allowed: [...ALLOWED_YOUTUBE_CLIENTS],
  },
  inAppYoutube: {
    saved: getSavedInAppYoutube(),
    effective: inAppYoutube(),
  },
});

export const settingsRouter = Router();

settingsRouter.get('/settings', async (_req, res) => {
  res.json(adminSettingsResponse());
});

settingsRouter.put('/settings', async (req, res) => {
  const body = parseBody(putSettingsSchema, req);
  if (body.pipedApiUrl !== undefined) {
    await setPipedApiUrl(body.pipedApiUrl);
  }
  if (body.youtubeClients !== undefined) {
    await setYoutubeClients(body.youtubeClients);
  }
  if (body.inAppYoutube !== undefined) {
    await setInAppYoutube(body.inAppYoutube);
  }
  res.json(adminSettingsResponse());
});

settingsRouter.post('/settings/piped-test', async (req, res) => {
  const body = parseBody(pipedTestSchema, req);
  const start = Date.now();
  try {
    const ok = await Piped.healthcheck({ baseUrl: body.url, timeoutMs: 5000, retry: false });
    res.json({ ok, ms: Date.now() - start });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    res.json({ ok: false, ms: Date.now() - start, error: message });
  }
});
