'use client';

import { Search } from 'lucide-react';

interface LibrarySearchProps {
  /** What the list holds, in the plural: "notes". */
  noun: string;
  query: string;
  onQueryChange: (query: string) => void;
  /** How many records the query leaves in the list. */
  matches: number;
}

/**
 * The search field above a Library list. The page promises searchable
 * reference material, but an old note or quote could only be found by
 * scrolling.
 */
export function LibrarySearch({ noun, query, onQueryChange, matches }: LibrarySearchProps) {
  return (
    <div className="flex flex-col gap-2">
      <div className="relative sm:max-w-sm">
        <Search
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
          aria-hidden
        />
        <input
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={`Search ${noun}`}
          aria-label={`Search ${noun}`}
          className="input h-10 w-full pl-9"
        />
      </div>
      <p role="status" className="text-muted-foreground text-sm empty:sr-only">
        {matches === 0 && query.trim() ? `No ${noun} match your search.` : ''}
      </p>
    </div>
  );
}
