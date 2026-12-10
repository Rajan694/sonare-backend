import type { Request } from 'express';

export const intQuery = (req: Request, name: string, fallback: number, min: number, max: number): number => {
  const n = Number(req.query[name]);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};
