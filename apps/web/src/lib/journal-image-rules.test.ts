import { describe, expect, it } from 'vitest';
import { journalImageProblem, MAX_JOURNAL_IMAGE_BYTES } from './journal-image-rules';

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
