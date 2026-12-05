/**
 * Photo rules shared by the journal upload (`components/journal-upload.tsx`)
 * and `/api/journal/extract` (`lib/server/journal-image.ts`).
 *
 * The picker accepted any `image/*` of any size, so a 12 MB camera photo or a
 * HEIC was read, base64-encoded, and uploaded in full only for the route to
 * reject it. Checking the same rules when the photo is chosen says so at once.
 */
export const MAX_JOURNAL_IMAGE_BYTES = 5 * 1024 * 1024;

export const JOURNAL_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;

export type JournalImageMediaType = (typeof JOURNAL_IMAGE_TYPES)[number];

export function isJournalImageType(mediaType: string): mediaType is JournalImageMediaType {
  return (JOURNAL_IMAGE_TYPES as readonly string[]).includes(mediaType);
}

/**
 * Why the route would refuse this file, or null when it may be sent.
 *
 * A file the browser reports no type for is left to the route, which reads
 * the bytes themselves; the upload has always sent such a file as JPEG.
 */
export function journalImageProblem(file: {
  type: string;
  size: number;
}): 'invalid-image-type' | 'image-too-large' | null {
  if (file.type && !isJournalImageType(file.type)) return 'invalid-image-type';
  if (file.size > MAX_JOURNAL_IMAGE_BYTES) return 'image-too-large';
  return null;
}
