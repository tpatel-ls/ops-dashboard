'use client';

import { useEffect, useRef } from 'react';

/**
 * Returns focus to a trigger that is swapped out while a panel is open.
 *
 * The notes, quotes, and books views and the routine form replace their add
 * button with the create form, so pressing Cancel or Save unmounts the focused control and keyboard
 * focus falls back to the page body. Attach the returned ref to the trigger:
 * when `open` goes from true to false and nothing else holds focus, the
 * remounted trigger is focused again.
 */
export function useReturnFocus<T extends HTMLElement>(open: boolean) {
  const triggerRef = useRef<T>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    const closed = wasOpen.current && !open;
    wasOpen.current = open;
    if (!closed) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    triggerRef.current?.focus();
  }, [open]);
  return triggerRef;
}
