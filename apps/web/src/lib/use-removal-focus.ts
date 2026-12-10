'use client';

import { useEffect, useRef } from 'react';

/** What a row needs from `useRemovalFocus` to hand focus on when it leaves. */
export interface RemovalFocus {
  remember: (trigger: HTMLElement) => void;
  forget: () => void;
}

const TARGET = '[data-removal-focus]';

function groupTargets(container: HTMLElement, group: string): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(TARGET)).filter(
    (element) => element.dataset.removalFocus === group,
  );
}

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
 * last one) is focused, or the container once the list is empty. A row with
 * several actions gives each its own value (`data-removal-focus="delete"`),
 * so focus lands on the same action in the next row.
 */
export function useRemovalFocus<T extends HTMLElement>(items: unknown) {
  const containerRef = useRef<T>(null);
  const pending = useRef<{ group: string; index: number } | null>(null);

  useEffect(() => {
    const removal = pending.current;
    const container = containerRef.current;
    if (removal === null || !container) return;
    const active = document.activeElement;
    if (active && active !== document.body) {
      // The row is still there (or focus moved on); wait for the next change
      // only while focus stays inside the list.
      if (!container.contains(active)) pending.current = null;
      return;
    }
    pending.current = null;
    const targets = groupTargets(container, removal.group);
    (targets[Math.min(removal.index, targets.length - 1)] ?? container).focus();
  }, [items]);

  function remember(target: HTMLElement) {
    const container = containerRef.current;
    if (!container) return;
    const group = target.dataset.removalFocus ?? '';
    const index = groupTargets(container, group).indexOf(target);
    pending.current = { group, index: Math.max(index, 0) };
  }

  function forget() {
    pending.current = null;
  }

  return { containerRef, remember, forget };
}
