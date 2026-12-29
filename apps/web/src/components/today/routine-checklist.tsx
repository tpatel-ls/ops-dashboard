'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Check, Flame } from 'lucide-react';
import { getDb } from '@ops-dashboard/core';
import { useToday } from '@/lib/use-today';
import type { TimeOfDay } from '@ops-dashboard/core';
import {
  computeStreak,
  isRoutineActiveOn,
  isRoutineDoneOn,
  toggleRoutineCheck,
} from '@/lib/routines';
import { hapticSuccess, hapticTap } from '@/lib/haptics';
import { knownValue } from '@/lib/known-value';
import { cn } from '@ops-dashboard/ui';
import { countLabel } from '@/lib/count-label';
import { saveErrorMessage } from '@/lib/save-error';
import { LoadingStatus } from '@/components/loading-status';

const TIME_ORDER: TimeOfDay[] = ['morning', 'afternoon', 'evening', 'anytime'];
const TIME_LABEL: Record<TimeOfDay, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  anytime: 'Anytime',
};

export function RoutineChecklist() {
  const today = useToday();

  // The check used to be fired and forgotten, so a rejected write was an
  // unhandled rejection and the box simply stayed as it was with nothing said.
  const [error, setError] = useState<string | null>(null);

  async function toggleCheck(routineId: string, done: boolean) {
    setError(null);
    try {
      await toggleRoutineCheck(routineId, today, done);
    } catch (err) {
      setError(saveErrorMessage("Could not update today's check-in.", err));
    }
  }

  const data = useLiveQuery(async () => {
    const db = getDb();
    const [routines, checks] = await Promise.all([
      db.routines.toArray(),
      db.routineChecks.toArray(),
    ]);

    // A fixed routine past its end day (or one that has not started) cannot be
    // checked in: toggleRoutineCheck refuses the day. Listing it left a
    // checkbox that silently failed and a done count that never reached 100%.
    const activeRoutines = routines.filter(
      (r) => !r.deletedAt && !r.archivedAt && isRoutineActiveOn(r, today),
    );
    const activeChecks = checks.filter((c) => !c.deletedAt);

    // Group checks by routineId for streak computation
    const checksByRoutine: Record<string, typeof activeChecks> = {};
    for (const check of activeChecks) {
      (checksByRoutine[check.routineId] ??= []).push(check);
    }

    // Today's checks: routineId -> done, by the same rule as the Routines page.
    // Two devices can each leave a record for the day. Keeping whichever came
    // last in the table showed a routine as not done here while the Routines
    // page and its streak counted it.
    const todayDone: Record<string, boolean> = {};
    for (const r of activeRoutines) {
      todayDone[r.id] = isRoutineDoneOn(checksByRoutine[r.id] ?? [], r.id, today);
    }

    // Group routines by timeOfDay. An unknown or missing value goes to
    // Anytime: an exact match left such a routine in the done count but in no
    // section, so it could not be checked off from Today.
    const grouped: Partial<Record<TimeOfDay, typeof activeRoutines>> = {};
    for (const r of activeRoutines) {
      const tod = knownValue(r.timeOfDay, TIME_ORDER, 'anytime');
      if (!grouped[tod]) grouped[tod] = [];
      grouped[tod]!.push(r);
    }

    return {
      grouped,
      checksByRoutine,
      todayDone,
      totalRoutines: activeRoutines.length,
      doneToday: activeRoutines.filter((r) => todayDone[r.id] === true).length,
    };
  }, [today]);

  if (!data) {
    return (
      <LoadingStatus label="Loading routines">
        <div className="surface h-48 animate-pulse" />
      </LoadingStatus>
    );
  }

  const { grouped, checksByRoutine, todayDone, totalRoutines, doneToday } = data;
  const hasAny = TIME_ORDER.some((tod) => (grouped[tod]?.length ?? 0) > 0);
  const completion = totalRoutines > 0 ? Math.round((doneToday / totalRoutines) * 100) : 0;

  return (
    <section className="surface flex flex-col">
      <div className="hairline border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <h2 className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
            Routines
          </h2>
          <span className="text-muted-foreground font-mono text-[10px]">{today}</span>
          {hasAny ? (
            <span className="text-muted-foreground ml-auto font-mono text-[10px] tabular-nums">
              {doneToday}/{totalRoutines} done
            </span>
          ) : null}
        </div>
        {hasAny ? (
          <div className="bg-bg-sunken mt-2 h-1.5 overflow-hidden rounded-full">
            <div
              className="bg-success h-full rounded-full transition-all"
              style={{ width: `${completion}%` }}
            />
          </div>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="text-destructive mx-4 mt-2 text-xs">
          {error}
        </p>
      ) : null}

      {!hasAny ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 p-8 text-center">
          <span className="text-subtle-foreground font-mono text-[10px] tracking-[0.22em] uppercase">
            routines
          </span>
          <h3 className="text-base font-semibold tracking-tight">A clean slate.</h3>
          <p className="text-muted-foreground text-sm">
            Set up daily routines to track habits over time.
          </p>
        </div>
      ) : (
        <div className="flex-1 scrollbar-thin overflow-y-auto px-4 py-3">
          <div className="flex flex-col gap-4">
            {TIME_ORDER.map((tod) => {
              const routines = grouped[tod];
              if (!routines || routines.length === 0) return null;
              const groupDone = routines.filter((routine) => todayDone[routine.id] === true).length;
              return (
                <div key={tod}>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <h3 className="text-subtle-foreground font-mono text-[10px] tracking-[0.14em] uppercase">
                      {TIME_LABEL[tod]}
                    </h3>
                    <span className="text-subtle-foreground font-mono text-[10px] tabular-nums">
                      <span aria-hidden>
                        {groupDone}/{routines.length}
                      </span>
                      <span className="sr-only">
                        {groupDone} of {countLabel(routines.length, 'routine')} done
                      </span>
                    </span>
                  </div>
                  <ul className="flex flex-col gap-1">
                    {routines.map((routine) => {
                      const checkedToday = todayDone[routine.id] === true;
                      const streak = computeStreak(checksByRoutine[routine.id] ?? [], today);

                      return (
                        <li key={routine.id} className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              if (checkedToday) hapticTap();
                              else hapticSuccess();
                              void toggleCheck(routine.id, !checkedToday);
                            }}
                            className={cn(
                              'inline-flex size-5 shrink-0 items-center justify-center rounded-full border transition-all',
                              checkedToday
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-border-strong hover:border-primary hover:bg-primary/10 text-transparent',
                            )}
                            aria-label={`${checkedToday ? 'Uncheck' : 'Check'}: ${routine.name}`}
                          >
                            <Check className="size-3" strokeWidth={3} aria-hidden />
                          </button>

                          <span
                            className={cn(
                              'flex-1 text-[13px] leading-5',
                              checkedToday &&
                                'text-muted-foreground decoration-muted-foreground/40 line-through',
                            )}
                          >
                            {routine.name}
                          </span>

                          {streak > 0 && (
                            <span className="text-primary inline-flex items-center gap-0.5 font-mono text-[10px] tabular-nums">
                              <Flame className="size-3" aria-hidden />
                              {streak}
                              {/* The flame is the only thing on screen that says
                                  what this number counts. */}
                              <span className="sr-only"> day streak</span>
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
