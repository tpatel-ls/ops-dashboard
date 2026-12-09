import { describe, expect, it, vi } from 'vitest';
import { loadInitialDocument } from './load-document';

describe('loadInitialDocument', () => {
  it('leaves a blank board empty without loading it', () => {
    const store = { loadStoreSnapshot: vi.fn() };

    expect(loadInitialDocument(store, {})).toBe('blank');
    expect(loadInitialDocument(store, null)).toBe('blank');
    expect(store.loadStoreSnapshot).not.toHaveBeenCalled();
  });

  it('loads a stored snapshot', () => {
    const store = { loadStoreSnapshot: vi.fn() };
    const snapshot = { store: {}, schema: {} };

    expect(loadInitialDocument(store, snapshot)).toBe('loaded');
    expect(store.loadStoreSnapshot).toHaveBeenCalledWith(snapshot);
  });

  it('reports a snapshot the store refuses instead of passing it off as blank', () => {
    const store = {
      loadStoreSnapshot: () => {
        throw new Error('Failed to migrate snapshot: target-version-too-old');
      },
    };

    expect(loadInitialDocument(store, { store: {}, schema: {} })).toBe('failed');
  });
});
