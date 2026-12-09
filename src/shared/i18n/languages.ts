// GENERATED from sonare-frontend/shared/i18n/languages.ts by scripts/sync-shared-catalog.mjs (root repo).
// Do not edit here: change the frontend file and run the script again.

/**
 * The languages Sonare's apps can show, as both apps and the account settings know them. The
 * backend gets a copy (scripts/sync-shared-catalog.mjs), so keep this file free of imports.
 */

export const SUPPORTED_LANGUAGES = [
  // Each name is written in its own language, so people can find theirs whatever is showing now.
  { code: 'en', name: 'English' },
  { code: 'hi', name: 'हिन्दी' },
  { code: 'es', name: 'Español' },
  { code: 'pt', name: 'Português' },
  { code: 'bn', name: 'বাংলা' },
  { code: 'pa', name: 'ਪੰਜਾਬੀ' },
] as const;

export type LanguageCode = (typeof SUPPORTED_LANGUAGES)[number]['code'];

/** What a device shows until someone picks a language in Settings. */
export const DEFAULT_LANGUAGE: LanguageCode = 'en';

export const LANGUAGE_CODES: readonly LanguageCode[] = SUPPORTED_LANGUAGES.map((l) => l.code);

export const isLanguageCode = (value: unknown): value is LanguageCode =>
  typeof value === 'string' && (LANGUAGE_CODES as readonly string[]).includes(value);

/** A BCP 47 tag such as 'hi-IN' or 'en_GB' → the supported language it names, else null. */
export const matchLanguage = (tag: string | null | undefined): LanguageCode | null => {
  if (!tag) return null;
  const base = tag.trim().toLowerCase().split(/[-_]/)[0];
  return isLanguageCode(base) ? base : null;
};
