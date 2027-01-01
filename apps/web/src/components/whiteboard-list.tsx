'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { cn } from '@ops-dashboard/ui';
import { Pencil, PenLine, Plus, Trash2 } from 'lucide-react';
import { getDb } from '@ops-dashboard/core';
import type { Whiteboard } from '@ops-dashboard/core';
import { createWhiteboard, renameWhiteboard, softDeleteWhiteboard } from '@/lib/whiteboards';
import { compareWhiteboardUpdates, whiteboardUpdatedLabel } from '@/lib/whiteboard-presentation';
import { saveErrorMessage } from '@/lib/save-error';
import { useRemovalFocus, type RemovalFocus } from '@/lib/use-removal-focus';
import { useReturnFocus } from '@/lib/use-return-focus';
import { InlineEditForm } from '@/components/inline-edit-form';

export function WhiteboardList() {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Every other create form ignores a submit while one is saving. Without it a
  // double-click on Create, or Enter pressed twice, made two boards before the
  // first save cleared the field. The ref blocks a second submit that arrives
  // before the disabled button renders.
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const boards = useLiveQuery(async () => {
    const all = await getDb().whiteboards.toArray();
    return all.filter((w) => !w.deletedAt).sort(compareWhiteboardUpdates);
  });
  const { containerRef, remember, forget } = useRemovalFocus<HTMLDivElement>(boards);

  return (
    <div ref={containerRef} tabIndex={-1} className="grid gap-4">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const text = name.trim();
          if (!text || creatingRef.current) return;
          creatingRef.current = true;
          setCreating(true);
          setError(null);
          // Names over 200 characters are rejected; keep the text so it can be shortened.
          try {
            await createWhiteboard(text);
            setName('');
          } catch (err) {
            setError(
              saveErrorMessage('Could not create this whiteboard. Your name is still here.', err),
            );
          } finally {
            creatingRef.current = false;
            setCreating(false);
          }
        }}
        className="surface flex min-w-0 items-center gap-2 px-3 py-2"
      >
        <Plus className="text-primary size-4" aria-hidden />
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New whiteboard"
          aria-label="Whiteboard name"
          className="placeholder:text-subtle-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
        <button
          type="submit"
          disabled={creating || !name.trim()}
          className="bg-primary text-primary-foreground h-10 rounded-md px-3 text-xs font-medium disabled:opacity-50"
        >
          Create
        </button>
      </form>
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}

      {boards === undefined ? (
        <div className="grid gap-2 sm:grid-cols-2" role="status" aria-busy="true">
          <span className="sr-only">Loading whiteboards</span>
          <div className="surface-flat h-36 animate-pulse" aria-hidden />
          <div className="surface-flat h-36 animate-pulse" aria-hidden />
        </div>
      ) : boards.length === 0 ? (
        <div className="surface text-muted-foreground flex h-40 flex-col items-center justify-center gap-2 text-sm">
          <Pencil className="text-primary size-5" aria-hidden />
          No whiteboards yet. Create one above.
        </div>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {boards?.map((b) => (
            <WhiteboardCard key={b.id} board={b} removalFocus={{ remember, forget }} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** A board could be named once and never renamed, so a typo stayed for good. */
export function WhiteboardCard({
  board,
  removalFocus,
}: {
  board: Whiteboard;
  removalFocus?: RemovalFocus;
}) {
  // The name as it was when the form opened, or null while it is closed.
  const [opened, setOpened] = useState<string | null>(null);
  const [name, setName] = useState('');
  // The form replaces the card's content, the Rename button included.
  const renameButtonRef = useReturnFocus<HTMLButtonElement>(opened !== null);

  if (opened !== null) {
    return (
      <li className="surface flex min-h-36 p-3">
        <InlineEditForm
          label={`Rename whiteboard: ${opened}`}
          canSave={Boolean(name.trim())}
          failure="Could not rename this whiteboard. Your name is still here."
          // Saving an untouched name would undo a rename that synced in while
          // the form was open.
          onSave={async () => {
            if (name !== opened) await renameWhiteboard(board.id, name);
          }}
          onDone={() => setOpened(null)}
        >
          <input
            className="input"
            aria-label="New whiteboard name"
            autoFocus
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </InlineEditForm>
      </li>
    );
  }

  return (
    <li className="surface dot-grid relative h-36 overflow-hidden">
      <Link
        href={`/whiteboards/${board.id}`}
        className="hover:bg-accent/30 flex h-full flex-col justify-between p-3 pr-22 transition-colors"
      >
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <PenLine className="text-primary size-3.5" aria-hidden />
          <span className="text-foreground truncate font-medium">{board.name}</span>
        </div>
        <div className="text-subtle-foreground font-mono text-[10px]">
          {whiteboardUpdatedLabel(board.updatedAt)}
        </div>
      </Link>
      <button
        ref={renameButtonRef}
        type="button"
        onClick={() => {
          setOpened(board.name);
          setName(board.name);
        }}
        title="Rename whiteboard"
        aria-label={`Rename ${board.name}`}
        className="text-subtle-foreground hover:bg-accent hover:text-foreground absolute top-2 right-11 inline-flex size-9 items-center justify-center rounded-md transition-colors"
      >
        <Pencil className="size-4" aria-hidden />
      </button>
      <DeleteWhiteboardButton id={board.id} name={board.name} removalFocus={removalFocus} />
    </li>
  );
}

// A board is often hours of drawing and the app has no way to restore a
// deleted one, so deleting takes a second activation like books, notes, and
// quotes do.
export function DeleteWhiteboardButton({
  id,
  name,
  removalFocus,
}: {
  id: string;
  name: string;
  removalFocus?: RemovalFocus;
}) {
  const [confirming, setConfirming] = useState(false);
  // The delete used to be fired and forgotten, so a rejected write was an
  // unhandled rejection and the board simply stayed with nothing said.
  const [error, setError] = useState<string | null>(null);

  async function handleDelete(trigger: HTMLButtonElement) {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setError(null);
    // A deleted board leaves the list and takes the focused button with it.
    removalFocus?.remember(trigger);
    try {
      await softDeleteWhiteboard(id);
    } catch (err) {
      removalFocus?.forget();
      setConfirming(false);
      setError(saveErrorMessage('Could not delete this whiteboard.', err));
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={(event) => void handleDelete(event.currentTarget)}
        onBlur={() => setConfirming(false)}
        data-removal-focus
        title={confirming ? 'Click again to confirm' : 'Delete whiteboard'}
        aria-label={confirming ? `Delete ${name}. Activate again to confirm` : `Delete ${name}`}
        className={cn(
          'absolute top-2 right-2 inline-flex size-9 items-center justify-center rounded-md transition-colors',
          confirming
            ? 'bg-destructive text-destructive-foreground'
            : 'text-subtle-foreground hover:bg-destructive/10 hover:text-destructive',
        )}
      >
        <Trash2 className="size-4" aria-hidden />
      </button>
      {error ? (
        // The card clips to a fixed height, so the message sits over its foot.
        <p
          role="alert"
          className="bg-background/95 text-destructive absolute inset-x-2 bottom-2 rounded-md px-2 py-1 text-xs"
        >
          {error}
        </p>
      ) : null}
    </>
  );
}
