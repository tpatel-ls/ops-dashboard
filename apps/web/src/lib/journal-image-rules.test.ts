import { describe, expect, it } from 'vitest';
import {
  journalImageProblem,
  journalImageTypeFromBytes,
  MAX_JOURNAL_IMAGE_BYTES,
} from './journal-image-rules';

describe('journalImageProblem', () => {
  it('accepts every type the extract route reads, up to its size limit', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/gif', 'image/webp']) {
      expect(journalImageProblem({ type, size: MAX_JOURNAL_IMAGE_BYTES })).toBeNull();
    }
  });

  it('refuses a photo the route would reject as too large', () => {
    expect(journalImageProblem({ type: 'image/jpeg', size: MAX_JOURNAL_IMAGE_BYTES + 1 })).toBe(
      'image-too-large',
    );
  });

  it('refuses an image format the route does not read', () => {
    expect(journalImageProblem({ type: 'image/heic', size: 1_000 })).toBe('invalid-image-type');
    expect(journalImageProblem({ type: 'image/svg+xml', size: 1_000 })).toBe('invalid-image-type');
  });

  it('leaves a file with no reported type to the route', () => {
    expect(journalImageProblem({ type: '', size: 1_000 })).toBeNull();
  });
});

describe('journalImageTypeFromBytes', () => {
  const base64 = (bytes: number[] | string) =>
    Buffer.from(typeof bytes === 'string' ? bytes : Uint8Array.from(bytes)).toString('base64');

  it('names each supported format from its signature', () => {
    expect(journalImageTypeFromBytes(base64([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(
      journalImageTypeFromBytes(base64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toBe('image/png');
    expect(journalImageTypeFromBytes(base64('GIF87a'))).toBe('image/gif');
    expect(journalImageTypeFromBytes(base64('GIF89a'))).toBe('image/gif');
    expect(journalImageTypeFromBytes(base64('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
  });

  it('names nothing for other or unreadable bytes', () => {
    expect(journalImageTypeFromBytes(base64('<svg xmlns='))).toBeUndefined();
    expect(journalImageTypeFromBytes(base64('RIFF\0\0\0\0WAVEfmt '))).toBeUndefined();
    expect(journalImageTypeFromBytes('')).toBeUndefined();
    expect(journalImageTypeFromBytes('not base64!')).toBeUndefined();
  });
});
