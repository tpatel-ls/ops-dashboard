'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Check, Star } from 'lucide-react';
import { getDb } from '@ops-dashboard/core';
import { setTaskStatus, updateTask } from '@/lib/tasks';
import { useAppStore } from '@/lib/app-store';
import { hapticSuccess } from '@/lib/haptics';
import { DAILY_MISSION_SLOTS, dailyMissionTasks } from '@/lib/task-dates';
import { cn } from '@ops-dashboard/ui';
import { PRIORITY_LABELS } from '@/lib/priority-label';
import { saveErrorMessage } from '@/lib/save-error';
import { useRemovalFocus } from '@/lib/use-removal-focus';
import { LoadingStatus } from '@/components/loading-status';

const PRIORITY_COLOR: Record<number, string> = {
  0: 'transparent',
  1: 'var(--color-priority-low)',
  2: 'var(--color-priority-med)',
  3: 'var(--color-priority-urgent)',
};

export function TopThree() {
  const tasks = useLiveQuery(async () => {
    return dailyMissionTasks(await getDb().tasks.toArray());
  });

  const openEdit = useAppStore((s) => s.openEdit);

  // Completing and unstarring used to be fired and forgotten, so a rejected
  // write was an unhandled rejection and the task simply stayed pinned.
  const [error, setError] = useState<string | null>(null);

  async function run(write: () => Promise<unknown>, failure: string) {
    setError(null);
    try {
      await write();
    } catch (err) {
      setError(saveErrorMessage(failure, err));
    }
  }

  // Completing or unstarring takes the task out of the mission, and the
  // focused button with it, so hand focus on to the next pinned task.
  const { containerRef, remember, forget } = useRemovalFocus<HTMLElement>(tasks);

  async function runRemoval(trigger: HTMLElement, write: () => Promise<unknown>, failure: string) {
    remember(trigger);
    await run(
      () =>
        write().catch((err: unknown) => {
          forget();
          throw err;
        }),
      failure,
    );
  }

  return (
    <section ref={containerRef} tabIndex={-1}>
      <div className="mb-2.5 flex items-center gap-2">
        <h2 className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
          Daily mission
        </h2>
        <Star className="text-primary size-3" fill="currentColor" aria-hidden />
        {tasks !== undefined ? (
          <span className="bg-card text-muted-foreground ml-auto rounded-full border px-2 py-0.5 font-mono text-[10px] tabular-nums">
            <span aria-hidden>
              {tasks.length}/{DAILY_MISSION_SLOTS} slots
            </span>
            <span className="sr-only">
              {tasks.length} of {DAILY_MISSION_SLOTS} slots filled
            </span>
          </span>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="text-destructive mb-2 text-xs">
          {error}
        </p>
      ) : null}

      {tasks === undefined ? (
        <LoadingStatus label="Loading top tasks">
          <div className="surface-flat h-[96px] animate-pulse" />
        </LoadingStatus>
      ) : tasks.length === 0 ? (
        <div className="surface flex min-h-[80px] items-center justify-center gap-2 px-5 py-4 text-center">
          <Star className="text-muted-foreground size-4" aria-hidden />
          <p className="text-muted-foreground text-sm">
            Star up to three tasks to pin them here as your daily focus.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {tasks.map((task, index) => {
            const priorityColor = PRIORITY_COLOR[task.priority] ?? 'transparent';
            const prioritized = priorityColor !== 'transparent';
            return (
              <li
                key={task.id}
                className={cn(
                  'surface group relative flex items-center gap-2 px-3 py-2 transition-all sm:gap-3 sm:px-4',
                  'hover:border-border-strong hover:shadow-[0_6px_24px_-14px_rgba(0,0,0,0.5)]',
                )}
              >
                {/* priority bar: the only priority cue in this list, so it is
                    named like the priority chip in the open tasks list. */}
                <span
                  {...(prioritized
                    ? { role: 'img', 'aria-label': `${PRIORITY_LABELS[task.priority]} priority` }
                    : { 'aria-hidden': true })}
                  className="absolute inset-y-2 left-0 w-[3px] rounded-r-full"
                  style={{
                    background: priorityColor,
                    opacity: task.priority === 0 ? 0 : 1,
                  }}
                />

                <span className="bg-bg-sunken text-subtle-foreground hidden size-6 shrink-0 items-center justify-center rounded-full font-mono text-[10px] sm:inline-flex">
                  {index + 1}
                </span>

                {/* check-off button */}
                <button
                  type="button"
                  onClick={(event) => {
                    hapticSuccess();
                    void runRemoval(
                      event.currentTarget,
                      () => setTaskStatus(task.id, 'done'),
                      'Could not complete this task.',
                    );
                  }}
                  data-removal-focus="complete"
                  className="border-border-strong hover:border-primary hover:bg-primary/10 hover:text-primary inline-flex size-9 shrink-0 items-center justify-center rounded-full border text-transparent transition-all"
                  aria-label={`Complete ${task.title}`}
                >
                  <Check className="size-3" strokeWidth={3} aria-hidden />
                </button>

                <button
                  type="button"
                  onClick={() => openEdit(task.id)}
                  className="hover:text-primary min-w-0 flex-1 truncate py-2 text-left text-[14px] leading-5 font-medium"
                >
                  {task.title}
                </button>

                {/* unstar button */}
                <button
                  type="button"
                  onClick={(event) =>
                    void runRemoval(
                      event.currentTarget,
                      () => updateTask(task.id, { starred: false }),
                      'Could not remove this task from the daily mission.',
                    )
                  }
                  data-removal-focus="unstar"
                  className="text-primary hover:bg-accent inline-flex size-9 shrink-0 items-center justify-center rounded-md opacity-80 transition-colors hover:opacity-100"
                  aria-label={`Remove ${task.title} from daily mission`}
                >
                  <Star className="size-4" fill="currentColor" aria-hidden />
                </button>
              </li>
            );
          })}

          {tasks.length < DAILY_MISSION_SLOTS && (
            <li className="surface-flat flex items-center gap-2 px-4 py-2.5">
              <Star className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
              <span className="text-muted-foreground text-xs">
                Star {DAILY_MISSION_SLOTS - tasks.length} more task
                {DAILY_MISSION_SLOTS - tasks.length === 1 ? '' : 's'} to fill your top three.
              </span>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
