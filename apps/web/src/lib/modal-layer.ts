'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Open overlays, oldest first.
 *
 * Every overlay listens for Tab and Escape on the document or window, and one
 * can open over another: a task drawer or the work logger over a project
 * panel, the command palette over any of them. Each used to act on every key,
 * so Tab in the drawer was pulled back into the project panel behind it, and
 * one Escape closed both.
 */
const layers: symbol[] = [];

// Which layer was on top when an event was first seen. Closing the top overlay
// can unmount it before the next listener for the same key press runs, and the
// overlay under it would then look topmost and close as well.
const topAtEvent = new WeakMap<Event, symbol | undefined>();

export function modalLayerOpen(): boolean {
  return layers.length > 0;
}

/**
 * Registers an overlay while `open`. The returned check says whether it is the
 * topmost overlay for a key event, and so the one that should handle it.
 *
 * An overlay that stays mounted while it shows different records passes the
 * record id, so that opening another record brings it to the top again.
 */
export function useModalLayer(open: boolean | string | null = true): (event: Event) => boolean {
  const [layer] = useState(() => Symbol('modal layer'));
  useEffect(() => {
    if (!open) return;
    layers.push(layer);
    return () => {
      layers.splice(layers.lastIndexOf(layer), 1);
    };
  }, [layer, open]);
  return useCallback(
    (event: Event) => {
      if (!topAtEvent.has(event)) topAtEvent.set(event, layers.at(-1));
      return topAtEvent.get(event) === layer;
    },
    [layer],
  );
}
