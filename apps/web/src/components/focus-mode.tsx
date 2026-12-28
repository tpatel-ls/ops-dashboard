'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Pause, Play, RotateCcw, Square, X } from 'lucide-react';
import { getDb } from '@ops-dashboard/core';
import type { Task } from '@ops-dashboard/core';
import { useAppStore } from '@/lib/app-store';
import { wrapTabFocus } from '@/lib/focus-trap';
import { useModalLayer } from '@/lib/modal-layer';
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock';
import { taskNeedsAttentionBy } from '@/lib/task-dates';
import {
  accumulatedFocusMinutes,
  elapsedSessionMinutes,
  elapsedSessionMs,
  secondsRemaining,
} from '@/lib/focus-timer';
import { setTaskStatus, updateTask } from '@/lib/tasks';
import { compareTasksBy } from '@/lib/task-query';
import { cn } from '@ops-dashboard/ui';
import { useLiveSettings } from '@/lib/use-settings';
import { useToday } from '@/lib/use-today';
import { countLabel } from '@/lib/count-label';
import { saveErrorMessage } from '@/lib/save-error';

type Phase = 'focus' | 'break';

export function FocusMode() {
  const open = useAppStore((s) => s.focusOpen);
  const close = useAppStore((s) => s.closeFocus);
  const settings = useLiveSettings();
  const focusMin = settings.pomodoroFocusMinutes;
  const breakMin = settings.pomodoroBreakMinutes;

  // Focus mode stays mounted in the app shell for the whole visit, so the
  // query must follow the day. Read once, it offered yesterday's scheduled
  // tasks when opened the next morning.
  const today = useToday();
  const candidates = useLiveQuery(async () => {
    const all = await getDb().tasks.toArray();
    return (
      all
        .filter(
          (t) =>
            !t.deletedAt &&
            t.status !== 'done' &&
            t.status !== 'archived' &&
            // Today's tasks as the Today stats count them: planned for today,
            // or due today or earlier. Reading the plan alone left out a task
            // that was only given a deadline.
            (taskNeedsAttentionBy(t, today) || t.status === 'doing'),
        )
        // Start takes the first of these when none is picked, so tasks of equal
        // priority must not fall back to database order: longest waiting first.
        .sort((a, b) => compareTasksBy('priority', a, b))
    );
  }, [today]);

  const [phase, setPhase] = useState<Phase>('focus');
  const [secondsLeft, setSecondsLeft] = useState(focusMin * 60);
  const [running, setRunning] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const exitButtonRef = useRef<HTMLButtonElement>(null);
  const timerButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const startedRef = useRef<number | null>(null);
  const elapsedRef = useRef(0);
  const deadlineRef = useRef<number | null>(null);

  const [saveError, setSaveError] = useState<string | null>(null);

  /**
   * Add the session to the task's focus time. Returns why that failed, or
   * null. A rejection used to escape `endSession` before it closed the
   * overlay, so with storage full Exit, End, and Escape all did nothing and
   * the full-screen dialog could not be left without a reload.
   */
  const recordFocusTime = useCallback(async (): Promise<string | null> => {
    const elapsedMs = elapsedSessionMs(elapsedRef.current, startedRef.current, Date.now());
    const elapsed = elapsedSessionMinutes(elapsedMs);
    startedRef.current = null;
    elapsedRef.current = 0;
    if (!activeId || elapsed === 0) return null;
    let title: string | undefined;
    try {
      const task = await getDb().tasks.get(activeId);
      if (!task) return null;
      title = task.title;
      await updateTask(activeId, {
        actualMinutes: accumulatedFocusMinutes(task.actualMinutes, elapsedMs),
      });
      return null;
    } catch (err) {
      const time = countLabel(elapsed, 'minute');
      return saveErrorMessage(
        title
          ? `Could not save ${time} of focus time to "${title}".`
          : `Could not save ${time} of focus time.`,
        err,
      );
    }
  }, [activeId]);

  const completePhase = useCallback(async () => {
    if (phase === 'focus') setSaveError(await recordFocusTime());
    else {
      startedRef.current = null;
      elapsedRef.current = 0;
    }
    setPhase((p) => (p === 'focus' ? 'break' : 'focus'));
  }, [phase, recordFocusTime]);

  const completeRef = useRef<() => void>(() => {});
  useEffect(() => {
    completeRef.current = completePhase;
  }, [completePhase]);

  const endSession = useCallback(async () => {
    setRunning(false);
    if (phase === 'focus') {
      // The session is already cleared, so a second exit leaves at once.
      const failure = await recordFocusTime();
      if (failure) {
        setSaveError(`${failure} Exit again to leave without saving it.`);
        return;
      }
    } else {
      startedRef.current = null;
      elapsedRef.current = 0;
    }
    setSaveError(null);
    setPhase('focus');
    setActiveId(null);
    setSecondsLeft(focusMin * 60);
    close();
  }, [close, focusMin, phase, recordFocusTime]);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSecondsLeft((phase === 'focus' ? focusMin : breakMin) * 60);
  }, [open, phase, focusMin, breakMin]);

  useEffect(() => {
    if (!running) return;
    // Measure against a wall-clock deadline. Counting one second per tick ran
    // long whenever the browser throttled the interval (a hidden tab), and
    // completing the phase inside a state updater ran that side effect twice
    // under Strict Mode, which flipped the phase straight back.
    const id = window.setInterval(() => {
      const deadline = deadlineRef.current;
      if (deadline === null) return;
      const remaining = secondsRemaining(deadline, Date.now());
      setSecondsLeft(remaining);
      if (remaining === 0) {
        window.clearInterval(id);
        deadlineRef.current = null;
        setRunning(false);
        completeRef.current();
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [running]);

  useBodyScrollLock(open);
  const isTopLayer = useModalLayer(open);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const focusFrame = window.requestAnimationFrame(() => exitButtonRef.current?.focus());
    function onKeyDown(event: KeyboardEvent) {
      if (!isTopLayer(event)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        void endSession();
        return;
      }
      wrapTabFocus(event, dialogRef.current);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [endSession, isTopLayer, open]);

  // Picking a task removes the list it was picked from, and the focused button
  // with it, so move focus to the timer control instead of the page body.
  useEffect(() => {
    if (!open || !activeId) return;
    const focused = document.activeElement;
    if (focused && focused !== document.body) return;
    timerButtonRef.current?.focus();
  }, [activeId, open]);

  if (!open) return null;

  function start(task?: Task) {
    if (task) {
      // The task in focus drops out of the choices when it is finished or
      // deleted elsewhere, and another can be picked mid-session. The minutes
      // so far belong to the first task: they were lost when the timer was
      // running and added to the new task when it was paused.
      if (phase === 'focus' && activeId && activeId !== task.id) {
        void recordFocusTime().then((failure) => {
          if (failure) setSaveError(failure);
        });
      }
      setActiveId(task.id);
      // Dropped, a refused write was an unhandled rejection: the task stayed
      // in its old column with nothing said. The timer runs either way, since
      // the focus time is saved to the task on its own when the session ends.
      setSaveError(null);
      setTaskStatus(task.id, 'doing').catch((err: unknown) => {
        setSaveError(
          `${saveErrorMessage(`Could not mark "${task.title}" as doing.`, err)} The focus timer is still running.`,
        );
      });
    }
    startedRef.current = Date.now();
    deadlineRef.current = startedRef.current + secondsLeft * 1000;
    setRunning(true);
  }

  function pause() {
    elapsedRef.current = elapsedSessionMs(elapsedRef.current, startedRef.current, Date.now());
    startedRef.current = null;
    deadlineRef.current = null;
    setRunning(false);
  }

  function reset() {
    setRunning(false);
    deadlineRef.current = null;
    startedRef.current = null;
    elapsedRef.current = 0;
    setSecondsLeft((phase === 'focus' ? focusMin : breakMin) * 60);
  }

  const total = (phase === 'focus' ? focusMin : breakMin) * 60;
  const progress = ((total - secondsLeft) / total) * 100;
  const mm = Math.floor(secondsLeft / 60)
    .toString()
    .padStart(2, '0');
  const ss = (secondsLeft % 60).toString().padStart(2, '0');
  const active = activeId ? candidates?.find((t) => t.id === activeId) : null;

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-50 flex overflow-y-auto bg-black/80 p-4 backdrop-blur"
      role="dialog"
      aria-modal="true"
      aria-label="Focus mode"
    >
      <button
        ref={exitButtonRef}
        type="button"
        onClick={() => void endSession()}
        className="bg-card text-muted-foreground hover:text-foreground fixed top-4 right-4 inline-flex size-11 items-center justify-center rounded-md border"
        aria-label="Exit focus mode"
      >
        <X className="size-4" />
      </button>
      <div className="m-auto flex min-h-full w-full max-w-xl flex-col items-center justify-center gap-5 py-12 sm:gap-8 sm:px-6">
        {/* A status, so the switch from focus to break (and back) is
            announced. The timer itself is not live, and the phase change was
            otherwise shown only by this pill's text and color. */}
        <div
          role="status"
          className={cn(
            'inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-[10px] tracking-[0.22em] uppercase',
            phase === 'focus'
              ? 'border-primary/30 bg-primary/10 text-primary'
              : 'border-success/30 bg-success/10 text-success',
          )}
        >
          <span className="live-dot size-1.5 rounded-full bg-current" aria-hidden />
          {phase === 'focus' ? 'Focus' : 'Break'} session
        </div>

        {saveError ? (
          <p
            role="alert"
            className="bg-card text-destructive max-w-md rounded-md border px-3 py-2 text-center text-sm"
          >
            {saveError}
          </p>
        ) : null}

        <div className="relative size-60 sm:size-72">
          <svg viewBox="0 0 100 100" className="size-full -rotate-90">
            <circle cx="50" cy="50" r="44" fill="none" stroke="var(--border)" strokeWidth="2" />
            <circle
              cx="50"
              cy="50"
              r="44"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={`${(progress / 100) * 2 * Math.PI * 44} ${2 * Math.PI * 44}`}
              className={phase === 'focus' ? 'text-primary' : 'text-success'}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <div
              className="font-mono text-5xl font-light tabular-nums sm:text-6xl"
              role="timer"
              aria-live="off"
            >
              {mm}:{ss}
            </div>
            {active ? (
              <div className="text-muted-foreground mt-2 max-w-[14rem] truncate text-sm">
                {active.title}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          {running ? (
            <button
              ref={timerButtonRef}
              type="button"
              onClick={pause}
              className="bg-card inline-flex h-11 items-center gap-2 rounded-md border px-4 text-sm"
            >
              <Pause className="size-4" /> Pause
            </button>
          ) : (
            <button
              ref={timerButtonRef}
              type="button"
              // A break is not work on a task. Starting one used to fall back to
              // the first task offered once the active one was finished, so
              // resting marked a task nobody had picked as doing.
              onClick={() =>
                start(phase === 'focus' ? (active ?? candidates?.[0] ?? undefined) : undefined)
              }
              className="bg-primary text-primary-foreground inline-flex h-11 items-center gap-2 rounded-md px-4 text-sm font-medium"
            >
              <Play className="size-4" /> Start
            </button>
          )}
          <button
            type="button"
            onClick={reset}
            className="bg-card text-muted-foreground hover:text-foreground inline-flex size-11 items-center justify-center rounded-md border text-sm"
            aria-label="Reset timer"
            title="Reset timer"
          >
            <RotateCcw className="size-4" />
          </button>
          <button
            type="button"
            onClick={() => void endSession()}
            className="bg-card text-muted-foreground hover:text-foreground inline-flex h-11 items-center gap-2 rounded-md border px-3 text-sm"
          >
            <Square className="size-4" /> End
          </button>
        </div>

        {!active && candidates && candidates.length > 0 ? (
          <div className="w-full" role="group" aria-labelledby="focus-candidates-label">
            <div
              id="focus-candidates-label"
              className="text-subtle-foreground mb-2 text-center font-mono text-[10px] tracking-[0.18em] uppercase"
            >
              Choose a focus task
            </div>
            <div className="surface-flat max-h-40 scrollbar-thin overflow-y-auto p-1">
              {candidates.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => start(t)}
                  className="hover:bg-accent flex min-h-10 w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm"
                >
                  <span className="truncate">{t.title}</span>
                  {t.estimateMinutes ? (
                    <span className="text-muted-foreground font-mono text-xs">
                      {t.estimateMinutes}m
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
