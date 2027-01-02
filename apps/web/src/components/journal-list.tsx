'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useId, useState } from 'react';
import { BookOpen, Pencil, Trash2, Upload } from 'lucide-react';
import { getDb } from '@ops-dashboard/core';
import type { JournalEntry } from '@ops-dashboard/core';
import {
  compareJournalEntries,
  deleteJournalEntry,
  journalDateLabel,
  safeJournalTags,
  updateJournalEntry,
} from '@/lib/journal';
import { cn } from '@ops-dashboard/ui';
import { excerpt } from '@/lib/excerpt';
import { ExpandableText } from '@/components/expandable-text';
import { LoadingStatus } from '@/components/loading-status';
import { LibrarySearch } from '@/components/library-search';
import { matchesLibrarySearch } from '@/lib/library-search';
import { saveErrorMessage } from '@/lib/save-error';
import { parseTagInput } from '@/lib/string-list';
import { useReturnFocus } from '@/lib/use-return-focus';
import { useRemovalFocus, type RemovalFocus } from '@/lib/use-removal-focus';

const MOOD_GLYPH: Record<string, { symbol: string; label: string; color: string }> = {
  great: { symbol: '✦', label: 'Great', color: 'text-success' },
  good: { symbol: '◆', label: 'Good', color: 'text-primary' },
  neutral: { symbol: '◇', label: 'Neutral', color: 'text-muted-foreground' },
  low: { symbol: '▽', label: 'Low', color: 'text-warning' },
  rough: { symbol: '△', label: 'Rough', color: 'text-destructive' },
};

interface JournalListProps {
  query?: string;
  /** Without it the list has no search field. */
  onQueryChange?: (query: string) => void;
}

export function JournalList({ query = '', onQueryChange }: JournalListProps) {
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

  const shownEntries = entries.filter((entry) =>
    matchesLibrarySearch(query, [
      entry.title,
      entry.body,
      journalDateLabel(entry.date, 'EEEE, d MMM yyyy'),
      ...safeJournalTags(entry.tags),
    ]),
  );

  return (
    <div ref={containerRef} tabIndex={-1} className="flex flex-col gap-4">
      {entries.length > 0 && onQueryChange ? (
        <LibrarySearch
          noun="journal entries"
          query={query}
          onQueryChange={onQueryChange}
          matches={shownEntries.length}
        />
      ) : null}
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
          {shownEntries.map((entry) => (
            <JournalCard key={entry.id} entry={entry} removalFocus={{ remember, forget }} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** Corrects a saved entry, which is often text read from a photo or a voice note. */
function JournalEntryForm({ entry, onDone }: { entry: JournalEntry; onDone: () => void }) {
  const titleId = useId();
  // The fields as they were when the form opened, to tell what was edited here
  // from what changed on another device in the meantime.
  const [opened] = useState({
    title: entry.title ?? '',
    body: entry.body,
    tagsRaw: safeJournalTags(entry.tags).join(', '),
    mood: entry.mood ?? '',
  });
  const [title, setTitle] = useState(opened.title);
  const [body, setBody] = useState(opened.body);
  const [tagsRaw, setTagsRaw] = useState(opened.tagsRaw);
  const [mood, setMood] = useState(opened.mood);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await updateJournalEntry(entry.id, {
        ...(title !== opened.title ? { title: title.trim() || undefined } : {}),
        ...(body !== opened.body ? { body: body.trim() } : {}),
        ...(tagsRaw !== opened.tagsRaw ? { tags: parseTagInput(tagsRaw) } : {}),
        ...(mood !== opened.mood ? { mood: mood || undefined } : {}),
      });
      onDone();
    } catch (err) {
      setError(saveErrorMessage('Could not save this entry. Your changes are still here.', err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      aria-labelledby={titleId}
      className="surface-flat flex flex-col gap-3 p-4"
    >
      <div
        id={titleId}
        className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase"
      >
        Edit Entry
      </div>
      <input
        className="input"
        placeholder="Title (optional)"
        aria-label="Entry title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <textarea
        className="input min-h-[160px] resize-y"
        aria-label="Entry text"
        autoFocus
        required
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <input
        className="input"
        placeholder="Tags - comma separated (optional)"
        aria-label="Entry tags"
        value={tagsRaw}
        onChange={(e) => setTagsRaw(e.target.value)}
      />
      {/* The mood is often the AI's reading of a photo or a voice note, and a
          wrong one could not be changed once the entry was saved. */}
      <select
        className="input"
        aria-label="Entry mood"
        value={mood}
        onChange={(e) => setMood(e.target.value)}
      >
        <option value="">No mood</option>
        {opened.mood && !Object.hasOwn(MOOD_GLYPH, opened.mood) ? (
          <option value={opened.mood}>{opened.mood}</option>
        ) : null}
        {Object.entries(MOOD_GLYPH).map(([key, { label }]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onDone}
          className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-10 items-center rounded-md px-3 text-sm transition-colors"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving || !body.trim()}
          className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-10 items-center rounded-md px-3 text-sm font-medium transition-colors disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save Entry'}
        </button>
      </div>
    </form>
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
  const [editing, setEditing] = useState(false);
  // The form replaces the card's content, the Edit button included.
  const editButtonRef = useReturnFocus<HTMLButtonElement>(editing);
  const mood = entry.mood ? MOOD_GLYPH[entry.mood] : null;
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

  if (editing) {
    return (
      <li>
        <JournalEntryForm entry={entry} onDone={() => setEditing(false)} />
      </li>
    );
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
        <div className="flex shrink-0 items-center gap-1">
          <button
            ref={editButtonRef}
            type="button"
            onClick={() => setEditing(true)}
            aria-label={`Edit entry from ${entryName}`}
            title="Edit entry"
            className="text-muted-foreground hover:text-foreground inline-flex size-7 items-center justify-center rounded-md opacity-100 transition-colors sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100"
          >
            <Pencil className="size-3.5" aria-hidden />
          </button>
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
      </div>

      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}

      <ExpandableText text={entry.body} limit={280} name={entryName} />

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
