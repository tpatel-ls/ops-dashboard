'use client';

import { format, parseISO } from 'date-fns';
import { localDay, todayIso } from '@ops-dashboard/core';
import type { JournalEntry } from '@ops-dashboard/core';
import { newRecord, patchRecord, putRecord, softDeleteRecord } from './records';
import { normalizeStringList } from './string-list';
import { compareText } from './compare-text';

const JOURNAL_SOURCES = new Set<NonNullable<JournalEntry['source']>>(['voice', 'text', 'upload']);
const MAX_JOURNAL_BODY_LENGTH = 50_000;
const MAX_JOURNAL_TITLE_LENGTH = 500;
const MAX_JOURNAL_MOOD_LENGTH = 100;
const MAX_JOURNAL_TAGS = 50;
const MAX_JOURNAL_TAG_LENGTH = 64;

export function safeJournalTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const tag of value.slice(0, MAX_JOURNAL_TAGS)) {
    if (typeof tag !== 'string') continue;
    const normalized = tag.trim();
    const key = normalized.normalize('NFKC').toLocaleLowerCase('en-US');
    if (!normalized || Array.from(normalized).length > MAX_JOURNAL_TAG_LENGTH || seen.has(key)) {
      continue;
    }
    seen.add(key);
    tags.push(normalized);
  }
  return tags;
}

/**
 * Human label for a journal entry's calendar day.
 *
 * `date` is meant to be a local `YYYY-MM-DD`, but sync writes rows into Dexie
 * without validating them, and date-fns `format` throws `RangeError` on the
 * Invalid Date a bad value produces. Confirming the value is a real calendar
 * day first makes the `parseISO` below total. A synced timestamp is shown as
 * the local day it resolves to, the day `journalEntriesBetween` files it under.
 * Anything else falls back to the raw string, which is still the most
 * informative thing to show the reader.
 */
export function journalDateLabel(date: string, pattern: string): string {
  const day = localDay(date);
  return day ? format(parseISO(`${day}T00:00:00`), pattern) : date;
}

export function compareJournalEntries(
  left: Pick<JournalEntry, 'id' | 'date' | 'createdAt'>,
  right: Pick<JournalEntry, 'id' | 'date' | 'createdAt'>,
): number {
  // Resolve each date the way the label and range filter do, so a synced
  // timestamp sorts under its local day instead of after every valid entry.
  const leftDate = localDay(left.date);
  const rightDate = localDay(right.date);
  if (leftDate && rightDate && leftDate !== rightDate) return rightDate.localeCompare(leftDate);
  if (Boolean(leftDate) !== Boolean(rightDate)) return leftDate ? -1 : 1;

  const leftCreated = Date.parse(left.createdAt);
  const rightCreated = Date.parse(right.createdAt);
  const leftCreatedValid = Number.isFinite(leftCreated);
  const rightCreatedValid = Number.isFinite(rightCreated);
  if (leftCreatedValid && rightCreatedValid && leftCreated !== rightCreated) {
    return rightCreated - leftCreated;
  }
  if (leftCreatedValid !== rightCreatedValid) return leftCreatedValid ? -1 : 1;
  return compareText(left.id, right.id);
}

export function latestJournalEntry(entries: JournalEntry[]): JournalEntry | null {
  return [...entries].filter((entry) => !entry.deletedAt).sort(compareJournalEntries)[0] ?? null;
}

/** Return live journal entries whose stored date resolves inside an inclusive day range. */
export function journalEntriesBetween(
  entries: JournalEntry[],
  startDay: string,
  endDay: string,
): JournalEntry[] {
  if (localDay(startDay) !== startDay || localDay(endDay) !== endDay || startDay > endDay) {
    return [];
  }
  return entries.filter((entry) => {
    if (entry.deletedAt) return false;
    const day = localDay(entry.date);
    return Boolean(day && day >= startDay && day <= endDay);
  });
}

function normalizeJournalPatch(patch: Partial<JournalEntry>): Partial<JournalEntry> {
  const normalized = { ...patch };
  if (Object.hasOwn(normalized, 'body')) {
    if (typeof normalized.body !== 'string') throw new Error('Journal entry body is required.');
    normalized.body = normalized.body.trim();
    if (!normalized.body) throw new Error('Journal entry body is required.');
    if (Array.from(normalized.body).length > MAX_JOURNAL_BODY_LENGTH) {
      throw new Error('Journal entry body must contain at most 50000 characters.');
    }
  }
  if (Object.hasOwn(normalized, 'date')) {
    if (typeof normalized.date !== 'string' || localDay(normalized.date) !== normalized.date) {
      throw new Error('Journal entry date must be valid.');
    }
  }
  if (normalized.source !== undefined && !JOURNAL_SOURCES.has(normalized.source)) {
    throw new Error('Journal entry source must be valid.');
  }
  if (normalized.title !== undefined) {
    if (typeof normalized.title !== 'string') throw new Error('Journal entry title must be valid.');
    normalized.title = normalized.title.trim() || undefined;
    if (normalized.title && Array.from(normalized.title).length > MAX_JOURNAL_TITLE_LENGTH) {
      throw new Error('Journal entry title must contain at most 500 characters.');
    }
  }
  if (normalized.mood !== undefined) {
    if (typeof normalized.mood !== 'string') throw new Error('Journal entry mood must be valid.');
    normalized.mood = normalized.mood.trim() || undefined;
    if (normalized.mood && Array.from(normalized.mood).length > MAX_JOURNAL_MOOD_LENGTH) {
      throw new Error('Journal entry mood must contain at most 100 characters.');
    }
  }
  if (Object.hasOwn(normalized, 'mediaUrls')) {
    normalized.mediaUrls = normalizeStringList(
      normalized.mediaUrls,
      'Journal entry media must be valid.',
      { maxItems: 20, maxItemLength: 2_048 },
    );
  }
  if (Object.hasOwn(normalized, 'tags')) {
    normalized.tags = normalizeStringList(normalized.tags, 'Journal entry tags must be valid.', {
      caseInsensitive: true,
      maxItems: 50,
      maxItemLength: 64,
    });
  }
  if (
    normalized.flaggedForReview !== undefined &&
    typeof normalized.flaggedForReview !== 'boolean'
  ) {
    throw new Error('Journal review state must be boolean.');
  }
  return normalized;
}

export function createJournalEntry(input: {
  date?: string;
  title?: string;
  body: string;
  mediaUrls?: string[];
  mood?: string;
  tags?: string[];
  source?: JournalEntry['source'];
}): Promise<JournalEntry> {
  const fields = normalizeJournalPatch({
    date: input.date ?? todayIso(),
    title: input.title,
    body: input.body,
    mediaUrls: input.mediaUrls ?? [],
    mood: input.mood,
    tags: input.tags ?? [],
    source: input.source,
  });

  return putRecord(
    'journalEntries',
    newRecord<JournalEntry>({
      date: fields.date!,
      ...(fields.title ? { title: fields.title } : {}),
      body: fields.body!,
      mediaUrls: fields.mediaUrls!,
      ...(fields.mood ? { mood: fields.mood } : {}),
      tags: fields.tags!,
      ...(fields.source ? { source: fields.source } : {}),
    }),
  );
}

export const updateJournalEntry = (id: string, patch: Partial<JournalEntry>) =>
  patchRecord<JournalEntry>('journalEntries', id, normalizeJournalPatch(patch));

export const deleteJournalEntry = (id: string) =>
  softDeleteRecord<JournalEntry>('journalEntries', id);
