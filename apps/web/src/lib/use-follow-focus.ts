'use client';

import { useEffect, useRef } from 'react';

/** What a row needs from `useFollowFocus` to keep focus when it regroups. */
export interface FollowFocus {
  follow: (target: HTMLElement) => void;
  forget: () => void;
}

const TARGET = '[data-follow-focus]';

/**
 * Keeps keyboard focus on a control whose row moves to another group.
 *
 * Changing a food entry's meal or a book's status files the row under a
 * different heading. React mounts it again there, so the select that made the
 * change was removed and focus fell to the page body.
 *
 * Give the control a stable `data-follow-focus` value (the record id plus the
 * control's role), attach `containerRef` to an element around every group,
 * and call `follow` with the control before the write. When `items` next
 * changes and focus has fallen to the body, the control with the same value is
 * focused again. Call `forget` when the write fails.
 */
export function useFollowFocus<T extends HTMLElement>(items: unknown) {
  const containerRef = useRef<T>(null);
  const pending = useRef<string | null>(null);

  useEffect(() => {
    const key = pending.current;
    const container = containerRef.current;
    if (key === null || !container) return;
    const active = document.activeElement;
    if (active && active !== document.body) {
      // The control stayed mounted (or focus moved on); keep waiting only
      // while focus is still inside the container.
      if (!container.contains(active)) pending.current = null;
      return;
    }
    pending.current = null;
    Array.from(container.querySelectorAll<HTMLElement>(TARGET))
      .find((element) => element.dataset.followFocus === key)
      ?.focus();
  }, [items]);

  function follow(target: HTMLElement) {
    pending.current = target.dataset.followFocus ?? null;
  }

  function forget() {
    pending.current = null;
  }

  return { containerRef, follow, forget };
}
