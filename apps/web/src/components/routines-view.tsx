'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Archive, ChevronDown, ChevronUp, Check, Flame, Pencil, Trash2 } from 'lucide-react';
import { getDb } from '@ops-dashboard/core';
import type { Domain, Routine, RoutineCheck } from '@ops-dashboard/core';
import {
  archiveRoutine,
  restoreRoutine,
  computeStreak,
  deleteRoutine,
  fixedRoutineProgressLabel,
  isRoutineActiveOn,
  isRoutineDoneOn,
  toggleRoutineCheck,
} from '@/lib/routines';
import { cn } from '@ops-dashboard/ui';
import { knownValue } from '@/lib/known-value';
import { useToday } from '@/lib/use-today';
import { RoutineForm } from '@/components/routine-form';
import { RoutineEditForm } from '@/components/routine-edit-form';
import { LoadingStatus } from '@/components/loading-status';
import { countLabel } from '@/lib/count-label';
import { saveErrorMessage } from '@/lib/save-error';
import { useRemovalFocus, type RemovalFocus } from '@/lib/use-removal-focus';
import { useFollowFocus, type FollowFocus } from '@/lib/use-follow-focus';
import { useReturnFocus } from '@/lib/use-return-focus';

/* ─── helpers ─────────────────────────────────────────────────── */

const TIME_OF_DAY_LABELS: Record<string, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  anytime: 'Anytime',
};

const TIME_OF_DAY_ORDER = ['morning', 'afternoon', 'evening', 'anytime'];

/* ─── RoutineCard ──────────────────────────────────────────────── */

interface RoutineCardProps {
  routine: Routine;
  checks: RoutineCheck[];
  domains: Domain[];
  today: string;
  removalFocus?: RemovalFocus;
  moveFocus: FollowFocus;
}

function RoutineCard({
  routine,
  checks,
  domains,
  today,
  removalFocus,
  moveFocus,
}: RoutineCardProps) {
  const domain = domains.find((candidate) => candidate.id === routine.domainId);
  const [editing, setEditing] = useState(false);
  // The form replaces the card's content, the Edit button included.
  const editButtonRef = useReturnFocus<HTMLButtonElement>(editing);
  const doneToday = isRoutineDoneOn(checks, routine.id, today);
  // toggleRoutineCheck refuses a day outside the routine's start and end, so a
  // finished fixed routine must not offer a check that can only fail.
  const activeToday = isRoutineActiveOn(routine, today);
  const routineChecks = checks.filter((c) => c.routineId === routine.id);
  const streak = computeStreak(routineChecks, today);

  // Fixed-kind progress. `startDate` is validated on local writes but sync
  // casts rows in unchecked, so an unreadable day falls back to "ongoing".
  const progressLabel = fixedRoutineProgressLabel(routine, today);

  const [confirming, setConfirming] = useState(false);
  // An archived routine can no longer be checked in, and days missed while it
  // is archived break its streak. Ask for a second activation like a delete
  // does.
  const [confirmingArchive, setConfirmingArchive] = useState(false);

  // The check, archive, and delete writes had no catch, so a rejection (the
  // check is refused outside the routine's days, for one) escaped unhandled
  // and the button looked like it did nothing.
  const [error, setError] = useState<string | null>(null);

  async function run(write: () => Promise<unknown>, failure: string) {
    setError(null);
    try {
      await write();
    } catch (err) {
      setError(saveErrorMessage(failure, err));
    }
  }

  async function handleToggle() {
    await run(
      () => toggleRoutineCheck(routine.id, today, !doneToday),
      "Could not update today's check-in.",
    );
  }

  // An archived or deleted routine leaves the active list and takes the
  // focused button with it, so hand focus on to the next routine.
  async function runRemoval(trigger: HTMLElement, write: () => Promise<unknown>, failure: string) {
    removalFocus?.remember(trigger);
    await run(
      () =>
        write().catch((err: unknown) => {
          removalFocus?.forget();
          throw err;
        }),
      failure,
    );
  }

  async function handleArchive(event: React.MouseEvent<HTMLButtonElement>) {
    if (!confirmingArchive) {
      setConfirmingArchive(true);
      return;
    }
    setConfirmingArchive(false);
    await runRemoval(
      event.currentTarget,
      () => archiveRoutine(routine.id),
      'Could not archive this routine.',
    );
  }

  async function handleDelete(event: React.MouseEvent<HTMLButtonElement>) {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    await runRemoval(
      event.currentTarget,
      () => deleteRoutine(routine.id),
      'Could not delete this routine.',
    );
  }

  if (editing) {
    return (
      <li className="surface-flat flex px-4 py-3">
        <RoutineEditForm
          routine={routine}
          domains={domains}
          moveFocus={moveFocus}
          onDone={() => setEditing(false)}
        />
      </li>
    );
  }

  return (
    <li
      className={cn(
        'surface-flat group relative flex items-start gap-3 px-4 py-3 transition-all',
        'hover:border-border-strong hover:shadow-[0_4px_18px_-12px_rgba(0,0,0,0.35)]',
        doneToday && 'opacity-75',
      )}
    >
      {/* Today checkbox */}
      <button
        type="button"
        onClick={handleToggle}
        disabled={!activeToday}
        aria-label={
          activeToday
            ? `${doneToday ? 'Mark as not done' : 'Mark as done today'}: ${routine.name}`
            : `Not active today: ${routine.name}`
        }
        className={cn(
          'mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full border transition-all',
          !activeToday && 'cursor-not-allowed opacity-40',
          doneToday
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border-strong hover:border-primary hover:bg-primary/10 text-transparent',
        )}
      >
        <Check className="size-3" strokeWidth={3} aria-hidden />
      </button>

      {/* Main content */}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              'text-[14px] leading-5 font-medium',
              doneToday && 'text-muted-foreground decoration-muted-foreground/50 line-through',
            )}
          >
            {routine.name}
          </span>

          {/* Kind badge */}
          {progressLabel !== undefined ? (
            <span className="bg-primary-soft text-primary rounded-full px-2 py-0.5 font-mono text-[10px] tracking-[0.14em] uppercase">
              {progressLabel}
            </span>
          ) : (
            <span className="bg-accent text-accent-foreground rounded-full px-2 py-0.5 font-mono text-[10px] tracking-[0.14em] uppercase">
              ongoing
            </span>
          )}

          {/* Domain chip */}
          {domain && (
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] tracking-[0.12em]"
              style={{
                background: domain.color
                  ? `color-mix(in oklch, ${domain.color} 15%, transparent)`
                  : undefined,
                color: domain.color ?? 'inherit',
              }}
            >
              {domain.icon && <span aria-hidden>{domain.icon}</span>}
              {domain.name}
            </span>
          )}
        </div>

        {/* Streak */}
        <div className="text-subtle-foreground mt-1 flex items-center gap-1 font-mono text-[11px]">
          <Flame
            className={cn('size-3', streak > 0 ? 'text-warning' : 'text-subtle-foreground')}
            aria-hidden
          />
          <span>{streak > 0 ? `${streak} day streak` : 'No streak yet'}</span>
        </div>

        {error ? (
          <p role="alert" className="text-destructive mt-1 text-xs">
            {error}
          </p>
        ) : null}
      </div>

      {/* Actions (visible on hover) */}
      <div className="flex items-center gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
        <button
          ref={editButtonRef}
          type="button"
          onClick={() => setEditing(true)}
          data-follow-focus={`${routine.id}-edit`}
          className="text-muted-foreground hover:text-foreground inline-flex size-7 items-center justify-center rounded-md transition-colors"
          aria-label={`Edit routine: ${routine.name}`}
          title="Edit"
        >
          <Pencil className="size-3.5" aria-hidden />
        </button>
        <button
          type="button"
          onClick={handleArchive}
          onBlur={() => setConfirmingArchive(false)}
          data-removal-focus="archive"
          className={cn(
            'inline-flex size-7 items-center justify-center rounded-md transition-colors',
            confirmingArchive
              ? 'bg-destructive text-destructive-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
          aria-label={`${confirmingArchive ? 'Confirm archive' : 'Archive routine'}: ${routine.name}`}
          title={confirmingArchive ? 'Click again to confirm' : 'Archive'}
        >
          <Archive className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={handleDelete}
          onBlur={() => setConfirming(false)}
          data-removal-focus="delete"
          className={cn(
            'inline-flex size-7 items-center justify-center rounded-md transition-colors',
            confirming
              ? 'bg-destructive text-destructive-foreground'
              : 'text-muted-foreground hover:text-destructive',
          )}
          aria-label={`${confirming ? 'Confirm delete' : 'Delete routine'}: ${routine.name}`}
          title={confirming ? 'Click again to confirm' : 'Delete'}
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>
    </li>
  );
}

/* ─── TimeOfDaySection ─────────────────────────────────────────── */

interface TimeOfDaySectionProps {
  label: string;
  routines: Routine[];
  checks: RoutineCheck[];
  domains: Domain[];
  today: string;
  removalFocus: RemovalFocus;
  moveFocus: FollowFocus;
}

function TimeOfDaySection({
  label,
  routines,
  checks,
  domains,
  today,
  removalFocus,
  moveFocus,
}: TimeOfDaySectionProps) {
  if (routines.length === 0) return null;

  const doneCount = routines.filter((r) => isRoutineDoneOn(checks, r.id, today)).length;

  return (
    <section className="grid gap-2">
      <div className="flex items-center gap-3">
        <h2 className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
          {label}
        </h2>
        <div className="hairline flex-1 border-t" aria-hidden />
        <div className="text-subtle-foreground font-mono text-[10px] tabular-nums">
          <span aria-hidden>
            {doneCount}/{routines.length}
          </span>
          <span className="sr-only">
            {doneCount} of {countLabel(routines.length, 'routine')} done today
          </span>
        </div>
      </div>
      <ul className="grid gap-1.5">
        {routines.map((r) => (
          <RoutineCard
            key={r.id}
            routine={r}
            checks={checks}
            domains={domains}
            today={today}
            removalFocus={removalFocus}
            moveFocus={moveFocus}
          />
        ))}
      </ul>
    </section>
  );
}

/* ─── ArchivedSection ──────────────────────────────────────────── */

function ArchivedRoutineRow({
  routine,
  removalFocus,
}: {
  routine: Routine;
  removalFocus: RemovalFocus;
}) {
  const [error, setError] = useState<string | null>(null);

  async function handleRestore(trigger: HTMLButtonElement) {
    setError(null);
    // A restored routine leaves this list and takes the focused button with it.
    removalFocus.remember(trigger);
    try {
      await restoreRoutine(routine.id);
    } catch (err) {
      removalFocus.forget();
      setError(saveErrorMessage('Could not restore this routine.', err));
    }
  }

  return (
    <li className="surface-flat flex flex-wrap items-center gap-3 px-4 py-3">
      <span className="size-5 shrink-0" aria-hidden />
      <span className="text-muted-foreground flex-1 text-[13px] line-through opacity-60">
        {routine.name}
      </span>
      <button
        type="button"
        onClick={(event) => void handleRestore(event.currentTarget)}
        data-removal-focus="restore"
        aria-label={`Restore ${routine.name}`}
        className="text-muted-foreground hover:bg-accent hover:text-foreground h-9 shrink-0 rounded-md px-3 text-xs"
      >
        Restore
      </button>
      {error ? (
        <p role="alert" className="text-destructive basis-full text-xs">
          {error}
        </p>
      ) : null}
    </li>
  );
}

interface ArchivedSectionProps {
  routines: Routine[];
  removalFocus: RemovalFocus;
}

function ArchivedSection({ routines, removalFocus }: ArchivedSectionProps) {
  const [expanded, setExpanded] = useState(false);

  if (routines.length === 0) return null;

  return (
    <div className="mt-4 grid gap-2">
      <h2>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex w-full items-center gap-2 text-left"
        >
          <span className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
            Archived ({routines.length})
          </span>
          {expanded ? (
            <ChevronUp className="text-subtle-foreground size-3" aria-hidden />
          ) : (
            <ChevronDown className="text-subtle-foreground size-3" aria-hidden />
          )}
        </button>
      </h2>

      {expanded && (
        <ul className="grid gap-1.5">
          {routines.map((r) => (
            <ArchivedRoutineRow key={r.id} routine={r} removalFocus={removalFocus} />
          ))}
        </ul>
      )}
    </div>
  );
}

/* ─── RoutinesView (main export) ────────────────────────────────── */

export function RoutinesView() {
  // Follow the clock past midnight: a render-time todayIso() kept the old day
  // on a page left open, so the toggle marked yesterday's routine done.
  const today = useToday();

  const data = useLiveQuery(async () => {
    const db = getDb();
    const [allRoutines, allChecks, allDomains] = await Promise.all([
      db.routines.toArray(),
      db.routineChecks.toArray(),
      db.domains.toArray(),
    ]);

    const routines = allRoutines.filter((r) => !r.deletedAt);
    const checks = allChecks.filter((c) => !c.deletedAt);
    const domains = allDomains.filter((d) => !d.deletedAt);

    return { routines, checks, domains };
  });
  const { containerRef, remember, forget } = useRemovalFocus<HTMLDivElement>(data?.routines);
  // A new time of day files the routine under another heading, which mounts
  // its card again there.
  const {
    containerRef: moveFocusRef,
    follow,
    forget: forgetMove,
  } = useFollowFocus<HTMLDivElement>(data?.routines);

  if (data === undefined) {
    return (
      <LoadingStatus label="Loading routines">
        <SkeletonRows />
      </LoadingStatus>
    );
  }

  const { routines, checks, domains } = data;

  const active = routines.filter((r) => !r.archivedAt);
  const archived = routines.filter((r) => !!r.archivedAt);

  // Group active routines by timeOfDay
  const grouped = TIME_OF_DAY_ORDER.reduce<Record<string, Routine[]>>((acc, tod) => {
    acc[tod] = active.filter((r) => knownValue(r.timeOfDay, TIME_OF_DAY_ORDER, 'anytime') === tod);
    return acc;
  }, {});

  const hasActive = active.length > 0;

  return (
    <div ref={containerRef} tabIndex={-1} className="grid gap-6">
      {/* Create form */}
      <RoutineForm />

      {/* Empty state */}
      {!hasActive && archived.length === 0 && (
        <div className="surface flex min-h-60 flex-col items-center justify-center gap-3 p-10 text-center">
          <div className="text-subtle-foreground font-mono text-[10px] tracking-[0.22em] uppercase">
            Routines
          </div>
          <h2 className="text-xl font-semibold tracking-tight">A clean slate.</h2>
          <p className="text-muted-foreground max-w-sm text-sm">
            Build daily habits - morning stretches, evening reviews, or a 30-day challenge. Track
            your streaks and stay consistent.
          </p>
        </div>
      )}

      {/* Active routines grouped by time of day */}
      {hasActive && (
        <div ref={moveFocusRef} className="grid gap-6">
          {TIME_OF_DAY_ORDER.map((tod) => (
            <TimeOfDaySection
              key={tod}
              label={TIME_OF_DAY_LABELS[tod] ?? tod}
              routines={grouped[tod] ?? []}
              checks={checks}
              domains={domains}
              today={today}
              removalFocus={{ remember, forget }}
              moveFocus={{ follow, forget: forgetMove }}
            />
          ))}
        </div>
      )}

      {/* Archived */}
      <ArchivedSection routines={archived} removalFocus={{ remember, forget }} />
    </div>
  );
}

/* ─── Skeleton ─────────────────────────────────────────────────── */

function SkeletonRows() {
  return (
    <div className="grid gap-6">
      {['Morning', 'Anytime'].map((label) => (
        <section key={label} className="grid gap-2">
          <div className="flex items-center gap-3">
            <div className="bg-border h-3 w-16 animate-pulse rounded" />
            <div className="hairline flex-1 border-t" />
          </div>
          <ul className="grid gap-1.5">
            {Array.from({ length: label === 'Morning' ? 2 : 1 }).map((_, i) => (
              <li
                key={i}
                className="surface-flat h-14 animate-pulse"
                style={{ animationDelay: `${i * 80}ms` }}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
