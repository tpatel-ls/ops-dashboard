import { describe, expect, it } from 'vitest';
import { matchesLibrarySearch } from './library-search';

describe('matchesLibrarySearch', () => {
  it('finds each typed word in any field, whatever the case or order', () => {
    const fields = ['Pricing ideas', 'Raise the floor in March', 'strategy'];
    expect(matchesLibrarySearch('march PRICING', fields)).toBe(true);
    expect(matchesLibrarySearch('march hiring', fields)).toBe(false);
  });

  it('keeps everything for a blank query', () => {
    expect(matchesLibrarySearch('   ', [])).toBe(true);
  });

  it('skips synced fields that are not text', () => {
    expect(matchesLibrarySearch('pricing', [undefined, null, 4, 'Pricing'])).toBe(true);
    expect(matchesLibrarySearch('4', [4])).toBe(false);
  });
});
