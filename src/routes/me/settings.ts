import { Router } from 'express';
import { db } from '../../db/index.js';
import { userSettings } from '../../db/schema.js';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { languageCode, parseBody, themeId } from '../../validation.js';
import type { LanguageCode } from '../../shared/i18n/languages.js';
import { DEFAULT_THEME } from '../../shared/theme/ids.js';

export const settingsRouter = Router();

const QUALITIES = ['low', 'normal', 'high'] as const;
const DOWNLOAD_FORMATS = ['opus', 'm4a'] as const;

const DEFAULT_SETTINGS = {
  eqPreset: 'Sonare',
  gapless: true,
  normalization: true,
  downloadQuality: 'high',
  stayOffline: false,
  streamQuality: 'high',
  downloadFormat: 'opus',
  language: null as LanguageCode | null,
  theme: DEFAULT_THEME,
};

// Apps send only what changed; a field that's missing keeps the stored value.
const settingsSchema = z.object({
  eqPreset: z.string().trim().min(1).max(50).optional(),
  gapless: z.boolean().optional(),
  normalization: z.boolean().optional(),
  stayOffline: z.boolean().optional(),
  // Older apps still send `lossless`, which is stored as `high`.
  downloadQuality: z
    .enum([...QUALITIES, 'lossless'])
    .transform((q) => (q === 'lossless' ? 'high' : q))
    .optional(),
  streamQuality: z.enum(QUALITIES).optional(),
  downloadFormat: z.enum(DOWNLOAD_FORMATS).optional(),
  language: languageCode.nullable().optional(),
  theme: themeId.optional(),
});

settingsRouter.get('/settings', async (req, res) => {
  const [settings] = await db.select().from(userSettings).where(eq(userSettings.userId, req.user!.id)).limit(1);
  res.json(
    settings
      ? {
          eqPreset: settings.eqPreset,
          gapless: settings.gapless,
          normalization: settings.normalization,
          downloadQuality: settings.downloadQuality,
          stayOffline: settings.stayOffline,
          streamQuality: settings.streamQuality ?? DEFAULT_SETTINGS.streamQuality,
          downloadFormat: settings.downloadFormat ?? DEFAULT_SETTINGS.downloadFormat,
          language: settings.language ?? null,
          theme: settings.theme ?? DEFAULT_THEME,
        }
      : DEFAULT_SETTINGS,
  );
});

settingsRouter.put('/settings', async (req, res) => {
  const changes = parseBody(settingsSchema, req);
  const set = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
  const insert = db.insert(userSettings).values({ userId: req.user!.id, ...set });
  // Nothing to change: still create the row with defaults, but don't touch an existing one.
  await (Object.keys(set).length > 0
    ? insert.onConflictDoUpdate({ target: [userSettings.userId], set })
    : insert.onConflictDoNothing({ target: [userSettings.userId] }));

  res.json({ ok: true });
});
