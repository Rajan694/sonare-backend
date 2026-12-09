import { describe, expect, it } from 'vitest';
import { BadRequestError, NoAudioStreamError, StreamTokenError } from '../../src/errors.js';
import { UpstreamError } from '../../src/upstream/piped.js';

describe('errors.ts: error hierarchy', () => {
  it('BE-ERR-CLASS-001: instantiates BadRequestError with message and 400 status', () => {
    const err = new BadRequestError('Bad input');
    expect(err.status).toBe(400);
    expect(err.name).toBe('BadRequestError');
    expect(err.message).toBe('Bad input');
  });

  it('BE-ERR-CLASS-003: NoAudioStreamError defaults to standard message', () => {
    const err = new NoAudioStreamError();
    expect(err.message).toBe('No audio streams found');
    expect(err.status).toBe(503);
    expect(err.code).toBe('NO_AUDIO_STREAM');
  });

  it('BE-ERR-CLASS-005: UpstreamError defaults to unreachable=false', () => {
    const err = new UpstreamError('Upstream 500 error', 502);
    expect(err.status).toBe(502);
    expect(err.unreachable).toBe(false);
  });

  it('BE-ERR-CLASS-009: StreamTokenError instantiates with 403 status and FORBIDDEN code', () => {
    const err = new StreamTokenError('Token expired');
    expect(err.status).toBe(403);
    expect(err.code).toBe('FORBIDDEN');
    expect(err.name).toBe('StreamTokenError');
    expect(err.message).toBe('Token expired');
  });
});
