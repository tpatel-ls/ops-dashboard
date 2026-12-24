'use client';

import { newId } from '@ops-dashboard/core';
import type { Quote, QuoteSourceType, Thought } from '@ops-dashboard/core';
import { newRecord, patchRecord, putRecord, softDeleteRecord } from './records';
import { normalizeStringList } from './string-list';
import { compareCreatedAtRecency } from './recency';

const QUOTE_SOURCE_TYPES = new Set<QuoteSourceType>([
  'book',
  'article',
  'podcast',
  'conversation',
  'other',
]);
const MAX_QUOTE_TEXT_LENGTH = 8_000;
// The quote text and its thoughts were bounded but the attribution was not.
// These are the documented tiers: 500 for an author (matching books), 200 for
// a short label, and 128 for a foreign key (matching notes' bookId).
const MAX_QUOTE_AUTHOR_LENGTH = 500;
const MAX_QUOTE_SOURCE_LENGTH = 200;
const MAX_QUOTE_BOOK_ID_LENGTH = 128;
const MAX_QUOTE_TAGS = 100;
const MAX_QUOTE_TAG_LENGTH = 2_048;
const MAX_QUOTE_THOUGHTS = 100;
const MAX_QUOTE_THOUGHT_TEXT_LENGTH = 2_000;
const MAX_QUOTE_THOUGHT_ID_LENGTH = 128;

export const compareQuoteRecency = compareCreatedAtRecency;

export function safeQuoteTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const tag of value.slice(0, MAX_QUOTE_TAGS)) {
    if (typeof tag !== 'string') continue;
    const normalized = tag.trim();
    const key = normalized.normalize('NFKC').toLocaleLowerCase('en-US');
    if (!normalized || Array.from(normalized).length > MAX_QUOTE_TAG_LENGTH || seen.has(key)) {
      continue;
    }
    seen.add(key);
    tags.push(normalized);
  }
  return tags;
}

export function safeQuoteThoughts(value: unknown): Thought[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.slice(0, MAX_QUOTE_THOUGHTS).filter((thought): thought is Thought => {
    if (
      !thought ||
      typeof thought !== 'object' ||
      typeof (thought as Thought).id !== 'string' ||
      !(thought as Thought).id.trim() ||
      typeof (thought as Thought).text !== 'string' ||
      !(thought as Thought).text.trim() ||
      typeof (thought as Thought).at !== 'string' ||
      !Number.isFinite(Date.parse((thought as Thought).at))
    ) {
      return false;
    }
    const id = (thought as Thought).id.trim();
    const text = (thought as Thought).text.trim();
    if (
      Array.from(id).length > MAX_QUOTE_THOUGHT_ID_LENGTH ||
      Array.from(text).length > MAX_QUOTE_THOUGHT_TEXT_LENGTH ||
      seen.has(id)
    )
      return false;
    seen.add(id);
    return true;
  });
}

function normalizeQuotePatch(patch: Partial<Quote>): Partial<Quote> {
  const normalized = { ...patch };
  if (Object.hasOwn(normalized, 'text')) {
    if (typeof normalized.text !== 'string') throw new Error('Quote text is required.');
    normalized.text = normalized.text.trim();
    if (!normalized.text) throw new Error('Quote text is required.');
    if (Array.from(normalized.text).length > MAX_QUOTE_TEXT_LENGTH) {
      throw new Error('Quote text must contain at most 8000 characters.');
    }
  }
  if (normalized.sourceType !== undefined && !QUOTE_SOURCE_TYPES.has(normalized.sourceType)) {
    throw new Error('Quote source type must be valid.');
  }
  for (const [key, limit, label] of [
    ['author', MAX_QUOTE_AUTHOR_LENGTH, 'Quote author'],
    ['source', MAX_QUOTE_SOURCE_LENGTH, 'Quote source'],
    ['bookId', MAX_QUOTE_BOOK_ID_LENGTH, 'Quote book link'],
  ] as const) {
    if (normalized[key] === undefined) continue;
    if (typeof normalized[key] !== 'string') throw new Error('Quote attribution must be valid.');
    normalized[key] = normalized[key]?.trim() || undefined;
    const value = normalized[key];
    if (value && Array.from(value).length > limit) {
      throw new Error(`${label} must contain at most ${limit} characters.`);
    }
  }
  if (Object.hasOwn(normalized, 'tags')) {
    normalized.tags = normalizeStringList(normalized.tags, 'Quote tags must be valid.', {
      caseInsensitive: true,
    });
  }
  if (Object.hasOwn(normalized, 'thoughts')) {
    if (!Array.isArray(normalized.thoughts)) throw new Error('Quote thoughts must be valid.');
    if (normalized.thoughts.length > MAX_QUOTE_THOUGHTS) {
      throw new Error('Quote thoughts must contain at most 100 entries.');
    }
    const seen = new Set<string>();
    normalized.thoughts = normalized.thoughts.map((thought) => {
      if (
        !thought ||
        typeof thought !== 'object' ||
        typeof thought.id !== 'string' ||
        typeof thought.text !== 'string' ||
        typeof thought.at !== 'string'
      ) {
        throw new Error('Quote thoughts must be valid.');
      }
      const text = thought.text.trim();
      const id = thought.id.trim();
      if (
        !id ||
        !text ||
        Array.from(id).length > MAX_QUOTE_THOUGHT_ID_LENGTH ||
        Array.from(text).length > MAX_QUOTE_THOUGHT_TEXT_LENGTH ||
        !Number.isFinite(Date.parse(thought.at)) ||
        seen.has(id)
      ) {
        throw new Error('Quote thoughts must be valid.');
      }
      seen.add(id);
      return { ...thought, id, text, at: new Date(Date.parse(thought.at)).toISOString() };
    });
  }
  if (normalized.favorite !== undefined && typeof normalized.favorite !== 'boolean') {
    throw new Error('Quote favorite state must be boolean.');
  }
  return normalized;
}

export function createQuote(input: {
  text: string;
  author?: string;
  source?: string;
  sourceType?: QuoteSourceType;
  bookId?: string;
  tags?: string[];
  thoughts?: Thought[];
}): Promise<Quote> {
  const fields = normalizeQuotePatch({
    text: input.text,
    author: input.author,
    source: input.source,
    sourceType: input.sourceType,
    bookId: input.bookId,
    tags: input.tags ?? [],
    thoughts: input.thoughts ?? [],
  });

  return putRecord(
    'quotes',
    newRecord<Quote>({
      text: fields.text!,
      ...(fields.author ? { author: fields.author } : {}),
      ...(fields.source ? { source: fields.source } : {}),
      ...(fields.sourceType ? { sourceType: fields.sourceType } : {}),
      ...(fields.bookId ? { bookId: fields.bookId } : {}),
      thoughts: fields.thoughts!,
      tags: fields.tags!,
    }),
  );
}

export const updateQuote = (id: string, patch: Partial<Quote>) =>
  patchRecord<Quote>('quotes', id, normalizeQuotePatch(patch));

export const deleteQuote = (id: string) => softDeleteRecord<Quote>('quotes', id);

export function makeThought(text: string): Thought {
  const normalizedText = text.trim();
  if (!normalizedText) throw new Error('Thought text is required.');
  if (Array.from(normalizedText).length > MAX_QUOTE_THOUGHT_TEXT_LENGTH) {
    throw new Error('Thought text must contain at most 2000 characters.');
  }
  return { id: newId(), text: normalizedText, at: new Date().toISOString() };
}
