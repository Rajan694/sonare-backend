import { describe, expect, it } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NoAudioStreamError,
  NotFoundError,
  RateLimitedError,
  StreamTokenError,
  UnauthorizedError,
} from '../../src/errors.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { UpstreamError } from '../../src/upstream/piped.js';

/** Runs the error handler against a fake response and returns what it wrote and logged. */
const handle = (err: unknown) => {
  const written: { status?: number; body?: unknown; headers: Record<string, string> } = { headers: {} };
  const logged = { info: [] as unknown[], error: [] as unknown[] };
  const res = {
    locals: {},
    status(code: number) {
      written.status = code;
      return this;
    },
    json(body: unknown) {
      written.body = body;
      return this;
    },
    setHeader(name: string, value: string) {
      written.headers[name] = value;
    },
  };
  const req = {
    log: {
      info: (e: unknown) => logged.info.push(e),
      error: (e: unknown) => logged.error.push(e),
    },
  };
  errorHandler(err, req as unknown as Request, res as unknown as Response, (() => {}) as NextFunction);
  return { ...written, logged };
};

describe('errors.ts: error hierarchy', () => {
  it('BE-ERR-CLASS-001: instantiates BadRequestError with message and 400 status', () => {
    const err = new BadRequestError('Bad input');
    expect(err.status).toBe(400);
    expect(err.name).toBe('BadRequestError');
    expect(err.message).toBe('Bad input');
  });

  it('BE-ERR-CLASS-002: NotFoundError defaults to 404 NOT_FOUND and takes a code of its own', () => {
    const plain = new NotFoundError('Missing');
    expect(plain.status).toBe(404);
    expect(plain.code).toBe('NOT_FOUND');
    expect(plain.name).toBe('NotFoundError');
    expect(new NotFoundError('Missing', 'PLAYLIST_NOT_FOUND').code).toBe('PLAYLIST_NOT_FOUND');
  });

  it('BE-ERR-CLASS-003: NoAudioStreamError defaults to standard message', () => {
    const err = new NoAudioStreamError();
    expect(err.message).toBe('No audio streams found');
    expect(err.status).toBe(503);
    expect(err.code).toBe('NO_AUDIO_STREAM');
  });

  it('BE-ERR-CLASS-004: RateLimitedError defaults to 429 RATE_LIMITED and keeps the wait', () => {
    const err = new RateLimitedError('Slow down', 42);
    expect(err.status).toBe(429);
    expect(err.code).toBe('RATE_LIMITED');
    expect(err.retryAfterSec).toBe(42);
    expect(err.bodyRetryAfter).toBe(false);
    const coded = new RateLimitedError('Slow down', 42, { code: 'TOO_MANY', bodyRetryAfter: true });
    expect(coded.code).toBe('TOO_MANY');
    expect(coded.bodyRetryAfter).toBe(true);
  });

  it('BE-ERR-CLASS-005: UpstreamError defaults to unreachable=false', () => {
    const err = new UpstreamError('Upstream 500 error', 502);
    expect(err.status).toBe(502);
    expect(err.unreachable).toBe(false);
  });

  it('BE-ERR-CLASS-006: UnauthorizedError defaults to 401 UNAUTHORIZED', () => {
    const err = new UnauthorizedError('Who are you');
    expect(err.status).toBe(401);
    expect(err.code).toBe('UNAUTHORIZED');
    expect(err.name).toBe('UnauthorizedError');
  });

  it('BE-ERR-CLASS-007: ForbiddenError defaults to 403 FORBIDDEN', () => {
    const err = new ForbiddenError('Not allowed');
    expect(err.status).toBe(403);
    expect(err.code).toBe('FORBIDDEN');
    expect(err.name).toBe('ForbiddenError');
  });

  it('BE-ERR-CLASS-008: ConflictError defaults to 409 CONFLICT', () => {
    const err = new ConflictError('Taken');
    expect(err.status).toBe(409);
    expect(err.code).toBe('CONFLICT');
    expect(err.name).toBe('ConflictError');
  });

  it('BE-ERR-CLASS-009: StreamTokenError instantiates with 403 status and FORBIDDEN code', () => {
    const err = new StreamTokenError('Token expired');
    expect(err.status).toBe(403);
    expect(err.code).toBe('FORBIDDEN');
    expect(err.name).toBe('StreamTokenError');
    expect(err.message).toBe('Token expired');
  });

  it('BE-ERR-CLASS-010: errorHandler maps NotFound, Unauthorized, Forbidden and Conflict to their bodies', () => {
    const cases = [
      new NotFoundError('Missing', 'PLAYLIST_NOT_FOUND'),
      new UnauthorizedError('Who are you', 'INVALID_CREDENTIALS'),
      new ForbiddenError('Not allowed'),
      new ConflictError('Taken', 'EMAIL_TAKEN'),
    ];
    for (const err of cases) {
      const written = handle(err);
      expect(written.status).toBe(err.status);
      expect(written.body).toEqual({ error: { code: err.code, message: err.message } });
    }
  });

  it('BE-ERR-CLASS-011: errorHandler sends Retry-After without retryAfter in the body by default', () => {
    const written = handle(new RateLimitedError('Slow down', 90));
    expect(written.status).toBe(429);
    expect(written.headers['Retry-After']).toBe('90');
    expect(written.body).toEqual({ error: { code: 'RATE_LIMITED', message: 'Slow down' } });
  });

  it('BE-ERR-CLASS-012: errorHandler puts retryAfter in the body when the caller asked for it', () => {
    const written = handle(new RateLimitedError('Slow down', 90, { bodyRetryAfter: true }));
    expect(written.headers['Retry-After']).toBe('90');
    expect(written.body).toEqual({ error: { code: 'RATE_LIMITED', message: 'Slow down', retryAfter: 90 } });
  });

  it('BE-ERR-CLASS-013: a NotFoundError is logged at info, never as an error', () => {
    const written = handle(new NotFoundError('Missing'));
    expect(written.logged.info).toHaveLength(1);
    expect(written.logged.error).toHaveLength(0);
  });
});
