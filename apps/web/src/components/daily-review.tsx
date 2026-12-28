'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { addDays, format, parseISO } from 'date-fns';
import { CheckCircle2, ListChecks, MoonStar, X } from 'lucide-react';
import { getDb, isoDay, todayIso } from '@ops-dashboard/core';
import type { Task } from '@ops-dashboard/core';
import { useAppStore } from '@/lib/app-store';
import { wrapTabFocus } from '@/lib/focus-trap';
import { useModalLayer } from '@/lib/modal-layer';
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock';
import { rollForwardTasks, taskCompletedOn, taskNeedsRollForward } from '@/lib/daily-review';
import { saveErrorMessage } from '@/lib/save-error';
import { compareTasksByCommitment, taskCommitmentDay } from '@/lib/task-dates';
import { taskDateLabel } from '@/lib/task-presentation';
import { updateTask } from '@/lib/tasks';

export function DailyReviewDialog() {
  const open = useAppStore((s) => s.reviewOpen);
  const close = useAppStore((s) => s.closeReview);

  if (!open) return null;
  return <DailyReview onClose={close} />;
}

function DailyReview({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  // The review covers the day it was opened on. Reading the clock again at
  // render or click time split one review across two days: opened at 23:59 and
  // confirmed after midnight, it listed the old day's tasks but rolled them to
  // the day after the new one, skipping a day.
  const [today] = useState(todayIso);
  const reviewDate = parseISO(today);
  const summary = useLiveQuery(async () => {
    const all = await getDb().tasks.toArray();
    const completedToday = all.filter((task) => taskCompletedOn(task, today));
    // Longest slipped first, then by priority. The list shows eight rows, and in
    // database order those were whichever tasks were created first.
    const slipped = all
      .filter((task) => taskNeedsRollForward(task, today))
      .sort(compareTasksByCommitment);
    return { completedToday, slipped };
  });
  const [rolling, setRolling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useBodyScrollLock();
  const isTopLayer = useModalLayer();

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    window.requestAnimationFrame(() => closeRef.current?.focus());
    return () => previousFocus?.focus();
  }, []);

  // Listen on the document, as the other overlays do. A handler on the dialog
  // itself missed every key pressed while focus was on the page body, which is
  // where it goes after a click on the dialog's text or when "Roll all forward"
  // disables itself, so Tab then walked the page behind the dialog.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!isTopLayer(event)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      wrapTabFocus(event, dialogRef.current);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isTopLayer, onClose]);

  async function rollForward() {
    if (!summary?.slipped || rolling) return;
    setRolling(true);
    setError(null);
    try {
      const tomorrow = isoDay(addDays(reviewDate, 1));
      const failures = await rollForwardTasks(summary.slipped, today, tomorrow, updateTask);
      if (failures.length === 0) {
        onClose();
        return;
      }
      const titles = failures.map(({ task }) => `"${task.title}"`).join(', ');
      setError(saveErrorMessage(`Could not roll ${titles} forward.`, failures[0]!.error));
    } catch {
      setError('Could not roll every task forward. Review your tasks and try again.');
    } finally {
      setRolling(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="surface w-full max-w-lg overflow-hidden"
      >
        <header className="border-hairline border-b px-6 py-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-subtle-foreground flex items-center gap-2 font-mono text-[10px] tracking-[0.22em] uppercase">
                <MoonStar className="size-3.5" /> Daily review
              </div>
              <h2 id={titleId} className="mt-1 text-xl font-semibold tracking-tight">
                {format(reviewDate, 'EEEE, MMMM d')}
              </h2>
            </div>
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label="Close daily review"
              className="text-muted-foreground hover:bg-accent hover:text-foreground -mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-lg"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
        </header>
        <div className="divide-border border-hairline grid grid-cols-2 divide-x border-b">
          <Stat
            label="Done today"
            value={summary?.completedToday.length ?? '-'}
            icon={CheckCircle2}
            tone="text-success"
          />
          <Stat
            label="Slipped"
            value={summary?.slipped.length ?? '-'}
            icon={ListChecks}
            tone="text-priority-urgent"
          />
        </div>
        <div className="max-h-72 scrollbar-thin overflow-y-auto p-5">
          {summary?.slipped.length ? (
            <>
              <h3 className="text-subtle-foreground mb-2 font-mono text-[10px] tracking-[0.18em] uppercase">
                Roll to tomorrow?
              </h3>
              <ul className="flex flex-col gap-1">
                {summary.slipped.slice(0, 8).map((t) => (
                  <SlipRow key={t.id} task={t} today={today} />
                ))}
              </ul>
              {summary.slipped.length > 8 ? (
                <div className="text-muted-foreground mt-2 text-xs">
                  And {summary.slipped.length - 8} more.
                </div>
              ) : null}
            </>
          ) : summary === undefined ? (
            // Before the first read the counts were 0 and this praised a day
            // whose tasks had not been looked at yet.
            <div role="status" className="text-muted-foreground text-sm">
              Loading today&apos;s tasks.
            </div>
          ) : (
            <div className="text-muted-foreground text-sm">Nothing slipped. Solid day.</div>
          )}
        </div>
        <footer className="border-hairline flex items-center justify-end gap-2 border-t px-5 py-3">
          {error ? (
            <p role="alert" className="text-destructive mr-auto text-xs">
              {error}
            </p>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="bg-card text-muted-foreground hover:text-foreground min-h-11 rounded-md border px-3 text-sm"
          >
            Skip
          </button>
          <button
            type="button"
            disabled={!summary?.slipped.length || rolling}
            onClick={rollForward}
            className="bg-primary text-primary-foreground min-h-11 rounded-md px-3 text-sm font-medium disabled:opacity-50"
          >
            Roll all forward
          </button>
        </footer>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string;
  /** '-' until the tasks are read, rather than a confident 0. */
  value: number | '-';
  icon: typeof MoonStar;
  tone: string;
}) {
  return (
    <div className="flex items-center gap-3 px-5 py-4">
      <Icon className={`size-5 ${tone}`} aria-hidden />
      <div>
        <div className="font-mono text-2xl tabular-nums">{value}</div>
        <div className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
          {label}
        </div>
      </div>
    </div>
  );
}

function SlipRow({ task, today }: { task: Task; today: string }) {
  // The day the task slipped from: the earlier of its plan and its deadline.
  // Reading `scheduledFor` alone left a task that slipped on its deadline with
  // no day at all, or with a later planned day ("Fri") that hid why it was
  // listed.
  const slippedDay = taskCommitmentDay(task);
  return (
    <li className="surface-flat flex items-center gap-2 px-3 py-1.5 text-sm">
      <span className="bg-priority-urgent size-1.5 rounded-full" aria-hidden />
      <span className="truncate">{task.title}</span>
      {slippedDay ? (
        // The same day label as the task lists ("Yesterday", "Overdue · Dec 3"),
        // not the stored ISO day, which read "2026-12-03" here and nowhere else.
        <span className="text-subtle-foreground ml-auto shrink-0 font-mono text-[11px]">
          {taskDateLabel(slippedDay, today, false)}
        </span>
      ) : null}
    </li>
  );
}
