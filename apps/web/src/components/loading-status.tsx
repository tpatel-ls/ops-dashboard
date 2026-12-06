import type { ReactNode } from 'react';

/**
 * Wraps a decorative loading skeleton in a polite status region that names
 * what is loading. The skeleton itself is hidden from assistive technology:
 * on its own it was a list of empty items, so a screen reader heard an empty
 * list (or nothing) while the view loaded.
 */
export function LoadingStatus({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div aria-hidden>{children}</div>
    </div>
  );
}
