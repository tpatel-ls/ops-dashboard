import { matchesPaletteEntry } from './palette-match';

/**
 * Whether a library record should stay listed for `query`: every word typed
 * has to appear somewhere in the record. Records arrive from sync unchecked,
 * so a field that is not text is skipped instead of crashing the list.
 */
export function matchesLibrarySearch(query: string, fields: readonly unknown[]): boolean {
  return matchesPaletteEntry(
    query,
    fields.filter((field): field is string => typeof field === 'string'),
  );
}
