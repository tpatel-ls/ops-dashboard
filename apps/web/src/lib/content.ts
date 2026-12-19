'use client';

import { localDay } from '@ops-dashboard/core';
import type { Content, ContentStatus, ContentType } from '@ops-dashboard/core';
import { compareText } from './compare-text';
import { newRecord, patchRecord, putRecord, softDeleteRecord } from './records';

const CONTENT_TYPES = new Set<ContentType>(['video', 'article', 'podcast', 'newsletter']);
const CONTENT_STATUSES = new Set<ContentStatus>([
  'idea',
  'outline',
  'draft',
  'editing',
  'waiting',
  'published',
  'done',
]);
// The checklist entries were bounded but the fields around them were not.
// These mirror the limits the sibling modules already use: 500 for a title
// (projects, books, notes), 200 for a short label (notes' source), 4000 for
// long-form prose (a project description), 2048 for a URL (books' cover), and
// 128 for a foreign key (notes' bookId).
const MAX_CONTENT_TITLE_LENGTH = 500;
const MAX_CONTENT_CHANNEL_LENGTH = 200;
const MAX_CONTENT_OUTLINE_LENGTH = 4_000;
const MAX_CONTENT_URL_LENGTH = 2_048;
const MAX_CONTENT_DOMAIN_ID_LENGTH = 128;
const MAX_CONTENT_CHECKLIST_ITEMS = 100;
const MAX_CONTENT_CHECKLIST_ID_LENGTH = 128;
const MAX_CONTENT_CHECKLIST_TEXT_LENGTH = 500;

export function compareContentOrder(
  left: Pick<Content, 'id' | 'title' | 'order'>,
  right: Pick<Content, 'id' | 'title' | 'order'>,
): number {
  const leftValid = Number.isFinite(left.order);
  const rightValid = Number.isFinite(right.order);
  if (leftValid && rightValid && left.order !== right.order) return left.order - right.order;
  if (leftValid !== rightValid) return leftValid ? -1 : 1;
  const titleOrder = compareText(left.title, right.title);
  return titleOrder !== 0 ? titleOrder : compareText(left.id, right.id);
}

/**
 * Short publish-day label for a content card, or undefined when unreadable.
 *
 * The write path rejects a `publishDate` that is not a real local calendar day
 * (`localDay(value) !== value`), but synced rows reach Dexie through
 * `fromRow`, which casts without validating. The card built its date by
 * concatenating `+ 'T00:00:00'` onto the stored value, so a full timestamp or
 * any other non-day string produced an Invalid Date and the chip rendered the
 * literal text "Invalid Date". Only a value that resolves to no day at all now
 * goes without a label.
 */
export function contentPublishLabel(value: string | undefined, today: string): string | undefined {
  // Resolve a synced timestamp to its local day, the day the edit form shows.
  const day = localDay(value);
  if (!day) return undefined;
  // Published pieces stay on the board for years, so a date outside the
  // current year carries its year rather than reading as this year's.
  const sameYear = localDay(today) === today && today.slice(0, 4) === day.slice(0, 4);
  return new Date(`${day}T00:00:00`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

function normalizeContentUrl(value: string | undefined): string | undefined {
  if (value !== undefined && typeof value !== 'string') {
    throw new Error('Content URL must be valid.');
  }
  const candidate = value?.trim();
  if (!candidate) return undefined;
  try {
    const internalPath =
      candidate.startsWith('/') &&
      !candidate.startsWith('//') &&
      !candidate.includes('\\') &&
      !/[\u0000-\u001f\u007f]/.test(candidate);
    const absoluteWebUrl = /^https?:\/\//i.test(candidate);
    if (!internalPath && !absoluteWebUrl) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(candidate)) {
        throw new Error('Content URL must use HTTP or HTTPS without credentials.');
      }
      throw new Error('Content URL must be valid.');
    }
    const url = new URL(candidate, 'https://ops-dashboard.invalid');
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) {
      throw new Error('Content URL must use HTTP or HTTPS without credentials.');
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Content URL must')) {
      throw error;
    }
    throw new Error('Content URL must be valid.');
  }
  return candidate;
}

function normalizeChecklist(value: unknown): Content['checklist'] {
  if (!Array.isArray(value)) throw new Error('Content checklist must be valid.');
  if (value.length > MAX_CONTENT_CHECKLIST_ITEMS) {
    throw new Error('Content checklist must contain at most 100 items.');
  }
  const seen = new Set<string>();
  return value.map((item) => {
    if (!item || typeof item !== 'object') throw new Error('Content checklist must be valid.');
    const { id, text, done } = item as Record<string, unknown>;
    const normalizedId = typeof id === 'string' ? id.trim() : '';
    const normalizedText = typeof text === 'string' ? text.trim() : '';
    if (
      !normalizedId ||
      !normalizedText ||
      Array.from(normalizedId).length > MAX_CONTENT_CHECKLIST_ID_LENGTH ||
      Array.from(normalizedText).length > MAX_CONTENT_CHECKLIST_TEXT_LENGTH ||
      typeof done !== 'boolean' ||
      seen.has(normalizedId)
    ) {
      throw new Error('Content checklist must be valid.');
    }
    seen.add(normalizedId);
    return { id: normalizedId, text: normalizedText, done };
  });
}

function normalizeContentPatch(patch: Partial<Content>): Partial<Content> {
  const normalized = { ...patch };
  if (Object.hasOwn(normalized, 'title')) {
    if (typeof normalized.title !== 'string') throw new Error('Content title is required.');
    normalized.title = normalized.title.trim();
    if (!normalized.title) throw new Error('Content title is required.');
    if (Array.from(normalized.title).length > MAX_CONTENT_TITLE_LENGTH) {
      throw new Error('Content title must contain at most 500 characters.');
    }
  }
  if (Object.hasOwn(normalized, 'type') && !CONTENT_TYPES.has(normalized.type!)) {
    throw new Error('Content type must be valid.');
  }
  if (Object.hasOwn(normalized, 'status') && !CONTENT_STATUSES.has(normalized.status!)) {
    throw new Error('Content status must be valid.');
  }
  if (
    normalized.publishDate !== undefined &&
    localDay(normalized.publishDate) !== normalized.publishDate
  ) {
    throw new Error('Content publish date must be a valid calendar day.');
  }
  if (Object.hasOwn(normalized, 'order') && !Number.isFinite(normalized.order)) {
    throw new Error('Content order must be finite.');
  }
  if (Object.hasOwn(normalized, 'checklist')) {
    normalized.checklist = normalizeChecklist(normalized.checklist);
  }
  // The editor shows the message after "Could not save this item.", so a
  // field the user types names itself and its limit. The domain comes from a
  // picker, so an overlong one is a broken reference, not something to retype.
  for (const [key, limit, label] of [
    ['channel', MAX_CONTENT_CHANNEL_LENGTH, 'Content channel'],
    ['domainId', MAX_CONTENT_DOMAIN_ID_LENGTH, null],
    ['outline', MAX_CONTENT_OUTLINE_LENGTH, 'Content outline'],
  ] as const) {
    if (normalized[key] === undefined) continue;
    if (typeof normalized[key] !== 'string') throw new Error('Content details must be valid.');
    normalized[key] = normalized[key].trim() || undefined;
    const value = normalized[key];
    if (value && Array.from(value).length > limit) {
      throw new Error(
        label
          ? `${label} must contain at most ${limit} characters.`
          : 'Content details must be valid.',
      );
    }
  }
  if (normalized.url !== undefined) {
    normalized.url = normalizeContentUrl(normalized.url);
    if (normalized.url && Array.from(normalized.url).length > MAX_CONTENT_URL_LENGTH) {
      throw new Error('Content URL must contain at most 2048 characters.');
    }
  }
  return normalized;
}

export function createContent(input: {
  title: string;
  type?: ContentType;
  channel?: string;
  domainId?: string;
  url?: string;
}): Promise<Content> {
  const fields = normalizeContentPatch({
    title: input.title,
    type: input.type ?? 'video',
    channel: input.channel,
    domainId: input.domainId,
    url: input.url,
  });

  return putRecord(
    'content',
    newRecord<Content>({
      title: fields.title!,
      type: fields.type!,
      status: 'idea',
      ...(fields.channel ? { channel: fields.channel } : {}),
      ...(fields.domainId ? { domainId: fields.domainId } : {}),
      ...(fields.url ? { url: fields.url } : {}),
      checklist: [],
      order: Date.now(),
    }),
  );
}

export const updateContent = (id: string, patch: Partial<Content>) =>
  patchRecord<Content>('content', id, normalizeContentPatch(patch));

export const deleteContent = (id: string) => softDeleteRecord<Content>('content', id);
