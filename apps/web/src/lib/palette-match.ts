import type { Task } from '@ops-dashboard/core';
import { newestFirstBy } from './recency';
import { taskSearchStatus } from './task-presentation';

function paletteText(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('en-US');
}

/**
 * Whether a command palette entry should stay listed for `query`.
 *
 * The palette turns off cmdk's own filtering so the fuzzy task search owns
 * the task results, which also left the Actions, Context, and Jump entries
 * unfiltered: their `keywords` were never read, and typing "settings" still
 * listed every destination. An entry matches when each word of the query
 * appears in its label or one of its keywords. A blank query keeps everything.
 */
export function matchesPaletteEntry(query: string, terms: readonly string[]): boolean {
  const words = paletteText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = terms.map(paletteText).join(' ');
  return words.every((word) => haystack.includes(word));
}

const compareUpdatedAtRecency = newestFirstBy('updatedAt');

/**
 * Orders fuzzy task matches: best score first, then open tasks before closed
 * ones, then the most recently changed.
 *
 * Completing a repeating task leaves a done copy with the same title, and
 * equal scores kept database order. A few weeks of done copies filled the
 * palette's short list, so the open task could not be reached from it.
 */
export function orderTaskMatches<T extends Pick<Task, 'id' | 'status' | 'updatedAt'>>(
  matches: readonly { item: T; score?: number }[],
): T[] {
  return [...matches]
    .sort(
      (left, right) =>
        (left.score ?? 0) - (right.score ?? 0) ||
        Number(taskSearchStatus(left.item.status).closed) -
          Number(taskSearchStatus(right.item.status).closed) ||
        compareUpdatedAtRecency(left.item, right.item),
    )
    .map((match) => match.item);
}
