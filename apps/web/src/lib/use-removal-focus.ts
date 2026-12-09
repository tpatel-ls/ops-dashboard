'use client';

import { useEffect, useRef } from 'react';

const TARGET = '[data-removal-focus]';

/**
 * Keeps keyboard focus in a list when the focused row removes itself.
 *
 * Marking a notification read or dismissing a capture takes the row, and the
 * button that did it, out of the list. The focused element is then gone and
 * focus falls back to the page body, so a keyboard user clearing several rows
 * had to tab back from the top of the page after each one.
 *
 * Put `data-removal-focus` on each row's action button, attach `containerRef`
 * to an element that can take focus (`tabIndex={-1}`), and call `remember`
 * with the clicked button before the write. When `items` next changes and
 * focus has fallen to the body, the button now at the same position (or the
 * last one) is focused, or the container once the list is empty.
 */
export function useRemovalFocus<T extends HTMLElement>(items: unknown) {
  const containerRef = useRef<T>(null);
  const pendingIndex = useRef<number | null>(null);

  useEffect(() => {
    const index = pendingIndex.current;
    const container = containerRef.current;
    if (index === null || !container) return;
    const active = document.activeElement;
    if (active && active !== document.body) {
      // The row is still there (or focus moved on); wait for the next change
      // only while the remembered button is still the one focused.
      if (!container.contains(active)) pendingIndex.current = null;
      return;
    }
    pendingIndex.current = null;
    const targets = Array.from(container.querySelectorAll<HTMLElement>(TARGET));
    (targets[Math.min(index, targets.length - 1)] ?? container).focus();
  }, [items]);

  function remember(target: HTMLElement) {
    const container = containerRef.current;
    if (!container) return;
    const index = Array.from(container.querySelectorAll(TARGET)).indexOf(target);
    pendingIndex.current = index === -1 ? 0 : index;
  }

  function forget() {
    pendingIndex.current = null;
  }

  return { containerRef, remember, forget };
}
