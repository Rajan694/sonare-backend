import { z } from 'zod';

export const trackId = z.string().trim().min(1, 'Track ids must not be empty').max(200);
export const trackRef = z.union([
  z.object({ kind: z.literal('server'), id: z.string().min(1).max(200) }),
  z.object({ kind: z.literal('local'), fingerprint: z.string().min(1).max(200) }),
]);

/** The stored id: a YouTube video id for server tracks, the file fingerprint for local ones. */
export const refId = (ref: z.infer<typeof trackRef>): string => {
  return ref.kind === 'server' ? ref.id : ref.fingerprint;
};
