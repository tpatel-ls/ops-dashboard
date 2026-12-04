import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_ROOT = join(__dirname, '..');

// Every component and page on disk, so a new one is checked without listing it.
const sources = readdirSync(SRC_ROOT, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.tsx') && !file.includes('.test.'))
  .sort();

/** Opening tags that make a live region (role status/alert/log or aria-live). */
function liveRegionTags(source: string): string[] {
  return [
    ...source.matchAll(/<[a-z][\w.]*\s[^>]*?(?:role="(?:status|alert|log)"|aria-live=)[^>]*>/g),
  ].map((match) => match[0]);
}

describe('live regions', () => {
  it('finds the live regions it checks', () => {
    const tags = sources.flatMap((file) =>
      liveRegionTags(readFileSync(join(SRC_ROOT, file), 'utf8')),
    );
    expect(tags.length).toBeGreaterThan(10);
  });

  // A region that is display:none while empty is not in the accessibility
  // tree when its text arrives, so like one rendered only on a message, it is
  // often not announced. `empty:sr-only` keeps it in the tree and out of the
  // layout.
  it('never hides an empty live region with display:none', () => {
    const offenders = sources.filter((file) =>
      liveRegionTags(readFileSync(join(SRC_ROOT, file), 'utf8')).some((tag) =>
        /\bempty:hidden\b/.test(tag),
      ),
    );

    expect(offenders).toEqual([]);
  });
});
