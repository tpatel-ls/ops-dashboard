import { describe, expect, it } from 'vitest';
import { precacheRevision } from './precache-revision';

const SHA = '3bb6c1cb0f2d4e5a6b7c8d9e0f1a2b3c4d5e6f70';

describe('precacheRevision', () => {
  it('uses the commit hash, so a new build refreshes the cached page', () => {
    expect(precacheRevision(() => ({ status: 0, stdout: `${SHA}\n` }))).toBe(SHA);
  });

  it('falls back to a fresh value per build when git is unavailable', () => {
    const failed = () => ({ status: 128, stdout: '' });
    const first = precacheRevision(failed);
    const second = precacheRevision(failed);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(first).not.toBe(second);
  });

  it('falls back when git cannot be started at all', () => {
    const missing = () => {
      throw new Error('spawnSync git ENOENT');
    };
    expect(precacheRevision(missing)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('is not the fixed revision that pinned the first cached copy', () => {
    expect(precacheRevision()).not.toBe('v1');
  });
});
