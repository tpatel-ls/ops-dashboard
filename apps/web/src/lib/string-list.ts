export function normalizeStringList(
  value: unknown,
  errorMessage: string,
  options: { caseInsensitive?: boolean; maxItems?: number; maxItemLength?: number } = {},
): string[] {
  const maxItems = options.maxItems ?? 100;
  const maxItemLength = options.maxItemLength ?? 2_048;
  if (
    !Array.isArray(value) ||
    value.length > maxItems ||
    value.some((item) => typeof item !== 'string' || Array.from(item.trim()).length > maxItemLength)
  ) {
    throw new Error(errorMessage);
  }
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const text = item.trim();
    if (!text) continue;
    const key = options.caseInsensitive ? text.normalize('NFKC').toLocaleLowerCase('en-US') : text;
    if (!seen.has(key)) {
      seen.add(key);
      normalized.push(text);
    }
  }
  return normalized;
}

/**
 * Splits a comma-separated tag field typed by the user. Tags render as
 * `#tag`, so a typed `#idea` would otherwise be stored with its hash and shown
 * as `##idea`. The task drawer already strips one leading `#`; this strips any
 * run of them so the note and quote forms store the same bare tag.
 */
export function parseTagInput(raw: string): string[] {
  return raw
    .split(',')
    .map((tag) => tag.trim().replace(/^#+/, '').trim())
    .filter(Boolean);
}
