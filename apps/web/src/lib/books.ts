'use client';

import { getDb, localDay } from '@ops-dashboard/core';
import type { Book, BookStatus } from '@ops-dashboard/core';
import { shortDayLabel } from './calendar-label';
import { newRecord, patchRecord, putRecord, softDeleteRecord } from './records';
import { normalizeStringList } from './string-list';
import { compareCreatedAtRecency } from './recency';

/**
 * Number of filled stars for a stored rating.
 *
 * `updateBook` only accepts an integer from 1 to 5 (or undefined), but synced
 * rows reach Dexie through `fromRow`, which casts without validating. An
 * out-of-range or non-integer rating would otherwise fill a nonsensical number
 * of stars and, more importantly, misreport the control's pressed state to
 * assistive technology.
 */
export function bookRatingStars(rating: number | undefined): number {
  return Number.isInteger(rating) && rating! >= 1 && rating! <= 5 ? rating! : 0;
}

/**
 * When a book was started or finished, or undefined when there is nothing to
 * say. Moving a book to Reading or Finished records the day, but no screen
 * showed it.
 */
export function bookDateLabel(
  book: Pick<Book, 'status' | 'startedAt' | 'finishedAt'>,
  today: string,
): string | undefined {
  const started = localDay(book.startedAt);
  const finished = localDay(book.finishedAt);
  if (book.status === 'finished' && finished) return `Finished ${shortDayLabel(finished, today)}`;
  if (book.status === 'reading' && started) return `Started ${shortDayLabel(started, today)}`;
  return undefined;
}

const BOOK_STATUSES = new Set<BookStatus>(['want', 'reading', 'finished', 'abandoned']);
const MAX_BOOK_TITLE_LENGTH = 500;
const MAX_BOOK_AUTHOR_LENGTH = 500;
const MAX_BOOK_COVER_URL_LENGTH = 2_048;
const MAX_BOOK_FORMAT_LENGTH = 100;
const MAX_BOOK_ISBN_LENGTH = 64;
const MAX_BOOK_SUMMARY_LENGTH = 50_000;

export const compareBookRecency = compareCreatedAtRecency;

function normalizeBookPatch(patch: Partial<Book>): Partial<Book> {
  const normalized = { ...patch };
  if (Object.hasOwn(normalized, 'title')) {
    if (typeof normalized.title !== 'string') throw new Error('Book title is required.');
    normalized.title = normalized.title.trim();
    if (!normalized.title) throw new Error('Book title is required.');
    if (Array.from(normalized.title).length > MAX_BOOK_TITLE_LENGTH) {
      throw new Error('Book title must contain at most 500 characters.');
    }
  }
  if (Object.hasOwn(normalized, 'status') && !BOOK_STATUSES.has(normalized.status!)) {
    throw new Error('Book status must be valid.');
  }
  if (Object.hasOwn(normalized, 'rating')) {
    if (normalized.rating === 0) normalized.rating = undefined;
    if (
      normalized.rating !== undefined &&
      (!Number.isInteger(normalized.rating) || normalized.rating < 1 || normalized.rating > 5)
    ) {
      throw new Error('Book rating must be an integer from 1 to 5.');
    }
  }
  for (const key of ['startedAt', 'finishedAt'] as const) {
    const value = normalized[key];
    if (
      value !== undefined &&
      (typeof value !== 'string' || !value.trim() || !Number.isFinite(Date.parse(value)))
    ) {
      throw new Error(`Book ${key} must be a valid date.`);
    }
    if (value !== undefined) normalized[key] = new Date(Date.parse(value)).toISOString();
  }
  for (const [key, limit, label] of [
    ['author', MAX_BOOK_AUTHOR_LENGTH, 'Book author'],
    ['coverUrl', MAX_BOOK_COVER_URL_LENGTH, 'Book cover URL'],
    ['format', MAX_BOOK_FORMAT_LENGTH, 'Book format'],
    ['isbn', MAX_BOOK_ISBN_LENGTH, 'Book ISBN'],
    ['summary', MAX_BOOK_SUMMARY_LENGTH, 'Book summary'],
  ] as const) {
    if (normalized[key] !== undefined) {
      if (typeof normalized[key] !== 'string') throw new Error('Book metadata must be valid.');
      normalized[key] = normalized[key].trim() || undefined;
      if (normalized[key] && Array.from(normalized[key]).length > limit) {
        throw new Error(`${label} must contain at most ${limit} characters.`);
      }
    }
  }
  if (Object.hasOwn(normalized, 'tags')) {
    normalized.tags = normalizeStringList(normalized.tags, 'Book tags must be valid.', {
      caseInsensitive: true,
      maxItems: 50,
      maxItemLength: 64,
    });
  }
  return normalized;
}

export function createBook(input: {
  title: string;
  author?: string;
  status?: BookStatus;
  coverUrl?: string;
  isbn?: string;
}): Promise<Book> {
  const fields = normalizeBookPatch({
    title: input.title,
    author: input.author,
    status: input.status ?? 'want',
    coverUrl: input.coverUrl,
    isbn: input.isbn,
  });

  // Match the card's status control, which stamps the day a book moves to
  // reading or finished. A book added straight into either group had no date,
  // so its synced and exported record said it was never started or finished.
  const now = new Date().toISOString();
  return putRecord(
    'books',
    newRecord<Book>({
      title: fields.title!,
      ...(fields.author ? { author: fields.author } : {}),
      status: fields.status!,
      ...(fields.status === 'reading' ? { startedAt: now } : {}),
      ...(fields.status === 'finished' ? { finishedAt: now } : {}),
      ...(fields.coverUrl ? { coverUrl: fields.coverUrl } : {}),
      ...(fields.isbn ? { isbn: fields.isbn } : {}),
      tags: [],
    }),
  );
}

function assertReadingTimeline(book: Pick<Book, 'startedAt' | 'finishedAt'>): void {
  if (
    book.startedAt &&
    book.finishedAt &&
    Date.parse(book.finishedAt) < Date.parse(book.startedAt)
  ) {
    throw new Error('Book finish date must not precede its start date.');
  }
}

export function updateBook(id: string, patch: Partial<Book>) {
  const fields = normalizeBookPatch(patch);
  const changesStart = Object.hasOwn(fields, 'startedAt');
  const changesFinish = Object.hasOwn(fields, 'finishedAt');
  if (!changesStart && !changesFinish) return patchRecord<Book>('books', id, fields);
  if (changesStart && changesFinish) {
    assertReadingTimeline(fields);
    return patchRecord<Book>('books', id, fields);
  }
  return updateBookTimeline(id, fields);
}

async function updateBookTimeline(id: string, fields: Partial<Book>) {
  const existing = await getDb().books.get(id);
  if (!existing || existing.deletedAt) return null;
  assertReadingTimeline({ ...existing, ...fields });
  return patchRecord<Book>('books', id, fields);
}

export const deleteBook = (id: string) => softDeleteRecord<Book>('books', id);
