import {
  isJournalImageType,
  journalImageTypeFromBytes,
  MAX_JOURNAL_IMAGE_BYTES,
  type JournalImageMediaType,
} from '@/lib/journal-image-rules';

export { MAX_JOURNAL_IMAGE_BYTES, type JournalImageMediaType };

type JournalImageValidation =
  | { ok: true; data: string; mediaType: JournalImageMediaType }
  | { ok: false; reason: 'invalid-image' | 'invalid-image-type' | 'image-too-large' };

export function validateJournalImage(
  imageBase64: string,
  mediaType: string,
  maxBytes = MAX_JOURNAL_IMAGE_BYTES,
): JournalImageValidation {
  const byteLimit =
    Number.isSafeInteger(maxBytes) && maxBytes >= 0 ? maxBytes : MAX_JOURNAL_IMAGE_BYTES;
  const data = imageBase64.trim();
  if (!data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
    return { ok: false, reason: 'invalid-image' };
  }
  if (!isJournalImageType(mediaType)) {
    return { ok: false, reason: 'invalid-image-type' };
  }

  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  const decodedBytes = (data.length / 4) * 3 - padding;
  if (decodedBytes > byteLimit) return { ok: false, reason: 'image-too-large' };
  if (journalImageTypeFromBytes(data) !== mediaType) {
    return { ok: false, reason: 'invalid-image' };
  }

  return { ok: true, data, mediaType: mediaType as JournalImageMediaType };
}
