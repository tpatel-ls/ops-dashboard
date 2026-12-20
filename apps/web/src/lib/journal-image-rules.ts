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
 * the bytes themselves. The upload names its type from those bytes (see
 * `journalImageTypeFromBytes`), since the route refuses a photo whose bytes do
 * not match the type it is sent under.
 */
export function journalImageProblem(file: {
  type: string;
  size: number;
}): 'invalid-image-type' | 'image-too-large' | null {
  if (file.type && !isJournalImageType(file.type)) return 'invalid-image-type';
  if (file.size > MAX_JOURNAL_IMAGE_BYTES) return 'image-too-large';
  return null;
}

function bytesFromBase64Prefix(base64: string): number[] {
  // 24 base64 characters decode to the first 18 bytes, enough for every
  // signature below.
  try {
    return Array.from(atob(base64.slice(0, 24)), (char) => char.charCodeAt(0));
  } catch {
    return [];
  }
}

function startsWith(bytes: number[], signature: number[], offset = 0): boolean {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

function ascii(text: string): number[] {
  return Array.from(text, (char) => char.charCodeAt(0));
}

/**
 * The supported image format these base64 bytes hold, or undefined.
 *
 * Some pickers hand over a file with no type (a photo saved without an
 * extension, for example). The upload used to send every such file as JPEG,
 * so a PNG or WebP among them was refused by the route as unreadable.
 */
export function journalImageTypeFromBytes(base64: string): JournalImageMediaType | undefined {
  const bytes = bytesFromBase64Prefix(base64);
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))) return 'image/gif';
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp';
  return undefined;
}
