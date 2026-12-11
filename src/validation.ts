import type { Request } from 'express';
import { z } from 'zod';
import { BadRequestError } from './errors.js';
import { isLanguageCode, type LanguageCode } from './shared/i18n/languages.js';
import { isThemeId, type ThemeId } from './shared/theme/ids.js';

// Request validation. Both helpers throw BadRequestError with the first issue's message,
// which the error handler turns into 400 BAD_REQUEST, or into the message's own code (see coded).

const codeOfMessage = new Map<string, string>();

/**
 * A validation message people see in the apps, with a code of its own (e.g. PASSWORD_TOO_SHORT)
 * so the apps can show it in the app language. The English message stays for logs and older builds.
 * The code goes with the text, so any schema using the same message gets the same code.
 */
export const coded = (code: string, message: string): string => {
  codeOfMessage.set(message, code);
  return message;
};

const parse = <T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown): T => {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? 'Invalid request';
    throw new BadRequestError(message, codeOfMessage.get(message));
  }
  return parsed.data;
};

export const parseBody = <T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, req: Request): T => {
  return parse(schema, req.body ?? {});
};

export const parseQuery = <T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, req: Request): T => {
  return parse(schema, req.query);
};

/** A whole number from the query string (`?limit=20`); values outside [min, max] are rejected. */
export const queryInt = (min: number, max: number) => {
  return z.coerce
    .number({ invalid_type_error: 'Expected a number' })
    .int('Expected a whole number')
    .min(min, `Must be at least ${min}`)
    .max(max, `Must be at most ${max}`);
};

/** One of the app languages (shared/i18n/languages.ts), e.g. 'hi'. */
export const languageCode = z.custom<LanguageCode>(isLanguageCode, 'Unsupported language');

/** One of the app themes (shared/theme/ids.ts), e.g. 'vinyl'. */
export const themeId = z.custom<ThemeId>(isThemeId, 'Unsupported theme');
