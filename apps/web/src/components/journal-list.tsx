'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { BookOpen, Trash2, Upload } from 'lucide-react';
import { getDb } from '@ops-dashboard/core';
import type { JournalEntry } from '@ops-dashboard/core';
import {
  compareJournalEntries,
  deleteJournalEntry,
  journalDateLabel,
  safeJournalTags,
} from '@/lib/journal';
import { cn } from '@ops-dashboard/ui';
import { excerpt } from '@/lib/excerpt';
import { LoadingStatus } from '@/components/loading-status';
import { saveErrorMessage } from '@/lib/save-error';
import { useRemovalFocus, type RemovalFocus } from '@/lib/use-removal-focus';

const MOOD_GLYPH: Record<string, { symbol: string; label: string; color: string }> = {
  great: { symbol: '✦', label: 'Great', color: 'text-success' },
  good: { symbol: '◆', label: 'Good', color: 'text-primary' },
  neutral: { symbol: '◇', label: 'Neutral', color: 'text-muted-foreground' },
  low: { symbol: '▽', label: 'Low', color: 'text-warning' },
  rough: { symbol: '△', label: 'Rough', color: 'text-destructive' },
};

export function JournalList() {
  const entries = useLiveQuery(async () => {
    const db = getDb();
    const all = await db.journalEntries.toArray();
    return all.filter((e) => !e.deletedAt).sort(compareJournalEntries);
  });
  // The wrapper outlives both the list and the empty state, so it can hold
  // focus after the last entry is deleted.
  const { containerRef, remember, forget } = useRemovalFocus<HTMLDivElement>(entries);

  if (entries === undefined) {
    return (
      <LoadingStatus label="Loading journal entries">
        <JournalSkeleton />
      </LoadingStatus>
    );
  }

  return (
    <div ref={containerRef} tabIndex={-1}>
      {entries.length === 0 ? (
        <div className="surface flex h-64 flex-col items-center justify-center gap-2 p-10 text-center">
          <div className="text-subtle-foreground font-mono text-[10px] tracking-[0.22em] uppercase">
            journal
          </div>
          <h2 className="text-xl font-semibold tracking-tight">A clean slate.</h2>
          <p className="text-muted-foreground max-w-sm text-sm">
            Upload a photo, paste some text, or type a quick note. AI will extract a clean entry and
            detect completed habits.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {entries.map((entry) => (
            <JournalCard key={entry.id} entry={entry} removalFocus={{ remember, forget }} />
          ))}
        </ul>
      )}
    </div>
  );
}

export function JournalCard({
  entry,
  removalFocus,
}: {
  entry: JournalEntry;
  removalFocus?: RemovalFocus;
}) {
  // Deleting takes a second activation, as it does for books, notes, and
  // quotes: an entry is the user's own writing and nothing restores it.
  const [confirming, setConfirming] = useState(false);
  const mood = entry.mood ? MOOD_GLYPH[entry.mood] : null;
  const body = excerpt(entry.body, 280);
  const tags = safeJournalTags(entry.tags);

  const formattedDate = journalDateLabel(entry.date, 'EEEE, d MMM yyyy');
  // Several entries can share a day (each manual save or upload is its own
  // entry), so the date alone gave their delete buttons the same name.
  const entryName = `${formattedDate}: ${excerpt(
    (typeof entry.title === 'string' && entry.title.trim()) || entry.body,
    60,
  )}`;

  // The delete used to be fired and forgotten, so a rejected write was an
  // unhandled rejection and the entry simply stayed with nothing said.
  const [error, setError] = useState<string | null>(null);

  async function handleDelete(event: React.MouseEvent<HTMLButtonElement>) {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setError(null);
    // A deleted entry leaves the list and takes the focused button with it.
    removalFocus?.remember(event.currentTarget);
    try {
      await deleteJournalEntry(entry.id);
    } catch (err) {
      removalFocus?.forget();
      setConfirming(false);
      setError(saveErrorMessage('Could not delete this entry.', err));
    }
  }

  return (
    <li className="surface-flat group hover:border-border-strong relative flex flex-col gap-3 px-4 py-3 transition-all hover:shadow-[0_4px_18px_-12px_rgba(0,0,0,0.35)]">
      {/* Header row */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <time dateTime={entry.date} className="text-subtle-foreground font-mono text-[11px]">
              {formattedDate}
            </time>
            {mood && (
              <span
                className={cn('font-mono text-[10px] tracking-[0.14em] uppercase', mood.color)}
                title={mood.label}
              >
                {mood.symbol} {mood.label}
              </span>
            )}
            {entry.source === 'upload' && (
              <span className="bg-accent text-accent-foreground inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-mono text-[9px] tracking-[0.14em] uppercase">
                <Upload className="size-2.5" aria-hidden />
                upload
              </span>
            )}
          </div>
          {entry.title && (
            <p className="mt-0.5 text-[14px] leading-snug font-medium">{entry.title}</p>
          )}
        </div>
        <button
          type="button"
          onClick={handleDelete}
          onBlur={() => setConfirming(false)}
          data-removal-focus
          title={confirming ? 'Click again to confirm' : 'Delete entry'}
          className={cn(
            'inline-flex size-7 shrink-0 items-center justify-center rounded-md transition-colors',
            'opacity-100 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100',
            confirming
              ? 'bg-destructive text-destructive-foreground'
              : 'text-muted-foreground hover:text-destructive',
          )}
          aria-label={
            confirming
              ? `Delete entry from ${entryName}. Activate again to confirm`
              : `Delete entry from ${entryName}`
          }
        >
          <Trash2 className="size-3.5" aria-hidden />
        </button>
      </div>

      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}

      {/* Body excerpt */}
      <p className="text-foreground text-sm leading-relaxed whitespace-pre-wrap">{body}</p>

      {/* Tags */}
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {tags.map((tag) => (
            <span
              key={tag}
              className="bg-accent text-accent-foreground rounded-full px-2 py-0.5 text-[10px]"
            >
              #{tag}
            </span>
          ))}
        </div>
      )}
    </li>
  );
}

function JournalSkeleton() {
  return (
    <ul className="flex flex-col gap-2">
      {Array.from({ length: 3 }).map((_, i) => (
        <li
          key={i}
          aria-hidden
          className="surface-flat h-28 animate-pulse"
          style={{ animationDelay: `${i * 80}ms` }}
        />
      ))}
    </ul>
  );
}

// Re-export an icon for use in the page
export { BookOpen };
