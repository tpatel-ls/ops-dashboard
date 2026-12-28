'use client';

import { useState } from 'react';
import { excerpt } from '@/lib/excerpt';

/**
 * The user's own writing, cut to `limit` characters with a button for the rest.
 *
 * Note and journal cards showed only an excerpt, and neither has a detail
 * view, so anything past the cut could not be read anywhere in the app.
 */
export function ExpandableText({
  text,
  limit,
  name,
}: {
  text: string;
  limit: number;
  /** The record the text belongs to, since a list repeats this button. */
  name: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const preview = excerpt(text, limit);

  return (
    <div>
      <p className="text-foreground text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">
        {expanded ? text : preview}
      </p>
      {preview !== text ? (
        <button
          type="button"
          onClick={() => setExpanded((open) => !open)}
          aria-expanded={expanded}
          className="text-primary mt-1 inline-flex min-h-9 items-center text-xs font-medium hover:underline"
        >
          {expanded ? 'Show less' : 'Show more'}
          <span className="sr-only"> of {name}</span>
        </button>
      ) : null}
    </div>
  );
}
