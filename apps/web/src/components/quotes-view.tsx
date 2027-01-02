'use client';

import { useId, useState } from 'react';
import { useReturnFocus } from '@/lib/use-return-focus';
import { useLiveQuery } from 'dexie-react-hooks';
import { useRemovalFocus, type RemovalFocus } from '@/lib/use-removal-focus';
import {
  ChevronDown,
  ChevronUp,
  MessageSquarePlus,
  Pencil,
  Plus,
  Star,
  Trash2,
} from 'lucide-react';
import { getDb } from '@ops-dashboard/core';
import type { Book, Quote, QuoteSourceType } from '@ops-dashboard/core';
import {
  compareQuoteRecency,
  createQuote,
  updateQuote,
  deleteQuote,
  makeThought,
  safeQuoteTags,
  safeQuoteThoughts,
} from '@/lib/quotes';
import { cn } from '@ops-dashboard/ui';
import { isComposingKeyEvent } from '@/lib/hotkeys';
import { compareText } from '@/lib/compare-text';
import { excerpt } from '@/lib/excerpt';
import { knownValue } from '@/lib/known-value';
import { saveErrorMessage } from '@/lib/save-error';
import { parseTagInput } from '@/lib/string-list';
import { LoadingStatus } from '@/components/loading-status';
import { LibrarySearch } from '@/components/library-search';
import { matchesLibrarySearch } from '@/lib/library-search';

/* ─── Constants ────────────────────────────────────────────────── */

const SOURCE_TYPE_LABELS: Record<QuoteSourceType, string> = {
  book: 'Book',
  article: 'Article',
  podcast: 'Podcast',
  conversation: 'Conversation',
  other: 'Other',
};

const SOURCE_TYPES: QuoteSourceType[] = ['book', 'article', 'podcast', 'conversation', 'other'];

/* ─── Create Form ──────────────────────────────────────────────── */

interface QuoteFormProps {
  /** The quote to edit. Without one the form creates a quote. */
  quote?: Quote;
  /** Books a quote can be filed under, so it shows among that book's highlights. */
  books?: Book[];
  onSaved: () => void;
  onCancel: () => void;
}

export function QuoteForm({ quote, books = [], onSaved, onCancel }: QuoteFormProps) {
  const titleId = useId();
  // The fields as they were when the form opened, to tell what was edited here
  // from what changed on another device in the meantime.
  const [opened] = useState({
    text: quote?.text ?? '',
    author: quote?.author ?? '',
    source: quote?.source ?? '',
    sourceType: knownValue<QuoteSourceType | ''>(quote?.sourceType, SOURCE_TYPES, ''),
    bookId: quote?.bookId ?? '',
    tagsRaw: safeQuoteTags(quote?.tags).join(', '),
  });
  const [text, setText] = useState(opened.text);
  const [author, setAuthor] = useState(opened.author);
  const [source, setSource] = useState(opened.source);
  const [sourceType, setSourceType] = useState(opened.sourceType);
  const [bookId, setBookId] = useState(opened.bookId);
  const [tagsRaw, setTagsRaw] = useState(opened.tagsRaw);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function chooseBook(id: string) {
    setBookId(id);
    const book = books.find((candidate) => candidate.id === id);
    if (!book) return;
    // Fill in what the book already says, but never over something typed.
    if (!source.trim()) setSource(book.title);
    if (!author.trim() && book.author) setAuthor(book.author);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const tags = parseTagInput(tagsRaw);
      // The picker is only on screen for a book quote.
      const chosenBookId = sourceType === 'book' && bookId ? bookId : undefined;
      if (quote) {
        await updateQuote(quote.id, {
          ...(text !== opened.text ? { text: text.trim() } : {}),
          ...(author !== opened.author ? { author: author.trim() || undefined } : {}),
          ...(source !== opened.source ? { source: source.trim() || undefined } : {}),
          ...(sourceType !== opened.sourceType ? { sourceType: sourceType || undefined } : {}),
          // A quote that is no longer from a book leaves that book's highlights.
          ...(sourceType !== opened.sourceType || bookId !== opened.bookId
            ? { bookId: chosenBookId }
            : {}),
          ...(tagsRaw !== opened.tagsRaw ? { tags } : {}),
        });
      } else {
        await createQuote({
          text: text.trim(),
          ...(author.trim() ? { author: author.trim() } : {}),
          ...(source.trim() ? { source: source.trim() } : {}),
          ...(sourceType ? { sourceType } : {}),
          ...(chosenBookId ? { bookId: chosenBookId } : {}),
          tags,
        });
      }
      onSaved();
    } catch (err) {
      setError(saveErrorMessage('Could not save this quote. Your draft is still here.', err));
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
        {quote ? 'Edit Quote' : 'New Quote'}
      </div>
      <textarea
        className="input min-h-[90px] resize-y"
        placeholder="Quote text…"
        aria-label="Quote text"
        autoFocus
        required
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <input
          className="input"
          placeholder="Author (optional)"
          aria-label="Quote author"
          value={author}
          onChange={(e) => setAuthor(e.target.value)}
        />
        <input
          className="input"
          placeholder="Source title (optional)"
          aria-label="Quote source"
          value={source}
          onChange={(e) => setSource(e.target.value)}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <select
          className="input"
          aria-label="Quote source type"
          value={sourceType}
          onChange={(e) => setSourceType(e.target.value as QuoteSourceType | '')}
        >
          <option value="">Source type (optional)</option>
          {SOURCE_TYPES.map((st) => (
            <option key={st} value={st}>
              {SOURCE_TYPE_LABELS[st]}
            </option>
          ))}
        </select>
        <input
          className="input"
          placeholder="Tags - comma separated (optional)"
          aria-label="Quote tags"
          value={tagsRaw}
          onChange={(e) => setTagsRaw(e.target.value)}
        />
      </div>
      {sourceType === 'book' && books.length > 0 ? (
        <select
          className="input"
          aria-label="Quote book"
          value={bookId}
          onChange={(e) => chooseBook(e.target.value)}
        >
          <option value="">Not from a book on my list</option>
          {books.map((book) => (
            <option key={book.id} value={book.id}>
              {book.title}
            </option>
          ))}
        </select>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving || !text.trim()}
          className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save Quote'}
        </button>
      </div>
    </form>
  );
}

/* ─── AddThoughtInput ──────────────────────────────────────────── */

interface AddThoughtInputProps {
  quote: Quote;
  onDone: () => void;
}

export function AddThoughtInput({ quote, onDone }: AddThoughtInputProps) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const newThought = makeThought(text.trim());
      await updateQuote(quote.id, { thoughts: [...safeQuoteThoughts(quote.thoughts), newThought] });
      setText('');
      onDone();
    } catch (err) {
      setError(saveErrorMessage('Could not add this thought. Your text is still here.', err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-2 pt-1">
      <input
        autoFocus
        className="input flex-1"
        placeholder="Add a thought…"
        aria-label="Quote thought"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (isComposingKeyEvent(e)) return;
          if (e.key === 'Escape') onDone();
        }}
      />
      <button
        type="submit"
        disabled={saving || !text.trim()}
        className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-50"
      >
        {saving ? '…' : 'Add'}
      </button>
      <button
        type="button"
        onClick={onDone}
        aria-label="Cancel thought"
        className="text-muted-foreground hover:text-foreground inline-flex size-7 items-center justify-center rounded-md transition-colors"
      >
        <span aria-hidden>×</span>
      </button>
      {error ? (
        <p role="alert" className="text-destructive basis-full text-xs">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/* ─── QuoteCard ────────────────────────────────────────────────── */

export function QuoteCard({
  quote,
  books,
  removalFocus,
}: {
  quote: Quote;
  books?: Book[];
  removalFocus?: RemovalFocus;
}) {
  const [editing, setEditing] = useState(false);
  // The form replaces the card's content, the Edit button included.
  const editButtonRef = useReturnFocus<HTMLButtonElement>(editing);
  const [thoughtsExpanded, setThoughtsExpanded] = useState(false);
  const [addingThought, setAddingThought] = useState(false);
  // Adding or cancelling a thought unmounts its form with the focus in it.
  const thoughtButtonRef = useReturnFocus<HTMLButtonElement>(addingThought);
  const [confirming, setConfirming] = useState(false);
  const thoughts = safeQuoteThoughts(quote.thoughts);
  const tags = safeQuoteTags(quote.tags);

  // A rejected favorite, delete, or thought removal used to escape as an
  // unhandled rejection, so the button looked like it did nothing.
  const [error, setError] = useState<string | null>(null);

  async function handleFavorite() {
    setError(null);
    try {
      await updateQuote(quote.id, { favorite: !quote.favorite });
    } catch (err) {
      setError(saveErrorMessage('Could not change the favorite on this quote.', err));
    }
  }

  async function handleDelete(event: React.MouseEvent<HTMLButtonElement>) {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setError(null);
    // A deleted quote leaves the list and takes the focused button with it.
    removalFocus?.remember(event.currentTarget);
    try {
      await deleteQuote(quote.id);
    } catch (err) {
      removalFocus?.forget();
      setConfirming(false);
      setError(saveErrorMessage('Could not delete this quote.', err));
    }
  }

  // Removing a thought takes a second activation, as deleting the quote
  // does: a thought is the user's own writing and nothing restores it.
  const [confirmingThoughtId, setConfirmingThoughtId] = useState<string | null>(null);
  // A removed thought takes its focused button with it, so focus moves to the
  // next thought's Remove button, or to the card once none are left.
  const {
    containerRef: cardRef,
    remember: rememberThought,
    forget: forgetThought,
  } = useRemovalFocus<HTMLLIElement>(quote.thoughts);

  async function handleDeleteThought(
    event: React.MouseEvent<HTMLButtonElement>,
    thoughtId: string,
  ) {
    if (confirmingThoughtId !== thoughtId) {
      setConfirmingThoughtId(thoughtId);
      return;
    }
    setConfirmingThoughtId(null);
    setError(null);
    const remaining = thoughts.filter((t) => t.id !== thoughtId);
    rememberThought(event.currentTarget);
    try {
      await updateQuote(quote.id, { thoughts: remaining });
    } catch (err) {
      forgetThought();
      setError(saveErrorMessage('Could not remove this thought.', err));
    }
  }

  const hasThoughts = thoughts.length > 0;
  const thoughtsHidden = hasThoughts && !thoughtsExpanded;
  // A quote can run to 8000 characters. The row controls name the quote
  // they act on, so use a short excerpt instead of making a screen reader
  // read the whole quote before each button.
  const quoteName = excerpt(quote.text, 60);

  if (editing) {
    return (
      <li>
        <QuoteForm
          quote={quote}
          books={books}
          onSaved={() => setEditing(false)}
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }

  return (
    <li
      ref={cardRef}
      tabIndex={-1}
      className="surface-flat group hover:border-border-strong relative flex flex-col gap-2.5 px-4 py-3 transition-all hover:shadow-[0_4px_18px_-12px_rgba(0,0,0,0.35)]"
    >
      {/* Quote text */}
      <blockquote className="text-foreground text-sm leading-relaxed whitespace-pre-wrap">
        &ldquo;{quote.text}&rdquo;
      </blockquote>

      {/* Attribution row */}
      <div className="flex flex-wrap items-center gap-2">
        {(quote.author || quote.source) && (
          <span className="text-muted-foreground font-mono text-[11px]">
            {quote.author ? `- ${quote.author}` : ''}
            {quote.author && quote.source ? ', ' : ''}
            {quote.source && <span className="italic">{quote.source}</span>}
          </span>
        )}
        {/* Synced rows are not validated, so the stored type can be one this
            build does not know. Its label lookup came back empty and left a
            blank pill on the card. */}
        {typeof quote.sourceType === 'string' &&
          Object.hasOwn(SOURCE_TYPE_LABELS, quote.sourceType) && (
            <span className="bg-accent text-accent-foreground rounded-full px-2 py-0.5 font-mono text-[10px] tracking-[0.12em] uppercase">
              {SOURCE_TYPE_LABELS[quote.sourceType]}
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

      {/* Thoughts section */}
      {(hasThoughts || addingThought || thoughtsExpanded) && (
        <div className="hairline border-t pt-2.5">
          {hasThoughts && (
            <button
              type="button"
              onClick={() => setThoughtsExpanded((v) => !v)}
              aria-expanded={thoughtsExpanded}
              className="flex items-center gap-1.5 text-left"
            >
              <span className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
                Thoughts ({thoughts.length})
              </span>
              {/* Every card has these controls, so name the quote they act on. */}
              <span className="sr-only"> on {quoteName}</span>
              {thoughtsExpanded ? (
                <ChevronUp className="text-subtle-foreground size-3" aria-hidden />
              ) : (
                <ChevronDown className="text-subtle-foreground size-3" aria-hidden />
              )}
            </button>
          )}

          {thoughtsExpanded && (
            <ul className="mt-2 flex flex-col gap-1.5">
              {thoughts.map((thought) => (
                <li
                  key={thought.id}
                  className="group/thought flex items-start justify-between gap-2"
                >
                  <p className="text-muted-foreground min-w-0 flex-1 text-[13px] leading-snug wrap-anywhere whitespace-pre-wrap">
                    {thought.text}
                  </p>
                  <button
                    type="button"
                    onClick={(event) => handleDeleteThought(event, thought.id)}
                    onBlur={() => setConfirmingThoughtId(null)}
                    data-removal-focus="thought"
                    className={cn(
                      'mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded transition-colors',
                      confirmingThoughtId === thought.id
                        ? 'bg-destructive text-destructive-foreground opacity-100'
                        : 'text-subtle-foreground hover:text-destructive opacity-100 sm:opacity-0 sm:group-focus-within/thought:opacity-100 sm:group-hover/thought:opacity-100',
                    )}
                    title={
                      confirmingThoughtId === thought.id
                        ? 'Click again to confirm'
                        : 'Remove thought'
                    }
                    // A thought can run to 2000 characters, and a screen reader
                    // reads the whole name before the role.
                    aria-label={`${confirmingThoughtId === thought.id ? 'Confirm remove' : 'Remove'} thought: ${excerpt(thought.text, 60)}`}
                  >
                    <Trash2 className="size-3" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {addingThought && (
            <AddThoughtInput
              quote={quote}
              onDone={() => {
                setAddingThought(false);
                setThoughtsExpanded(true);
              }}
            />
          )}
        </div>
      )}

      {/* Action row */}
      <div className="flex items-center justify-between">
        <button
          ref={thoughtButtonRef}
          type="button"
          // "See thoughts" also opened the add form, and with that form
          // already open it closed the form and showed no thoughts.
          onClick={() => {
            if (thoughtsHidden) setThoughtsExpanded(true);
            else setAddingThought((v) => !v);
          }}
          aria-expanded={thoughtsHidden ? false : addingThought}
          className="text-subtle-foreground hover:text-primary inline-flex items-center gap-1.5 text-[12px] transition-colors"
        >
          <MessageSquarePlus className="size-3.5" aria-hidden />
          {thoughtsHidden ? 'See thoughts' : 'Add thought'}
          <span className="sr-only"> on {quoteName}</span>
        </button>

        <div className="flex items-center gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
          <button
            ref={editButtonRef}
            type="button"
            onClick={() => setEditing(true)}
            aria-label={`Edit quote: ${quoteName}`}
            title="Edit quote"
            className="text-muted-foreground hover:text-foreground inline-flex size-7 items-center justify-center rounded-md transition-colors"
          >
            <Pencil className="size-3.5" aria-hidden />
          </button>
          <button
            type="button"
            onClick={handleFavorite}
            title={quote.favorite ? 'Unfavorite' : 'Favorite'}
            // A new quote has no favorite value, and an undefined one left the
            // state off, so this did not read as a toggle until it was used.
            aria-pressed={Boolean(quote.favorite)}
            aria-label={`Favourite quote: ${quoteName}`}
            className={cn(
              'inline-flex size-7 items-center justify-center rounded-md transition-colors',
              quote.favorite ? 'text-warning' : 'text-muted-foreground hover:text-warning',
            )}
          >
            <Star className="size-3.5" fill={quote.favorite ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            onClick={handleDelete}
            onBlur={() => setConfirming(false)}
            data-removal-focus="quote"
            title={confirming ? 'Click again to confirm' : 'Delete quote'}
            aria-label={
              confirming
                ? `Delete quote: ${quoteName}. Activate again to confirm`
                : `Delete quote: ${quoteName}`
            }
            className={cn(
              'inline-flex size-7 items-center justify-center rounded-md transition-colors',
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
    </li>
  );
}

/* ─── QuotesView (main export) ─────────────────────────────────── */

export function QuotesView() {
  const [query, setQuery] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const addButtonRef = useReturnFocus<HTMLButtonElement>(formOpen);

  const quotes = useLiveQuery(async () => {
    const db = getDb();
    const all = await db.quotes.toArray();
    return all
      .filter((q) => !q.deletedAt)
      .sort((a, b) => {
        // Favorites first, then newest
        if (a.favorite && !b.favorite) return -1;
        if (!a.favorite && b.favorite) return 1;
        return compareQuoteRecency(a, b);
      });
  });
  const books = useLiveQuery(async () =>
    (await getDb().books.toArray())
      .filter((book) => !book.deletedAt)
      .sort((a, b) => compareText(a.title, b.title)),
  );
  const { containerRef, remember, forget } = useRemovalFocus<HTMLDivElement>(quotes);

  if (quotes === undefined) {
    return (
      <LoadingStatus label="Loading quotes">
        <QuotesSkeleton />
      </LoadingStatus>
    );
  }

  const shownQuotes = quotes.filter((quote) =>
    matchesLibrarySearch(query, [
      quote.text,
      quote.author,
      quote.source,
      ...safeQuoteThoughts(quote.thoughts).map((thought) => thought.text),
      ...safeQuoteTags(quote.tags),
    ]),
  );

  return (
    <div ref={containerRef} tabIndex={-1} className="flex flex-col gap-4">
      {/* Add button / form */}
      {formOpen ? (
        <QuoteForm
          books={books}
          onSaved={() => {
            setFormOpen(false);
            // A search left on would hide the new quote.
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
            'border-border text-muted-foreground flex items-center gap-2 rounded-[14px] border border-dashed px-4 py-4 text-sm transition-colors',
            'hover:border-primary hover:bg-primary-soft hover:text-primary',
          )}
        >
          <Plus className="size-4" />
          Save a quote - from books, articles, podcasts, or conversations
        </button>
      )}

      {/* Empty state */}
      {quotes.length === 0 && !formOpen && (
        <div className="surface flex min-h-52 flex-col items-center justify-center gap-3 p-10 text-center">
          <div className="text-subtle-foreground font-mono text-[10px] tracking-[0.22em] uppercase">
            Quotes
          </div>
          <h2 className="text-xl font-semibold tracking-tight">A clean slate.</h2>
          <p className="text-muted-foreground max-w-sm text-sm">
            Collect the words that move you. Star favorites and attach your own thoughts to any
            quote.
          </p>
        </div>
      )}

      {quotes.length > 0 ? (
        <LibrarySearch
          noun="quotes"
          query={query}
          onQueryChange={setQuery}
          matches={shownQuotes.length}
        />
      ) : null}

      {/* Quotes list */}
      {quotes.length > 0 && (
        <ul className="flex flex-col gap-2">
          {shownQuotes.map((quote) => (
            <QuoteCard
              key={quote.id}
              quote={quote}
              books={books}
              removalFocus={{ remember, forget }}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/* ─── Skeleton ─────────────────────────────────────────────────── */

function QuotesSkeleton() {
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
