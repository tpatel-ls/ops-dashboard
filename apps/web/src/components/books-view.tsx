'use client';

import { useId, useState } from 'react';
import { useReturnFocus } from '@/lib/use-return-focus';
import { useLiveQuery } from 'dexie-react-hooks';
import { useRemovalFocus, type RemovalFocus } from '@/lib/use-removal-focus';
import { useFollowFocus, type FollowFocus } from '@/lib/use-follow-focus';
import { BookOpen, ChevronDown, ChevronUp, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { getDb } from '@ops-dashboard/core';
import type { Book, BookStatus, Quote } from '@ops-dashboard/core';
import {
  bookDateLabel,
  bookRatingStars,
  compareBookRecency,
  createBook,
  updateBook,
  deleteBook,
} from '@/lib/books';
import { cn } from '@ops-dashboard/ui';
import { knownValue } from '@/lib/known-value';
import { saveErrorMessage } from '@/lib/save-error';
import { useToday } from '@/lib/use-today';
import { LoadingStatus } from '@/components/loading-status';
import { LibrarySearch } from '@/components/library-search';
import { matchesLibrarySearch } from '@/lib/library-search';
import { countLabel } from '@/lib/count-label';

/* ─── Constants ────────────────────────────────────────────────── */

const STATUS_ORDER: BookStatus[] = ['reading', 'want', 'finished', 'abandoned'];

const STATUS_LABELS: Record<BookStatus, string> = {
  want: 'Want to Read',
  reading: 'Reading',
  finished: 'Finished',
  abandoned: 'Abandoned',
};

/* ─── Create Form ──────────────────────────────────────────────── */

interface BookFormProps {
  /** The book to edit. Without one the form adds a book. */
  book?: Book;
  onSaved: () => void;
  onCancel: () => void;
}

export function BookForm({ book, onSaved, onCancel }: BookFormProps) {
  const titleId = useId();
  // The fields as they were when the form opened, to tell what was edited here
  // from what changed on another device in the meantime.
  const [opened] = useState({ title: book?.title ?? '', author: book?.author ?? '' });
  const [title, setTitle] = useState(opened.title);
  const [author, setAuthor] = useState(opened.author);
  const [status, setStatus] = useState<BookStatus>('want');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    setError(null);
    try {
      if (book) {
        await updateBook(book.id, {
          ...(title !== opened.title ? { title: title.trim() } : {}),
          ...(author !== opened.author ? { author: author.trim() || undefined } : {}),
        });
      } else {
        await createBook({
          title: title.trim(),
          ...(author.trim() ? { author: author.trim() } : {}),
          status,
        });
      }
      onSaved();
    } catch (err) {
      setError(
        saveErrorMessage(
          `Could not ${book ? 'save' : 'add'} this book. Your details are still here.`,
          err,
        ),
      );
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
        {book ? 'Edit Book' : 'New Book'}
      </div>
      <input
        className="input"
        placeholder="Title"
        aria-label="Book title"
        autoFocus
        required
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <input
          className="input"
          placeholder="Author (optional)"
          aria-label="Book author"
          value={author}
          onChange={(e) => setAuthor(e.target.value)}
        />
        {/* A saved book changes status on its card, which also sets its dates. */}
        {book ? null : (
          <select
            className="input"
            aria-label="Book status"
            value={status}
            onChange={(e) => setStatus(e.target.value as BookStatus)}
          >
            {STATUS_ORDER.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        )}
      </div>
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
          disabled={saving || !title.trim()}
          className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-10 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors disabled:opacity-50"
        >
          {saving ? 'Saving…' : book ? 'Save Book' : 'Add Book'}
        </button>
      </div>
    </form>
  );
}

/* ─── StarRating ────────────────────────────────────────────────── */

function StarRating({
  label,
  value,
  onChange,
}: {
  label: string;
  value?: number;
  onChange: (v: number) => void;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const rated = bookRatingStars(value);

  return (
    <div role="group" aria-label={label} className="flex items-center gap-0.5">
      {Array.from({ length: 5 }, (_, i) => i + 1).map((star) => {
        // Hover is a preview only. `aria-pressed` must report the stored
        // rating, which is the state a pointer never reveals.
        const active = hovered !== null ? star <= hovered : star <= rated;
        return (
          <button
            key={star}
            type="button"
            aria-pressed={star <= rated}
            onMouseEnter={() => setHovered(star)}
            onMouseLeave={() => setHovered(null)}
            onClick={() => onChange(star === rated ? 0 : star)}
            title={`${star} star${star !== 1 ? 's' : ''}`}
            className={cn(
              'inline-flex size-8 items-center justify-center rounded-md transition-colors',
              active ? 'text-warning' : 'text-border-strong hover:text-warning/60',
            )}
          >
            <Star
              className="size-3.5"
              fill={active ? 'currentColor' : 'none'}
              strokeWidth={active ? 0 : 1.5}
            />
          </button>
        );
      })}
    </div>
  );
}

/* ─── BookHighlights ────────────────────────────────────────────── */

function BookHighlights({
  bookId,
  bookTitle,
  quotes,
}: {
  bookId: string;
  bookTitle: string;
  quotes: Quote[];
}) {
  const [expanded, setExpanded] = useState(false);
  const bookQuotes = quotes.filter((q) => q.bookId === bookId);

  if (bookQuotes.length === 0) return null;

  return (
    <div className="hairline border-t pt-2.5">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex items-center gap-1.5 text-left"
      >
        <span className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
          {bookQuotes.length} highlight{bookQuotes.length !== 1 ? 's' : ''}
        </span>
        {/* Every book card has this toggle, so name the book it expands. */}
        <span className="sr-only"> from {bookTitle}</span>
        {expanded ? (
          <ChevronUp className="text-subtle-foreground size-3" aria-hidden />
        ) : (
          <ChevronDown className="text-subtle-foreground size-3" aria-hidden />
        )}
      </button>

      {expanded && (
        <ul className="mt-2 flex flex-col gap-2">
          {bookQuotes.map((q) => (
            <li key={q.id} className="bg-bg-sunken rounded-md px-3 py-2">
              <p className="text-foreground text-[13px] leading-snug wrap-anywhere whitespace-pre-wrap italic">
                &ldquo;{q.text}&rdquo;
              </p>
              {q.author && (
                <p className="text-subtle-foreground mt-1 font-mono text-[10px]">- {q.author}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ─── BookCard ──────────────────────────────────────────────────── */

interface BookCardProps {
  book: Book;
  quotes: Quote[];
  removalFocus?: RemovalFocus;
  moveFocus?: FollowFocus;
}

export function BookCard({ book, quotes, removalFocus, moveFocus }: BookCardProps) {
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  // The form replaces the card's content, the Edit button included.
  const editButtonRef = useReturnFocus<HTMLButtonElement>(editing);
  const [error, setError] = useState<string | null>(null);
  const dateLabel = bookDateLabel(book, useToday());

  // A rejected write used to escape unhandled, and the control snapped back
  // with nothing said.
  async function save(patch: Partial<Book>) {
    setError(null);
    try {
      await updateBook(book.id, patch);
    } catch (err) {
      moveFocus?.forget();
      setError(saveErrorMessage('Could not save this change.', err));
    }
  }

  async function handleRating(rating: number) {
    await save({ rating });
  }

  async function handleStatus(status: BookStatus, select: HTMLSelectElement) {
    // A new status files the book under another heading, which remounts the
    // card and drops focus from this select unless it is followed there.
    moveFocus?.follow(select);
    const patch: Partial<Book> = { status };
    if (status === 'reading' && !book.startedAt) {
      patch.startedAt = new Date().toISOString();
    }
    if (status === 'finished' && !book.finishedAt) {
      patch.finishedAt = new Date().toISOString();
    }
    // A book being read again, or put back on the list, is not finished. The
    // old date stayed on it, so finishing it a second time kept the first
    // date, and a book marked finished with no start date could not go back
    // to reading at all: it would have started after it finished.
    if ((status === 'reading' || status === 'want') && book.finishedAt) {
      patch.finishedAt = undefined;
    }
    await save(patch);
  }

  async function handleDelete(event: React.MouseEvent<HTMLButtonElement>) {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    // Rejections from the delete were left unhandled, unlike every other
    // write on this card, so a failed delete looked like a button that did
    // nothing.
    setError(null);
    // A deleted book leaves the list and takes the focused button with it.
    removalFocus?.remember(event.currentTarget);
    try {
      await deleteBook(book.id);
    } catch (err) {
      removalFocus?.forget();
      setConfirming(false);
      setError(saveErrorMessage('Could not delete this book.', err));
    }
  }

  if (editing) {
    return (
      <li>
        <BookForm
          book={book}
          onSaved={() => setEditing(false)}
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }

  return (
    <li className="surface-flat group hover:border-border-strong relative flex gap-3 px-4 py-3 transition-all hover:shadow-[0_4px_18px_-12px_rgba(0,0,0,0.35)]">
      {/* Cover placeholder */}
      <div
        className="bg-primary-soft mt-0.5 flex h-16 w-11 shrink-0 flex-col items-center justify-center overflow-hidden rounded-[6px]"
        aria-hidden
      >
        {book.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={book.coverUrl}
            alt=""
            referrerPolicy="no-referrer"
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
          />
        ) : (
          <BookOpen className="text-primary size-4" />
        )}
      </div>

      {/* Main content */}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {/* A book has no page of its own, so a cut title was lost. */}
            <p className="text-[14px] leading-snug font-medium wrap-anywhere">{book.title}</p>
            {book.author && (
              <p className="text-muted-foreground mt-0.5 text-[12px]">{book.author}</p>
            )}
            {dateLabel ? (
              <p className="text-subtle-foreground mt-0.5 font-mono text-[10px]">{dateLabel}</p>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              ref={editButtonRef}
              type="button"
              onClick={() => setEditing(true)}
              aria-label={`Edit book: ${book.title}`}
              title="Edit book"
              className="text-muted-foreground hover:text-foreground inline-flex size-9 items-center justify-center rounded-md transition-colors sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100"
            >
              <Pencil className="size-3.5" aria-hidden />
            </button>
            <button
              type="button"
              onClick={handleDelete}
              onBlur={() => setConfirming(false)}
              data-removal-focus
              title={confirming ? 'Click again to confirm' : 'Delete book'}
              aria-label={
                confirming
                  ? `Delete book: ${book.title}. Activate again to confirm`
                  : `Delete book: ${book.title}`
              }
              className={cn(
                'inline-flex size-9 shrink-0 items-center justify-center rounded-md transition-colors sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100',
                confirming
                  ? 'bg-destructive text-destructive-foreground'
                  : 'text-muted-foreground hover:text-destructive',
              )}
            >
              <Trash2 className="size-3.5" aria-hidden />
            </button>
          </div>
        </div>

        {/* Rating + status change */}
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <StarRating label={`Rating: ${book.title}`} value={book.rating} onChange={handleRating} />
          <select
            className="border-border bg-input text-foreground h-9 rounded-md border px-2 font-mono text-[10px] tracking-[0.12em] uppercase focus:outline-none"
            aria-label={`Reading status: ${book.title}`}
            // The list files a status this build does not know under "Want
            // to read"; bound to the raw value, the picker showed "Reading",
            // and choosing Reading fired no change.
            value={knownValue(book.status, STATUS_ORDER, 'want')}
            onChange={(e) => handleStatus(e.target.value as BookStatus, e.currentTarget)}
            data-follow-focus={`${book.id}-status`}
          >
            {STATUS_ORDER.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
        {error ? (
          <p role="alert" className="text-destructive mt-1 text-xs">
            {error}
          </p>
        ) : null}

        {/* Highlights */}
        <div className="mt-2">
          <BookHighlights bookId={book.id} bookTitle={book.title} quotes={quotes} />
        </div>
      </div>
    </li>
  );
}

/* ─── StatusGroup ───────────────────────────────────────────────── */

interface StatusGroupProps {
  status: BookStatus;
  books: Book[];
  quotes: Quote[];
  removalFocus: RemovalFocus;
  moveFocus: FollowFocus;
}

function StatusGroup({ status, books, quotes, removalFocus, moveFocus }: StatusGroupProps) {
  if (books.length === 0) return null;

  return (
    <section className="grid gap-2">
      <div className="flex items-center gap-3">
        <h2 className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
          {STATUS_LABELS[status]}
        </h2>
        <div className="hairline flex-1 border-t" aria-hidden />
        <div className="text-subtle-foreground font-mono text-[10px] tabular-nums">
          <span aria-hidden>{books.length}</span>
          <span className="sr-only">{countLabel(books.length, 'book')}</span>
        </div>
      </div>
      <ul className="flex flex-col gap-2">
        {books.map((book) => (
          <BookCard
            key={book.id}
            book={book}
            quotes={quotes}
            removalFocus={removalFocus}
            moveFocus={moveFocus}
          />
        ))}
      </ul>
    </section>
  );
}

/* ─── BooksView (main export) ───────────────────────────────────── */

export function BooksView() {
  const [query, setQuery] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const addButtonRef = useReturnFocus<HTMLButtonElement>(formOpen);

  const data = useLiveQuery(async () => {
    const db = getDb();
    const [allBooks, allQuotes] = await Promise.all([db.books.toArray(), db.quotes.toArray()]);
    const books = allBooks.filter((b) => !b.deletedAt).sort(compareBookRecency);
    const quotes = allQuotes.filter((q) => !q.deletedAt);
    return { books, quotes };
  });
  const { containerRef, remember, forget } = useRemovalFocus<HTMLDivElement>(data?.books);
  const {
    containerRef: moveFocusRef,
    follow,
    forget: forgetMove,
  } = useFollowFocus<HTMLDivElement>(data?.books);

  if (data === undefined) {
    return (
      <LoadingStatus label="Loading books">
        <BooksSkeleton />
      </LoadingStatus>
    );
  }

  const { books, quotes } = data;
  const shownBooks = books.filter((book) =>
    matchesLibrarySearch(query, [book.title, book.author, book.summary]),
  );

  const grouped = STATUS_ORDER.reduce<Record<BookStatus, Book[]>>(
    (acc, status) => {
      acc[status] = shownBooks.filter((b) => knownValue(b.status, STATUS_ORDER, 'want') === status);
      return acc;
    },
    { want: [], reading: [], finished: [], abandoned: [] },
  );

  return (
    <div ref={containerRef} tabIndex={-1} className="flex flex-col gap-6">
      {/* Add button / form */}
      {formOpen ? (
        <BookForm
          onSaved={() => {
            setFormOpen(false);
            // A search left on would hide the new book.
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
          Add a book to your reading list
        </button>
      )}

      {/* Empty state */}
      {books.length === 0 && !formOpen && (
        <div className="surface flex min-h-52 flex-col items-center justify-center gap-3 p-10 text-center">
          <div className="text-subtle-foreground font-mono text-[10px] tracking-[0.22em] uppercase">
            Books
          </div>
          <h2 className="text-xl font-semibold tracking-tight">A clean slate.</h2>
          <p className="text-muted-foreground max-w-sm text-sm">
            Track what you&apos;re reading, rate finished books, and collect highlights alongside
            each one.
          </p>
        </div>
      )}

      {books.length > 0 ? (
        <LibrarySearch
          noun="books"
          query={query}
          onQueryChange={setQuery}
          matches={shownBooks.length}
        />
      ) : null}

      {/* Grouped by status */}
      {books.length > 0 && (
        <div ref={moveFocusRef} className="flex flex-col gap-6">
          {STATUS_ORDER.map((status) => (
            <StatusGroup
              key={status}
              status={status}
              books={grouped[status]}
              quotes={quotes}
              removalFocus={{ remember, forget }}
              moveFocus={{ follow, forget: forgetMove }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/* ─── Skeleton ─────────────────────────────────────────────────── */

function BooksSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      {['Reading', 'Want to Read'].map((label) => (
        <section key={label} className="grid gap-2">
          <div className="flex items-center gap-3">
            <div className="bg-border h-3 w-20 animate-pulse rounded" />
            <div className="hairline flex-1 border-t" />
          </div>
          <ul className="flex flex-col gap-2">
            {Array.from({ length: label === 'Reading' ? 1 : 2 }).map((_, i) => (
              <li
                key={i}
                aria-hidden
                className="surface-flat h-20 animate-pulse"
                style={{ animationDelay: `${i * 80}ms` }}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
