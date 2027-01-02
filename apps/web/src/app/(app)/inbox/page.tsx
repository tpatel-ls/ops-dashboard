'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import {
  Archive,
  BookOpen,
  FileText,
  Inbox,
  Plus,
  Repeat,
  StickyNote,
  Trash2,
  Undo2,
  Utensils,
  X,
} from 'lucide-react';
import { getDb } from '@ops-dashboard/core';
import type { Capture, CaptureKind } from '@ops-dashboard/core';
import {
  compareCaptureRecency,
  dismissCapture,
  deleteCapture,
  restoreCapture,
} from '@/lib/captures';
import { ExpandableText } from '@/components/expandable-text';
import { ViewShell } from '@/components/view-shell';
import { cn } from '@ops-dashboard/ui';
import { useAppStore } from '@/lib/app-store';
import { relativeTimeLabel } from '@/lib/relative-time';
import { useNow } from '@/lib/use-now';
import { useRemovalFocus, type RemovalFocus } from '@/lib/use-removal-focus';
import { excerpt } from '@/lib/excerpt';
import { saveErrorMessage } from '@/lib/save-error';

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

const KIND_LABEL: Record<CaptureKind, string> = {
  task: 'Task',
  note: 'Note',
  journal: 'Journal',
  event: 'Event',
  person: 'Person',
  quote: 'Quote',
  routine: 'Routine',
  food: 'Food',
  habit: 'Habit',
};

const KIND_ICON: Record<CaptureKind, React.ElementType> = {
  task: FileText,
  note: StickyNote,
  journal: BookOpen,
  event: Archive,
  person: Archive,
  quote: Archive,
  routine: Archive,
  food: Utensils,
  habit: Repeat,
};

const STATUS_LABEL = {
  pending: 'Pending',
  triaged: 'Triaged',
  dismissed: 'Dismissed',
} as const;

const STATUS_CLASS = {
  pending: 'bg-primary-soft text-primary',
  triaged: 'bg-bg-sunken text-muted-foreground',
  dismissed: 'bg-bg-rail text-subtle-foreground',
} as const;

type CaptureFilter = 'all' | Capture['status'];

const CAPTURE_FILTERS: Array<{ id: CaptureFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'pending', label: 'Pending' },
  { id: 'triaged', label: 'Triaged' },
  { id: 'dismissed', label: 'Dismissed' },
];

/* ------------------------------------------------------------------ */
/* Row                                                                  */
/* ------------------------------------------------------------------ */

function CaptureRow({
  cap,
  now,
  removalFocus,
}: {
  cap: Capture;
  now: Date;
  removalFocus: RemovalFocus;
}) {
  // Every other delete in the app asks for a second activation. A pending
  // capture's raw text is the only copy of what was captured, and one stray
  // click removed it with no undo.
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Dismiss and delete were fired and forgotten, so a rejected write was an
  // unhandled rejection and the capture stayed in the queue with nothing said.
  const [error, setError] = useState<string | null>(null);

  async function run(trigger: HTMLElement, write: () => Promise<unknown>, failure: string) {
    setError(null);
    // A dismissed capture leaves the Pending list and a deleted one leaves
    // every list, taking the focused button with it.
    removalFocus.remember(trigger);
    try {
      await write();
    } catch (err) {
      removalFocus.forget();
      setError(saveErrorMessage(failure, err));
    }
  }

  function handleDelete(event: React.MouseEvent<HTMLButtonElement>) {
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    setConfirmingDelete(false);
    void run(event.currentTarget, () => deleteCapture(cap.id), 'Could not delete this capture.');
  }

  // Synced rows are not validated, so the route type and status can be values
  // this build does not know. Read through `Object.hasOwn`: a plain lookup
  // found `Object.prototype` members, so a route type of "constructor" printed
  // "to function Object() { [native code] }", and an unknown status left an
  // empty, unstyled chip.
  const openEdit = useAppStore((state) => state.openEdit);
  const routeType = cap.routedTo?.type;
  // The chip said a capture became a task but not which one, and the AI often
  // gives the task a title of its own, so finding it meant searching.
  const routedTaskId = routeType === 'task' ? cap.routedTo?.id : undefined;
  const routeLabel = cap.routedTo
    ? `to ${typeof routeType === 'string' && Object.hasOwn(KIND_LABEL, routeType) ? KIND_LABEL[routeType] : String(routeType ?? 'record')}`
    : null;
  const knownStatus = typeof cap.status === 'string' && Object.hasOwn(STATUS_LABEL, cap.status);
  const statusLabel = knownStatus ? STATUS_LABEL[cap.status] : String(cap.status ?? 'Unknown');
  const statusClass = knownStatus ? STATUS_CLASS[cap.status] : STATUS_CLASS.triaged;

  // The row's own heading, so each action names the capture it acts on rather
  // than repeating a bare verb for every row in the list. A capture's raw text
  // can run to 8000 characters, so the name uses an excerpt: a screen reader
  // otherwise read the whole capture before each button's role.
  const captureLabel = excerpt(cap.aiSummary ?? cap.raw, 60);

  // Synced and imported captures reach Dexie through `fromRow`, which does not
  // validate, so `aiKind` can be a kind this build does not know (one added by
  // a newer version, say). Indexing the map with it rendered `undefined` as a
  // component and took down the whole inbox.
  const KindIcon =
    typeof cap.aiKind === 'string' && Object.hasOwn(KIND_ICON, cap.aiKind)
      ? KIND_ICON[cap.aiKind]
      : FileText;

  return (
    <li className="surface-flat group flex items-start gap-2.5 px-3 py-3 sm:gap-3 sm:px-4">
      {/* Icon */}
      <span className="bg-bg-sunken text-subtle-foreground mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md">
        <KindIcon className="size-4" aria-hidden />
      </span>

      {/* Content */}
      <div className="min-w-0 flex-1">
        {/* A capture has no detail view, so the text cut to one or two lines
            here could not be read anywhere, though deciding what to do with a
            pending one depends on it. */}
        {cap.aiSummary && cap.aiSummary !== cap.raw ? (
          <p className="text-foreground text-sm font-medium wrap-anywhere">{cap.aiSummary}</p>
        ) : null}
        <ExpandableText text={cap.raw} limit={160} name={captureLabel} />
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          {/* Status chip */}
          <span className={cn('rounded-md px-2 py-0.5 text-[10px] font-semibold', statusClass)}>
            {statusLabel}
          </span>

          {/* Route chip */}
          {routedTaskId ? (
            <button
              type="button"
              onClick={() => openEdit(routedTaskId)}
              className="bg-bg-sunken text-primary hover:bg-accent inline-flex min-h-8 items-center rounded-md px-2 text-[10px] font-medium"
            >
              Open task
              <span className="sr-only"> from {captureLabel}</span>
            </button>
          ) : routeLabel ? (
            <span className="bg-bg-sunken text-muted-foreground rounded-md px-2 py-0.5 text-[10px]">
              {routeLabel}
            </span>
          ) : null}

          {/* Source chip */}
          <span className="text-subtle-foreground font-mono text-[10px] tracking-[0.12em] uppercase">
            via {cap.source}
          </span>

          {/* Time */}
          <span className="text-subtle-foreground ml-auto font-mono text-[10px]">
            {relativeTimeLabel(cap.createdAt, now) ?? ''}
          </span>
        </div>
        {error ? (
          <p role="alert" className="text-destructive mt-1.5 text-xs">
            {error}
          </p>
        ) : null}
      </div>

      {/* Actions */}
      <div className="flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
        {cap.status !== 'dismissed' ? (
          <button
            type="button"
            title="Dismiss"
            aria-label={`Dismiss capture: ${captureLabel}`}
            data-removal-focus="dismiss"
            onClick={(event) =>
              void run(
                event.currentTarget,
                () => dismissCapture(cap.id),
                'Could not dismiss this capture.',
              )
            }
            className="text-subtle-foreground hover:bg-bg-sunken hover:text-foreground flex size-10 items-center justify-center rounded-md sm:size-8"
          >
            <X className="size-4" aria-hidden />
          </button>
        ) : (
          <button
            type="button"
            title="Move back to pending"
            aria-label={`Move capture back to pending: ${captureLabel}`}
            data-removal-focus="restore"
            onClick={(event) =>
              void run(
                event.currentTarget,
                () => restoreCapture(cap.id),
                'Could not move this capture back to pending.',
              )
            }
            className="text-subtle-foreground hover:bg-bg-sunken hover:text-foreground flex size-10 items-center justify-center rounded-md sm:size-8"
          >
            <Undo2 className="size-4" aria-hidden />
          </button>
        )}
        <button
          type="button"
          title={confirmingDelete ? 'Click again to confirm' : 'Delete'}
          aria-label={
            confirmingDelete
              ? `Delete capture: ${captureLabel}. Activate again to confirm`
              : `Delete capture: ${captureLabel}`
          }
          data-removal-focus="delete"
          onClick={handleDelete}
          onBlur={() => setConfirmingDelete(false)}
          className={cn(
            'flex size-10 items-center justify-center rounded-md transition-colors sm:size-8',
            confirmingDelete
              ? 'bg-destructive text-destructive-foreground'
              : 'text-subtle-foreground hover:bg-destructive/10 hover:text-destructive',
          )}
        >
          <Trash2 className="size-4" aria-hidden />
        </button>
      </div>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                 */
/* ------------------------------------------------------------------ */

export default function InboxPage() {
  const openWorkLogger = useAppStore((state) => state.openWorkLogger);
  const [filter, setFilter] = useState<CaptureFilter>('pending');
  // Measured during render alone, a capture's age only moved when the list
  // re-rendered for another reason, so one taken while the inbox was open kept
  // reading "less than a minute ago".
  const now = useNow();
  const captures = useLiveQuery(async () => {
    const db = getDb();
    const all = await db.captures.toArray();
    return all.filter((c) => !c.deletedAt).sort(compareCaptureRecency);
  });

  const pending = captures?.filter((c) => c.status === 'pending').length ?? 0;
  const visibleCaptures = captures?.filter(
    (capture) => filter === 'all' || capture.status === filter,
  );
  const { containerRef, remember, forget } = useRemovalFocus<HTMLDivElement>(visibleCaptures);

  const meta =
    pending > 0 ? (
      <span className="bg-primary text-primary-foreground rounded-full px-2 py-0.5 font-mono text-[10px]">
        {pending} pending
      </span>
    ) : null;

  return (
    <ViewShell
      eyebrow="Plan"
      title="Inbox"
      subtitle="Review captured work, route it, and keep the queue clear."
      meta={meta}
      compactHeader
      fullWidth
    >
      <div ref={containerRef} tabIndex={-1}>
        {captures === undefined ? (
          <SkeletonRows />
        ) : captures.length === 0 ? (
          <EmptyState onCapture={() => openWorkLogger('task')} />
        ) : (
          <div className="flex flex-col gap-3">
            <div
              role="group"
              aria-label="Inbox status"
              className="bg-bg-sunken grid grid-cols-4 gap-0.5 rounded-lg border p-0.5 sm:w-fit"
            >
              {CAPTURE_FILTERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={filter === item.id}
                  onClick={() => setFilter(item.id)}
                  className={cn(
                    'min-h-10 rounded-md px-2 text-[11px] font-medium transition-colors sm:min-h-8 sm:px-3 sm:text-xs',
                    filter === item.id
                      ? 'bg-card text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
            {visibleCaptures?.length ? (
              <ul className="flex flex-col gap-2">
                {visibleCaptures.map((cap) => (
                  <CaptureRow
                    key={cap.id}
                    cap={cap}
                    now={now}
                    removalFocus={{ remember, forget }}
                  />
                ))}
              </ul>
            ) : (
              <div className="text-muted-foreground flex min-h-32 items-center justify-center rounded-lg border border-dashed px-4 text-center text-sm">
                No {filter} captures.
              </div>
            )}
          </div>
        )}
      </div>
    </ViewShell>
  );
}

function SkeletonRows() {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading captures</span>
      <ul className="flex flex-col gap-2" aria-hidden>
        {[1, 2, 3].map((i) => (
          <li key={i} className="surface-flat bg-bg-sunken h-16 animate-pulse" />
        ))}
      </ul>
    </div>
  );
}

function EmptyState({ onCapture }: { onCapture: () => void }) {
  return (
    <div className="surface flex min-h-40 flex-col items-center justify-center gap-2 p-6 text-center">
      <span className="bg-bg-sunken text-subtle-foreground flex size-9 items-center justify-center rounded-lg">
        <Inbox className="size-4" aria-hidden />
      </span>
      <p className="text-foreground text-sm font-semibold">Inbox cleared</p>
      <p className="text-muted-foreground max-w-xs text-xs">
        Capture the next task before it gets lost.
      </p>
      <button
        type="button"
        onClick={onCapture}
        className="bg-primary text-primary-foreground mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-md px-4 text-xs font-semibold"
      >
        <Plus className="size-3.5" aria-hidden />
        Capture task
      </button>
    </div>
  );
}
