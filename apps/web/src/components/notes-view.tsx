'use client';

import { useId, useState } from 'react';
import { useReturnFocus } from '@/lib/use-return-focus';
import { useRemovalFocus, type RemovalFocus } from '@/lib/use-removal-focus';
import { useLiveQuery } from 'dexie-react-hooks';
import { Flag, Pencil, Plus, Trash2 } from 'lucide-react';
import { getDb } from '@ops-dashboard/core';
import type { Note } from '@ops-dashboard/core';
import { compareNoteRecency, createNote, deleteNote, safeNoteTags, updateNote } from '@/lib/notes';
import { cn } from '@ops-dashboard/ui';
import { excerpt } from '@/lib/excerpt';
import { ExpandableText } from '@/components/expandable-text';
import { saveErrorMessage } from '@/lib/save-error';
import { parseTagInput } from '@/lib/string-list';
import { LoadingStatus } from '@/components/loading-status';
import { LibrarySearch } from '@/components/library-search';
import { matchesLibrarySearch } from '@/lib/library-search';

/* ─── Create Form ──────────────────────────────────────────────── */

interface NoteFormProps {
  /** The note to edit. Without one the form creates a note. */
  note?: Note;
  onSaved: () => void;
  onCancel: () => void;
}

export function NoteForm({ note, onSaved, onCancel }: NoteFormProps) {
  const titleId = useId();
  // The fields as they were when the form opened, to tell what was edited here
  // from what changed on another device in the meantime.
  const [opened] = useState({
    title: note?.title ?? '',
    body: note?.body ?? '',
    source: note?.source ?? '',
    tagsRaw: safeNoteTags(note?.tags).join(', '),
  });
  const [title, setTitle] = useState(opened.title);
  const [body, setBody] = useState(opened.body);
  const [source, setSource] = useState(opened.source);
  const [tagsRaw, setTagsRaw] = useState(opened.tagsRaw);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A stored note can have a title and no body, and must stay editable.
  const canSave = Boolean(body.trim() || (note && title.trim()));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      const tags = parseTagInput(tagsRaw);
      if (note) {
        await updateNote(note.id, {
          ...(title !== opened.title ? { title: title.trim() || undefined } : {}),
          ...(body !== opened.body ? { body: body.trim() } : {}),
          ...(source !== opened.source ? { source: source.trim() || undefined } : {}),
          ...(tagsRaw !== opened.tagsRaw ? { tags } : {}),
        });
      } else {
        await createNote({
          ...(title.trim() ? { title: title.trim() } : {}),
          body: body.trim(),
          ...(source.trim() ? { source: source.trim() } : {}),
          tags,
        });
      }
      onSaved();
    } catch (err) {
      setError(saveErrorMessage('Could not save this note. Your draft is still here.', err));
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
        {note ? 'Edit Note' : 'New Note'}
      </div>
      <input
        className="input"
        placeholder="Title (optional)"
        aria-label="Note title"
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <textarea
        className="input min-h-[100px] resize-y"
        placeholder="Note body…"
        aria-label="Note body"
        required={!note}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <input
        className="input"
        placeholder="Source (optional)"
        aria-label="Note source"
        value={source}
        onChange={(e) => setSource(e.target.value)}
      />
      <input
        className="input"
        placeholder="Tags - comma separated (optional)"
        aria-label="Note tags"
        value={tagsRaw}
        onChange={(e) => setTagsRaw(e.target.value)}
      />
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-10 items-center gap-1.5 rounded-md px-3 text-sm transition-colors"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving || !canSave}
          className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-10 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save Note'}
        </button>
      </div>
    </form>
  );
}

/* ─── NoteCard ─────────────────────────────────────────────────── */

export function NoteCard({
  note,
  removalFocus,
  leavesWhenUnflagged = false,
}: {
  note: Note;
  removalFocus?: RemovalFocus;
  /** The list shows only flagged notes, so unflagging takes this card out. */
  leavesWhenUnflagged?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  // The form replaces the card's content, the Edit button included.
  const editButtonRef = useReturnFocus<HTMLButtonElement>(editing);
  const tags = safeNoteTags(note.tags);
  // Names the row in its controls; untitled notes fall back to the body.
  const name = note.title?.trim() || excerpt(note.body, 60);

  // A rejected flag or delete used to escape as an unhandled rejection, so the
  // button looked like it did nothing and the user had no idea why.
  const [error, setError] = useState<string | null>(null);

  async function handleFlag(event: React.MouseEvent<HTMLButtonElement>) {
    setError(null);
    if (leavesWhenUnflagged) removalFocus?.remember(event.currentTarget);
    try {
      await updateNote(note.id, { flaggedForReview: !note.flaggedForReview });
    } catch (err) {
      if (leavesWhenUnflagged) removalFocus?.forget();
      setError(saveErrorMessage('Could not change the review flag on this note.', err));
    }
  }

  async function handleDelete(event: React.MouseEvent<HTMLButtonElement>) {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setError(null);
    // A deleted note leaves the list and takes the focused button with it.
    removalFocus?.remember(event.currentTarget);
    try {
      await deleteNote(note.id);
    } catch (err) {
      removalFocus?.forget();
      setConfirming(false);
      setError(saveErrorMessage('Could not delete this note.', err));
    }
  }

  if (editing) {
    return (
      <li>
        <NoteForm
          note={note}
          onSaved={() => setEditing(false)}
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }

  return (
    <li className="surface-flat group hover:border-border-strong relative flex flex-col gap-2.5 px-4 py-3 transition-all hover:shadow-[0_4px_18px_-12px_rgba(0,0,0,0.35)]">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {note.title && (
            // A note has no page of its own, so a cut title was lost.
            <p className="text-[14px] leading-snug font-medium wrap-anywhere">{note.title}</p>
          )}
          {note.source && (
            <p className="text-subtle-foreground mt-0.5 font-mono text-[10px] tracking-[0.14em] uppercase">
              {note.source}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:opacity-0 sm:transition-opacity sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
          <button
            ref={editButtonRef}
            type="button"
            onClick={() => setEditing(true)}
            aria-label={`Edit note: ${name}`}
            title="Edit note"
            className="text-muted-foreground hover:text-foreground inline-flex size-9 items-center justify-center rounded-md transition-colors"
          >
            <Pencil className="size-3.5" aria-hidden />
          </button>
          <button
            type="button"
            onClick={handleFlag}
            data-removal-focus="flag"
            aria-label={`${note.flaggedForReview ? 'Unflag note for review' : 'Flag note for review'}: ${name}`}
            title={note.flaggedForReview ? 'Unflag for review' : 'Flag for review'}
            className={cn(
              'inline-flex size-9 items-center justify-center rounded-md transition-colors',
              note.flaggedForReview ? 'text-warning' : 'text-muted-foreground hover:text-warning',
            )}
          >
            <Flag className="size-3.5" fill={note.flaggedForReview ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            onClick={handleDelete}
            onBlur={() => setConfirming(false)}
            data-removal-focus
            aria-label={`${confirming ? 'Confirm deleting note' : 'Delete note'}: ${name}`}
            title={confirming ? 'Click again to confirm' : 'Delete note'}
            className={cn(
              'inline-flex size-9 items-center justify-center rounded-md transition-colors',
              confirming
                ? 'bg-destructive text-destructive-foreground'
                : 'text-muted-foreground hover:text-destructive',
            )}
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}

      <ExpandableText text={note.body} limit={240} name={name} />

      {/* Footer: tags + flag indicator */}
      <div className="flex flex-wrap items-center gap-1.5">
        {note.flaggedForReview && (
          <span className="bg-warning/15 text-warning inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] tracking-[0.14em] uppercase">
            <Flag className="size-2.5" fill="currentColor" />
            Review
          </span>
        )}
        {tags.map((tag) => (
          <span
            key={tag}
            className="bg-accent text-accent-foreground rounded-full px-2 py-0.5 text-[10px]"
          >
            #{tag}
          </span>
        ))}
      </div>
    </li>
  );
}

/* ─── NotesView (main export) ──────────────────────────────────── */

export function NotesView() {
  const [query, setQuery] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const addButtonRef = useReturnFocus<HTMLButtonElement>(formOpen);

  const notes = useLiveQuery(async () => {
    const db = getDb();
    const all = await db.notes.toArray();
    return all.filter((n) => !n.deletedAt).sort(compareNoteRecency);
  });
  const { containerRef, remember, forget } = useRemovalFocus<HTMLDivElement>(notes);
  // A note can be flagged for review, but the flagged ones could only be found
  // by scrolling the whole list for the badge.
  const [flaggedOnly, setFlaggedOnly] = useState(false);

  if (notes === undefined) {
    return (
      <LoadingStatus label="Loading notes">
        <NotesSkeleton />
      </LoadingStatus>
    );
  }

  const flaggedNotes = notes.filter((note) => note.flaggedForReview);
  // Unflagging the last note hides the filter button, so turn the filter off
  // with it. Otherwise the next flag would hide every other note again.
  if (flaggedOnly && flaggedNotes.length === 0) setFlaggedOnly(false);
  const filtering = flaggedOnly && flaggedNotes.length > 0;
  const shownNotes = (filtering ? flaggedNotes : notes).filter((note) =>
    matchesLibrarySearch(query, [note.title, note.body, note.source, ...safeNoteTags(note.tags)]),
  );

  return (
    <div ref={containerRef} tabIndex={-1} className="flex flex-col gap-4">
      {/* Add button / form */}
      {formOpen ? (
        <NoteForm
          onSaved={() => {
            setFormOpen(false);
            // The review filter or a search would hide the new note.
            setFlaggedOnly(false);
            setQuery('');
          }}
          onCancel={() => setFormOpen(false)}
        />
      ) : (
        <button
          type="button"
          ref={addButtonRef}
          onClick={() => setFormOpen(true)}
          className={cn(
            'border-border text-muted-foreground flex min-h-12 items-center gap-2 rounded-lg border border-dashed px-4 py-3 text-sm transition-colors',
            'hover:border-primary hover:bg-primary-soft hover:text-primary',
          )}
        >
          <Plus className="size-4" />
          Add note
        </button>
      )}

      {/* Empty state */}
      {notes.length === 0 && !formOpen && (
        <div className="surface flex min-h-52 flex-col items-center justify-center gap-3 p-10 text-center">
          <div className="text-subtle-foreground font-mono text-[10px] tracking-[0.22em] uppercase">
            Notes
          </div>
          <h2 className="text-xl font-semibold tracking-tight">A clean slate.</h2>
          <p className="text-muted-foreground max-w-sm text-sm">
            Capture ideas, excerpts, and references. Flag anything worth revisiting later.
          </p>
        </div>
      )}

      {notes.length > 0 ? (
        <LibrarySearch
          noun="notes"
          query={query}
          onQueryChange={setQuery}
          matches={shownNotes.length}
        />
      ) : null}

      {flaggedNotes.length > 0 ? (
        <button
          type="button"
          aria-pressed={filtering}
          onClick={() => setFlaggedOnly(!filtering)}
          className={cn(
            'inline-flex min-h-9 items-center gap-1.5 self-start rounded-full border px-3 text-xs transition-colors',
            filtering
              ? 'border-primary bg-primary-soft text-primary'
              : 'border-border text-muted-foreground hover:text-foreground',
          )}
        >
          <Flag className="size-3" aria-hidden />
          For review ({flaggedNotes.length})
        </button>
      ) : null}

      {/* Notes list */}
      {notes.length > 0 && (
        <ul className="flex flex-col gap-2">
          {shownNotes.map((note) => (
            <NoteCard
              key={note.id}
              note={note}
              removalFocus={{ remember, forget }}
              leavesWhenUnflagged={filtering && flaggedNotes.length > 1}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/* ─── Skeleton ─────────────────────────────────────────────────── */

function NotesSkeleton() {
  return (
    <ul className="flex flex-col gap-2">
      {Array.from({ length: 3 }).map((_, i) => (
        <li
          key={i}
          aria-hidden
          className="surface-flat h-24 animate-pulse"
          style={{ animationDelay: `${i * 80}ms` }}
        />
      ))}
    </ul>
  );
}
