'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useRemovalFocus, type RemovalFocus } from '@/lib/use-removal-focus';
import { useFollowFocus, type FollowFocus } from '@/lib/use-follow-focus';
import { format, parseISO } from 'date-fns';
import {
  Beef,
  ChevronLeft,
  ChevronRight,
  Droplet,
  Flame,
  Info,
  Loader2,
  Mic,
  MicOff,
  Pencil,
  Trash2,
  Utensils,
  Wheat,
} from 'lucide-react';
import { getDb, localDay } from '@ops-dashboard/core';
import type { FoodLog, MealType } from '@ops-dashboard/core';
import { cn } from '@ops-dashboard/ui';
import { countLabel } from '@/lib/count-label';
import { longDayLabel } from '@/lib/calendar-label';
import { knownValue } from '@/lib/known-value';
import {
  deleteFoodLog,
  foodCaloriesByDay,
  foodEstimate,
  foodLogsForDay,
  safeFoodItems,
  sumFoodLogTotals,
  updateFoodLog,
} from '@/lib/food-logs';
import { FOOD_LOG_PREFIX, processBrainDump } from '@/lib/route-items';
import type { RoutedResult } from '@/lib/route-items';
import { addDaysISO } from '@/lib/routines';
import { appendTranscript, useVoiceInput } from '@/lib/use-voice-input';
import { useToday } from '@/lib/use-today';
import { ViewShell } from '@/components/view-shell';
import { saveErrorMessage } from '@/lib/save-error';
import { InlineEditForm } from '@/components/inline-edit-form';
import { LoadingStatus } from '@/components/loading-status';
import { useReturnFocus } from '@/lib/use-return-focus';

const MEAL_ORDER: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const MEAL_LABEL: Record<MealType, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snacks',
};

export function FoodView() {
  const today = useToday();
  // null follows the current day, so a view left open overnight moves on to
  // the day new entries are logged under instead of staying on yesterday.
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const day = pickedDay ?? today;
  const setDay = (next: string) => setPickedDay(next === today ? null : next);

  const dayLogs = useLiveQuery(async () => {
    const rows = await getDb().foodLogs.toArray();
    return foodLogsForDay(rows, day);
  }, [day]);
  const { containerRef, remember, forget } = useRemovalFocus<HTMLDivElement>(dayLogs);
  // A new meal type files the entry under another heading, which remounts it.
  const {
    containerRef: moveFocusRef,
    follow,
    forget: forgetMove,
  } = useFollowFocus<HTMLDivElement>(dayLogs);

  const totals = sumFoodLogTotals(dayLogs ?? []);

  const isToday = day === today;

  return (
    <ViewShell
      eyebrow="Health"
      title="Food"
      subtitle="Say what you ate; AI estimates the calories and macros."
    >
      <div className="flex flex-col gap-5">
        <QuickLog showsToday={isToday} />

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile
            label={isToday ? 'Calories today' : 'Calories'}
            value={totals.calories}
            unit="kcal"
            icon={Flame}
            color="var(--primary)"
          />
          <StatTile
            label="Protein"
            value={totals.protein}
            unit="g"
            icon={Beef}
            color="var(--success)"
          />
          <StatTile
            label="Carbs"
            value={totals.carbs}
            unit="g"
            icon={Wheat}
            color="var(--warning)"
          />
          <StatTile
            label="Fat"
            value={totals.fat}
            unit="g"
            icon={Droplet}
            color="oklch(0.65 0.18 280)"
          />
        </div>

        <WeekTrend day={day} today={today} onSelect={setDay} />

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Previous day"
            onClick={() => setDay(addDaysISO(day, -1))}
            className="kbd"
          >
            <ChevronLeft className="size-3" />
          </button>
          <button
            type="button"
            onClick={() => setDay(today)}
            className="bg-card text-muted-foreground hover:text-foreground rounded-md border px-2.5 py-1 text-xs"
          >
            Today
          </button>
          <button
            type="button"
            aria-label="Next day"
            onClick={() => setDay(addDaysISO(day, 1))}
            className="kbd"
          >
            <ChevronRight className="size-3" />
          </button>
          <span className="ml-2 text-sm font-semibold tracking-tight">
            {longDayLabel(day, today)}
            {isToday ? (
              <span className="text-primary ml-2 font-mono text-[10px] tracking-[0.14em] uppercase">
                today
              </span>
            ) : null}
          </span>
        </div>

        <div ref={containerRef} tabIndex={-1}>
          {dayLogs === undefined ? (
            <LoadingStatus label="Loading food log">
              <div className="surface-flat bg-bg-sunken h-24 animate-pulse rounded-[14px]" />
            </LoadingStatus>
          ) : dayLogs.length === 0 ? (
            <EmptyDay />
          ) : (
            <div ref={moveFocusRef} className="flex flex-col gap-4">
              {MEAL_ORDER.map((meal) => {
                const logs = dayLogs.filter(
                  (l) => knownValue(l.mealType, MEAL_ORDER, 'snack') === meal,
                );
                if (logs.length === 0) return null;
                return (
                  <MealGroup
                    key={meal}
                    meal={meal}
                    logs={logs}
                    removalFocus={{ remember, forget }}
                    moveFocus={{ follow, forget: forgetMove }}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>
    </ViewShell>
  );
}

const NOTHING_LOGGED_NOTICE = 'Nothing was logged. Your entry is still here; try again.';

/** One-line capture with a food bias: FOOD_LOG_PREFIX nudges the
 *  brain to classify as food. Dumb and reliable. */
const OTHER_DESTINATION: Partial<Record<RoutedResult['recordType'], string>> = {
  task: 'Tasks',
  note: 'Notes',
  quote: 'Quotes',
  journalEntry: 'Journal',
  routineCheck: 'Habits',
};

/** Says where an entry went when it does not appear in the day on screen. */
function unseenEntryNotice(results: RoutedResult[], showsToday: boolean): string | null {
  const elsewhere = [
    ...new Set(results.map((result) => OTHER_DESTINATION[result.recordType]).filter(Boolean)),
  ];
  if (elsewhere.length > 0) {
    return `Not everything read as food. Look in ${elsewhere.join(' and ')} for the rest.`;
  }
  return showsToday ? null : 'Logged under today.';
}

function QuickLog({ showsToday }: { showsToday: boolean }) {
  const [value, setValue] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);

  // The input is disabled while the meal is parsed, and disabling the focused
  // element drops its focus, so logging a second item meant clicking back into
  // the field first. Hand focus back once the log settles.
  const refocusAfterLog = useRef(false);
  useEffect(() => {
    if (pending || !refocusAfterLog.current) return;
    refocusAfterLog.current = false;
    inputRef.current?.focus();
  }, [pending]);

  const {
    available,
    listening,
    transcribing,
    error: voiceError,
    toggle,
  } = useVoiceInput({
    onTranscript: (text) => setValue((v) => appendTranscript(v, text)),
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = value.trim();
    if (!text || pending) return;
    refocusAfterLog.current = document.activeElement === inputRef.current;
    startTransition(async () => {
      const failed: string[] = [];
      let results: RoutedResult[] = [];
      // This rejects when the local database cannot be read. Inside the
      // transition that replaced the whole page; the empty result below keeps
      // the entry and says so.
      try {
        results = await processBrainDump(`${FOOD_LOG_PREFIX}${text}`, 'text', (item) =>
          failed.push(item),
        );
      } catch (err) {
        console.error('[food] could not log an entry:', err);
      }
      // An empty result means every item failed to save. Keep the text so the
      // meal is not lost, and say so instead of clearing the field silently.
      if (results.length === 0) {
        setNotice(NOTHING_LOGGED_NOTICE);
        return;
      }
      // Part of the meal was saved. Clearing the field dropped the rest with no
      // sign that it was missing from the day.
      if (failed.length > 0) {
        setNotice(
          `Could not log ${countLabel(failed.length, 'item')}. What is left is still here; try again.`,
        );
        setValue(failed.join(', '));
        return;
      }
      setNotice(
        results.some((r) => r.aiOffline)
          ? 'AI offline - captured as a task instead; find it in Tasks.'
          : unseenEntryNotice(results, showsToday),
      );
      setValue('');
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <div className="surface-flat flex items-center gap-2 rounded-[14px] px-4 py-2.5">
        <Utensils className="text-subtle-foreground size-4 shrink-0" aria-hidden />
        <input
          ref={inputRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Log a meal: 2 eggs and toast with butter..."
          className="text-foreground placeholder:text-subtle-foreground w-full bg-transparent text-sm outline-none"
          aria-label="Log food"
          disabled={pending || listening || transcribing}
          autoComplete="off"
          spellCheck={false}
        />
        {available ? (
          <button
            type="button"
            onClick={toggle}
            disabled={pending || transcribing}
            aria-label={
              transcribing ? 'Transcribing' : listening ? 'Stop recording' : 'Dictate a meal'
            }
            className={cn(
              'flex shrink-0 items-center justify-center rounded-md p-1 transition-colors',
              listening
                ? 'text-destructive animate-pulse'
                : 'text-subtle-foreground hover:text-foreground',
            )}
          >
            {transcribing ? (
              <Loader2 className="size-4 animate-spin" />
            ) : listening ? (
              <MicOff className="size-4" />
            ) : (
              <Mic className="size-4" />
            )}
          </button>
        ) : null}
        <button
          type="submit"
          disabled={pending || transcribing || !value.trim()}
          className="bg-primary text-primary-foreground flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {pending ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
          Log
        </button>
      </div>
      {voiceError ? (
        <p role="alert" className="text-destructive px-1 text-xs">
          {voiceError}
        </p>
      ) : null}
      <div role="status" className="empty:sr-only">
        {notice ? (
          <div className="border-warning/40 bg-warning/10 text-warning flex items-center gap-2 rounded-md border px-3 py-2 text-xs">
            <Info className="size-3.5 shrink-0" aria-hidden />
            <span>{notice}</span>
          </div>
        ) : null}
      </div>
    </form>
  );
}

function StatTile({
  label,
  value,
  unit,
  icon: Icon,
  color,
}: {
  label: string;
  value: number;
  unit: string;
  icon: typeof Flame;
  color: string;
}) {
  return (
    <div className="surface flex items-center gap-3 px-4 py-3">
      <div
        className="flex size-9 shrink-0 items-center justify-center rounded-[10px]"
        style={{ background: `color-mix(in oklch, ${color} 15%, transparent)` }}
      >
        <Icon className="size-4" style={{ color }} aria-hidden />
      </div>
      <div className="min-w-0">
        <div className="text-[22px] leading-none font-semibold tabular-nums">
          {value}
          <span className="text-muted-foreground ml-1 text-xs font-normal">{unit}</span>
        </div>
        <div className="text-subtle-foreground mt-1 font-mono text-[10px] tracking-[0.16em] uppercase">
          {label}
        </div>
      </div>
    </div>
  );
}

/** Last 7 days of total kcal as plain div bars; click a bar to jump to it. */
function WeekTrend({
  day,
  today,
  onSelect,
}: {
  day: string;
  today: string;
  onSelect: (day: string) => void;
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDaysISO(today, i - 6));

  // Read every row rather than an exact index match on `date`: a synced
  // timestamp date would miss the index and leave its day's bar empty while
  // the day list (foodLogsForDay) still shows the meal.
  const logs = useLiveQuery(() => getDb().foodLogs.toArray(), []);

  const byDay = foodCaloriesByDay(logs ?? [], days);
  const max = Math.max(1, ...byDay.values());

  return (
    <div className="surface-flat rounded-[14px] px-4 py-3">
      <div className="mb-2 flex items-baseline justify-between">
        <span className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
          Last 7 days
        </span>
        <span className="text-subtle-foreground font-mono text-[10px]">kcal / day</span>
      </div>
      <div className="flex items-end gap-2">
        {days.map((d) => {
          const kcal = byDay.get(d) ?? 0;
          const isToday = d === today;
          const isSelected = d === day;
          return (
            <button
              key={d}
              type="button"
              onClick={() => onSelect(d)}
              title={`${format(parseISO(d), 'EEE, MMM d')}: ${kcal} kcal`}
              // The visible label is a bare weekday abbreviation and the kcal
              // figure only appears on hover, so without this the seven bars
              // read out as "Mon" through "Sun" with no date, no value, and no
              // hint that they select a day.
              aria-label={`${format(parseISO(d), 'EEEE, MMMM d')}, ${kcal} kcal`}
              aria-pressed={isSelected}
              aria-current={isToday ? 'date' : undefined}
              className="group flex flex-1 flex-col items-center gap-1"
            >
              <span
                aria-hidden
                className="text-subtle-foreground font-mono text-[9px] tabular-nums opacity-0 transition-opacity group-hover:opacity-100"
              >
                {kcal > 0 ? kcal : ''}
              </span>
              <span className="flex h-16 w-full items-end">
                <span
                  aria-hidden
                  className={cn(
                    'w-full rounded-t-[4px] transition-colors',
                    isToday ? 'bg-primary' : 'bg-bg-sunken group-hover:bg-border',
                  )}
                  style={{ height: kcal > 0 ? `${Math.max(6, (kcal / max) * 100)}%` : '3px' }}
                />
              </span>
              <span
                aria-hidden
                className={cn(
                  'font-mono text-[9px] uppercase',
                  isSelected ? 'text-foreground' : 'text-subtle-foreground',
                )}
              >
                {format(parseISO(d), 'EEE')}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function MealGroup({
  meal,
  logs,
  removalFocus,
  moveFocus,
}: {
  meal: MealType;
  logs: FoodLog[];
  removalFocus: RemovalFocus;
  moveFocus: FollowFocus;
}) {
  const kcal = sumFoodLogTotals(logs).calories;
  return (
    <section>
      <div className="mb-1.5 flex items-baseline justify-between px-1">
        <h2 className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
          {MEAL_LABEL[meal]}
        </h2>
        <span className="text-subtle-foreground font-mono text-[10px] tabular-nums">
          {kcal} kcal
        </span>
      </div>
      <ul className="flex flex-col gap-2">
        {logs.map((log) => (
          <FoodLogRow key={log.id} log={log} removalFocus={removalFocus} moveFocus={moveFocus} />
        ))}
      </ul>
    </section>
  );
}

/**
 * Corrects a logged entry. Quick log always files under today, so a meal
 * remembered the next morning could not be put on the day it was eaten.
 */
function FoodLogForm({
  log,
  removalFocus,
  onDone,
}: {
  log: FoodLog;
  removalFocus?: RemovalFocus;
  onDone: () => void;
}) {
  // The fields as they were when the form opened, to tell what was edited here
  // from what changed on another device in the meantime.
  const [opened] = useState({
    description: log.description,
    day: localDay(log.date) ?? '',
    items: safeFoodItems(log.items),
  });
  const [description, setDescription] = useState(opened.description);
  const [day, setDay] = useState(opened.day);
  // Calories are an AI estimate, and a wrong one could not be corrected. Each
  // field holds text, by position, since items have no id.
  const [openedCalories] = useState(() => opened.items.map((item) => String(item.calories)));
  const [calories, setCalories] = useState(openedCalories);
  const fieldsRef = useRef<HTMLDivElement>(null);

  async function save() {
    const patch: Partial<FoodLog> = {};
    if (description !== opened.description) patch.description = description;
    if (day !== opened.day) patch.date = day;
    if (calories.some((value, i) => value !== openedCalories[i])) {
      patch.items = opened.items.map((item, i) => {
        const value = calories[i]!;
        if (value === openedCalories[i]) return item;
        // An empty field would otherwise be stored as 0 kcal.
        if (!value.trim()) throw new Error(`Enter the calories for ${item.name}.`);
        return { ...item, calories: Number(value) };
      });
    }
    if (Object.keys(patch).length === 0) return;
    // An entry given another day leaves the one on screen, form and all.
    if (patch.date && fieldsRef.current) removalFocus?.remember(fieldsRef.current);
    try {
      await updateFoodLog(log.id, patch);
    } catch (err) {
      removalFocus?.forget();
      throw err;
    }
  }

  return (
    <InlineEditForm
      label={`Edit ${opened.description}`}
      canSave={Boolean(description.trim() && day)}
      failure="Could not save this entry. Your changes are still here."
      onSave={save}
      onDone={onDone}
    >
      <div ref={fieldsRef} className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <input
          className="input"
          aria-label="Food description"
          autoFocus
          required
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <input
          className="input"
          type="date"
          aria-label="Day eaten"
          required
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
      </div>
      {opened.items.map((item, i) => (
        <label
          key={i}
          className="text-muted-foreground flex items-center justify-between gap-2 text-xs"
        >
          <span className="min-w-0 wrap-anywhere">{item.name} (kcal)</span>
          <input
            className="input w-24 shrink-0"
            type="number"
            min={0}
            step="any"
            value={calories[i]}
            onChange={(e) =>
              setCalories((values) => values.map((value, j) => (j === i ? e.target.value : value)))
            }
          />
        </label>
      ))}
    </InlineEditForm>
  );
}

export function FoodLogRow({
  log,
  removalFocus,
  moveFocus,
}: {
  log: FoodLog;
  removalFocus?: RemovalFocus;
  moveFocus?: FollowFocus;
}) {
  const items = safeFoodItems(log.items);
  const [editing, setEditing] = useState(false);
  // The form replaces the row's content, the Edit button included.
  const editButtonRef = useReturnFocus<HTMLButtonElement>(editing);
  // Ask for a second activation like every other delete. A stray click
  // removed the entry, and logging it again costs another AI estimate.
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // The meal move and the delete were fired and forgotten, so a rejected
  // write was an unhandled rejection and the row stayed with nothing said.
  const [error, setError] = useState<string | null>(null);

  async function run(write: () => Promise<unknown>, failure: string) {
    setError(null);
    try {
      await write();
    } catch (err) {
      setError(saveErrorMessage(failure, err));
    }
  }

  async function handleDelete(event: React.MouseEvent<HTMLButtonElement>) {
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    setConfirmingDelete(false);
    setError(null);
    // A deleted entry leaves the day and takes the focused button with it.
    removalFocus?.remember(event.currentTarget);
    try {
      await deleteFoodLog(log.id);
    } catch (err) {
      removalFocus?.forget();
      setError(saveErrorMessage('Could not delete this entry.', err));
    }
  }

  if (editing) {
    return (
      <li className="surface-flat flex rounded-[14px] px-4 py-3">
        <FoodLogForm log={log} removalFocus={removalFocus} onDone={() => setEditing(false)} />
      </li>
    );
  }

  return (
    <li className="surface-flat group flex items-start gap-3 rounded-[14px] px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-foreground text-sm font-medium">{log.description}</p>
        {items.length > 0 ? (
          <ul className="mt-1 flex flex-col gap-0.5">
            {items.map((item, i) => (
              <li
                key={`${log.id}-${i}`}
                className="text-muted-foreground flex items-baseline gap-1.5 text-xs"
              >
                <span className="min-w-0 wrap-anywhere">
                  {item.name}
                  {item.quantity ? (
                    <span className="text-subtle-foreground"> ({item.quantity})</span>
                  ) : null}
                </span>
                <span className="text-subtle-foreground ml-auto shrink-0 font-mono text-[10px] tabular-nums">
                  {foodEstimate(item.calories)} kcal
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {error ? (
          <p role="alert" className="text-destructive mt-1 text-xs">
            {error}
          </p>
        ) : null}
      </div>
      <span className="bg-primary-soft text-primary shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] tabular-nums">
        {foodEstimate(log.totalCalories)} kcal
      </span>
      <div className="flex shrink-0 items-center gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
        {/* The day files a meal type this build does not know under Snack.
            Bound to the raw value, the picker showed Breakfast instead, and
            choosing Breakfast fired no change, so the entry could not move. */}
        <select
          value={knownValue(log.mealType, MEAL_ORDER, 'snack')}
          onChange={(e) => {
            const mealType = e.target.value as MealType;
            moveFocus?.follow(e.currentTarget);
            void run(
              () =>
                updateFoodLog(log.id, { mealType }).catch((err: unknown) => {
                  moveFocus?.forget();
                  throw err;
                }),
              'Could not move this entry.',
            );
          }}
          data-follow-focus={`${log.id}-meal`}
          aria-label={`Meal type: ${log.description}`}
          className="border-border bg-card text-muted-foreground rounded-md border px-1.5 py-0.5 text-[11px] outline-none"
        >
          {MEAL_ORDER.map((m) => (
            <option key={m} value={m}>
              {MEAL_LABEL[m]}
            </option>
          ))}
        </select>
        <button
          ref={editButtonRef}
          type="button"
          title="Edit"
          aria-label={`Edit ${log.description}`}
          onClick={() => setEditing(true)}
          className="text-subtle-foreground hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-md transition-colors"
        >
          <Pencil className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          title={confirmingDelete ? 'Click again to confirm' : 'Delete'}
          aria-label={
            confirmingDelete
              ? `Delete ${log.description}. Activate again to confirm`
              : `Delete ${log.description}`
          }
          onClick={handleDelete}
          onBlur={() => setConfirmingDelete(false)}
          data-removal-focus
          className={cn(
            'flex size-7 items-center justify-center rounded-md transition-colors',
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

function EmptyDay() {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
      <span className="bg-bg-sunken text-subtle-foreground flex size-12 items-center justify-center rounded-[14px]">
        <Utensils className="size-6" aria-hidden />
      </span>
      <p className="text-foreground text-sm font-medium">Nothing logged this day.</p>
      <p className="text-muted-foreground max-w-xs text-xs">
        Type or dictate what you ate above, or just tell the Notepad. AI estimates calories,
        protein, carbs, and fat.
      </p>
    </div>
  );
}
