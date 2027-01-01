'use client';

import { useRef, useState } from 'react';
import { isComposingKeyEvent } from '@/lib/hotkeys';
import { saveErrorMessage } from '@/lib/save-error';

/**
 * Small form that takes the place of a list row while it is edited.
 *
 * The caller owns the fields; this holds what every such form repeats: one
 * save at a time, the error that keeps the form open, and an Escape that
 * closes only the form and not the panel around it.
 */
export function InlineEditForm({
  label,
  canSave,
  failure,
  onSave,
  onDone,
  children,
}: {
  /** Names the form, including the row it edits. */
  label: string;
  canSave: boolean;
  /** Shown before the reason when a save is refused. */
  failure: string;
  onSave: () => Promise<unknown>;
  onDone: () => void;
  children: React.ReactNode;
}) {
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSave || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await onSave();
    } catch (err) {
      setError(saveErrorMessage(failure, err));
      return;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
    onDone();
  }

  return (
    <form
      onSubmit={handleSubmit}
      aria-label={label}
      className="flex min-w-0 flex-1 flex-col gap-2"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || isComposingKeyEvent(event)) return;
        event.stopPropagation();
        onDone();
      }}
    >
      {children}
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onDone}
          className="text-muted-foreground hover:text-foreground min-h-9 rounded-md px-3 text-xs"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving || !canSave}
          className="bg-primary text-primary-foreground min-h-9 rounded-md px-3 text-xs font-medium disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}
