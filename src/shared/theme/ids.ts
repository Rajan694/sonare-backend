// GENERATED from sonare-frontend/shared/theme/ids.ts by scripts/sync-shared-catalog.mjs (root repo).
// Do not edit here: change the frontend file and run the script again.

/**
 * The app themes, as both apps and the account settings know them. The backend gets a copy
 * (scripts/sync-shared-catalog.mjs), so keep this file free of imports.
 *
 * Adding a theme: add its id here, its tokens in ./tokens.ts, its name in each app's locale
 * files (settings.appearance.themes.<id>), then run the sync script for the backend copy.
 */

export const THEME_IDS = ['dark', 'vinyl', 'mocha', 'synth', 'glass', 'adaptive'] as const;

export type ThemeId = (typeof THEME_IDS)[number];

/** Today's look. Guests, signed-out devices and unknown ids always get it. */
export const DEFAULT_THEME: ThemeId = 'dark';

export const isThemeId = (v: unknown): v is ThemeId =>
  typeof v === 'string' && (THEME_IDS as readonly string[]).includes(v);
