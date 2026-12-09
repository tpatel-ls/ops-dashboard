/**
 * Load a stored board into the canvas store and say how it went.
 *
 * A blank board is stored as `{}`, which is not a loadable snapshot, so it is
 * left empty. A snapshot the store refuses (saved by a newer tldraw schema on
 * another device, or damaged) reports `failed`. The canvas must then stay
 * unsaved: it shows an empty board, and saving the user's first stroke over
 * the stored document would replace a drawing this device simply could not
 * read.
 */
export type InitialDocumentLoad = 'blank' | 'loaded' | 'failed';

export function loadInitialDocument<Snapshot>(
  store: { loadStoreSnapshot(snapshot: Snapshot): void },
  document: unknown,
): InitialDocumentLoad {
  if (!document || typeof document !== 'object' || Object.keys(document).length === 0) {
    return 'blank';
  }
  try {
    store.loadStoreSnapshot(document as Snapshot);
    return 'loaded';
  } catch {
    return 'failed';
  }
}
