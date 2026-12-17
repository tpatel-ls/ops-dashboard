'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { addDays, format, startOfWeek } from 'date-fns';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { getDb, isoDay, weekDays } from '@ops-dashboard/core';
import type { Project, Task } from '@ops-dashboard/core';
import { useAppStore } from '@/lib/app-store';
import { OrgLaneLegend, useOrgLanes } from '@/components/org-legend';
import { cn } from '@ops-dashboard/ui';
import { useLiveSettings } from '@/lib/use-settings';
import { useToday } from '@/lib/use-today';
import { weekRangeLabel } from '@/lib/calendar-label';
import {
  CALENDAR_END_HOUR,
  CALENDAR_START_HOUR,
  calendarDateOf,
  calendarGridMinutes,
  calendarGridSlot,
  calendarInstant,
  calendarKindOf,
  compareCalendarTasks,
} from '@/lib/calendar-agenda';
import { countLabel } from '@/lib/count-label';
import { timeBlockColumns } from '@/lib/time-block-columns';
import type { TimeBlockColumn, TimeBlockSpan } from '@/lib/time-block-columns';

const HOUR_HEIGHT = 48;

export function CalendarWeek() {
  const weekStartsOn = useLiveSettings().weekStartsOn;
  const [anchor, setAnchor] = useState<Date>(() => new Date());
  const days = weekDays(anchor, weekStartsOn);
  const weekStart = startOfWeek(anchor, { weekStartsOn });
  const weekEnd = addDays(weekStart, 6);

  const tasks = useLiveQuery(async () => {
    const all = await getDb().tasks.toArray();
    return all.filter(
      (task) =>
        !task.deletedAt &&
        task.status !== 'archived' &&
        task.status !== 'done' &&
        Boolean(calendarDateOf(task)),
    );
  });
  const projectsMap = useLiveQuery(async () => {
    const all = await getDb().projects.toArray();
    return new Map<string, Project>(all.filter((p) => !p.deletedAt).map((p) => [p.id, p]));
  });

  const lanes = useOrgLanes(projectsMap);
  const visibleTasks = (tasks ?? []).filter((t) => lanes.visible(t));
  // Each time block's hour cell, worked out once. The hour rows used to filter
  // every open dated task (not just this week's) for each of their 126 cells,
  // parsing its start every time.
  const weekDayIsos = new Set(days.map(isoDay));
  const blocksByCell = new Map<string, Task[]>();
  const spansByDay = new Map<string, TimeBlockSpan[]>();
  for (const task of visibleTasks) {
    const start = calendarInstant(task.startAt);
    if (!start) continue;
    const dayIso = isoDay(start);
    if (!weekDayIsos.has(dayIso)) continue;
    const slot = calendarGridSlot(start);
    const cell = hourCellKey(dayIso, slot.hour);
    const cellBlocks = blocksByCell.get(cell);
    if (cellBlocks) cellBlocks.push(task);
    else blocksByCell.set(cell, [task]);
    const top = slot.hour * 60 + slot.minute;
    const minutes = calendarGridMinutes(start, calendarInstant(task.endAt));
    const spans = spansByDay.get(dayIso) ?? [];
    spans.push({ id: task.id, start: top, end: top + minutes });
    spansByDay.set(dayIso, spans);
  }
  // Overlapping blocks share their day's width instead of covering each other.
  const blockColumns = new Map<string, TimeBlockColumn>();
  for (const spans of spansByDay.values()) {
    for (const [id, column] of timeBlockColumns(spans)) blockColumns.set(id, column);
  }
  // The mobile agenda's days, grouped in the same single pass style.
  const agendaByDay = new Map<string, Task[]>();
  for (const task of visibleTasks) {
    const dayIso = calendarDateOf(task);
    if (!dayIso || !weekDayIsos.has(dayIso)) continue;
    const dayTasks = agendaByDay.get(dayIso);
    if (dayTasks) dayTasks.push(task);
    else agendaByDay.set(dayIso, [task]);
  }
  // Scheduled and due tasks with no time block have no hour row. The mobile
  // agenda lists them, so the desktop grid gives them an all-day row instead of
  // dropping them.
  const allDayTasks = visibleTasks
    .filter((task) => !calendarInstant(task.startAt) && weekDayIsos.has(calendarDateOf(task) ?? ''))
    .sort(compareCalendarTasks);

  const openEdit = useAppStore((s) => s.openEdit);
  const today = useToday();
  const hours = Array.from(
    { length: CALENDAR_END_HOUR - CALENDAR_START_HOUR + 1 },
    (_, i) => CALENDAR_START_HOUR + i,
  );

  return (
    <div className="flex h-full min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="bg-card flex items-center rounded-md border p-0.5">
          <button
            type="button"
            aria-label="Previous week"
            onClick={() => setAnchor((d) => addDays(d, -7))}
            className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex size-10 items-center justify-center rounded"
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            type="button"
            onClick={() => setAnchor(new Date())}
            className="text-muted-foreground hover:bg-accent hover:text-foreground h-10 border-x px-3 text-xs font-medium"
          >
            Today
          </button>
          <button
            type="button"
            aria-label="Next week"
            onClick={() => setAnchor((d) => addDays(d, 7))}
            className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex size-10 items-center justify-center rounded"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
        <span
          aria-live="polite"
          className="text-foreground ml-1 flex items-center gap-2 text-xs font-semibold md:ml-2"
        >
          <CalendarDays className="text-muted-foreground size-4" aria-hidden />
          {weekRangeLabel(weekStart, weekEnd)}
        </span>
        {lanes.showLegend ? (
          <div className="min-w-0 md:ml-auto">
            <OrgLaneLegend lanes={lanes.lanes} hidden={lanes.hidden} onToggle={lanes.toggle} />
          </div>
        ) : null}
      </div>
      <div className="flex flex-col gap-2 md:hidden">
        {days.map((day) => (
          <MobileDayAgenda
            key={isoDay(day)}
            day={day}
            today={today}
            tasks={agendaByDay.get(isoDay(day)) ?? []}
            loading={tasks === undefined}
            laneColor={(t) => lanes.colorOf(lanes.laneOf(t))}
            onOpen={openEdit}
          />
        ))}
      </div>
      <div className="surface hidden flex-1 overflow-hidden md:flex">
        <div className="flex flex-1 scrollbar-thin overflow-auto">
          <div
            className="grid w-full"
            style={{ gridTemplateColumns: `48px repeat(7, minmax(120px, 1fr))` }}
          >
            <div />
            {days.map((d) => {
              const isToday = isoDay(d) === today;
              return (
                <div
                  key={isoDay(d)}
                  aria-current={isToday ? 'date' : undefined}
                  className={cn(
                    'border-hairline bg-card/95 sticky top-0 z-10 border-b px-2 py-2 text-center backdrop-blur',
                    isToday && 'text-primary',
                  )}
                >
                  <div className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
                    {format(d, 'EEE')}
                  </div>
                  <div className="text-sm font-semibold">{format(d, 'd')}</div>
                </div>
              );
            })}
            {allDayTasks.length > 0 ? (
              <AllDay
                days={days}
                tasks={allDayTasks}
                laneColor={(t) => lanes.colorOf(lanes.laneOf(t))}
                onOpen={openEdit}
              />
            ) : null}
            {hours.map((h) => (
              <Hour
                key={h}
                hour={h}
                days={days}
                blocksByCell={blocksByCell}
                columns={blockColumns}
                laneColor={(t) => lanes.colorOf(lanes.laneOf(t))}
                onOpen={openEdit}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function MobileDayAgenda({
  day,
  today,
  tasks,
  loading,
  laneColor,
  onOpen,
}: {
  day: Date;
  today: string;
  /** This day's tasks. */
  tasks: Task[];
  /** Before the first read: say nothing about the day rather than "No scheduled work". */
  loading: boolean;
  laneColor: (t: Task) => string;
  onOpen: (id: string) => void;
}) {
  const dayIso = isoDay(day);
  const blocks = [...tasks].sort(compareCalendarTasks);
  const isToday = dayIso === today;

  if (blocks.length === 0) {
    return (
      <section
        aria-label={
          loading
            ? format(day, 'EEEE, MMMM d')
            : `${format(day, 'EEEE, MMMM d')}, no scheduled work`
        }
        aria-current={isToday ? 'date' : undefined}
        className={cn(
          'hairline flex min-h-12 items-center gap-3 border-b px-1 py-2',
          isToday && 'text-primary',
        )}
      >
        <span className="w-24 shrink-0 text-sm font-semibold">{format(day, 'EEE, MMM d')}</span>
        {loading ? null : <span className="text-subtle-foreground text-xs">No scheduled work</span>}
      </section>
    );
  }

  return (
    <section
      aria-label={`${format(day, 'EEEE, MMMM d')}, ${countLabel(blocks.length, 'scheduled item')}`}
      aria-current={isToday ? 'date' : undefined}
      className="min-w-0 py-2"
    >
      <div
        className={cn(
          'border-border/70 mb-2 flex items-baseline justify-between gap-3 border-b px-1 pb-2',
          isToday && 'text-primary',
        )}
      >
        <div>
          <div className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
            {format(day, 'EEE')}
          </div>
          <div className="text-lg leading-none font-semibold tracking-tight">
            {format(day, 'MMM d')}
          </div>
        </div>
        <span className="bg-card text-subtle-foreground rounded-md border px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
          {blocks.length} item{blocks.length === 1 ? '' : 's'}
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        {blocks.map((task) => {
          const kind = calendarKindOf(task);
          const start = calendarInstant(task.startAt);
          const color = laneColor(task);
          return (
            <button
              key={task.id}
              type="button"
              onClick={() => onOpen(task.id)}
              aria-label={`Open ${task.title}`}
              className="bg-card hover:bg-accent flex min-h-11 min-w-0 items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors"
              style={{ borderColor: `color-mix(in oklch, ${color} 34%, var(--border))` }}
            >
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full"
                style={{ background: color }}
              />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{task.title}</span>
              <span
                className={cn(
                  'shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium',
                  kind === 'due' ? 'bg-warning/10 text-warning' : 'bg-card text-subtle-foreground',
                )}
              >
                {start ? format(start, 'h:mm a') : kind === 'due' ? 'Due' : 'Scheduled'}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function AllDay({
  days,
  tasks,
  laneColor,
  onOpen,
}: {
  days: Date[];
  tasks: Task[];
  laneColor: (t: Task) => string;
  onOpen: (id: string) => void;
}) {
  return (
    <>
      <div className="hairline text-subtle-foreground border-b py-1.5 pr-1 text-right font-mono text-[10px]">
        All day
      </div>
      {days.map((day) => {
        const dayIso = isoDay(day);
        const blocks = tasks.filter((task) => calendarDateOf(task) === dayIso);
        return (
          <div
            key={`${dayIso}-all-day`}
            className="hairline flex min-w-0 flex-col gap-1 border-b border-l p-1"
          >
            {blocks.map((task) => {
              const color = laneColor(task);
              const kind = calendarKindOf(task);
              return (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => onOpen(task.id)}
                  aria-label={`${task.title}, ${kind === 'due' ? 'due' : 'scheduled'} ${format(day, 'EEEE, MMMM d')}`}
                  className="text-foreground flex min-w-0 items-center gap-1.5 rounded-md border px-1.5 py-1 text-left text-[11px] transition-all hover:brightness-110"
                  style={{
                    background: `color-mix(in oklch, ${color} 16%, transparent)`,
                    borderColor: `color-mix(in oklch, ${color} 40%, transparent)`,
                  }}
                >
                  <span className="min-w-0 flex-1 truncate font-medium">{task.title}</span>
                  <span
                    className={cn(
                      'shrink-0 text-[10px]',
                      kind === 'due' ? 'text-warning' : 'text-muted-foreground',
                    )}
                  >
                    {kind === 'due' ? 'Due' : 'Scheduled'}
                  </span>
                </button>
              );
            })}
          </div>
        );
      })}
    </>
  );
}

function hourCellKey(dayIso: string, hour: number): string {
  return `${dayIso}|${hour}`;
}

function Hour({
  hour,
  days,
  blocksByCell,
  columns,
  laneColor,
  onOpen,
}: {
  hour: number;
  days: Date[];
  blocksByCell: Map<string, Task[]>;
  columns: Map<string, TimeBlockColumn>;
  laneColor: (t: Task) => string;
  onOpen: (id: string) => void;
}) {
  return (
    <>
      <div className="hairline text-subtle-foreground -mt-2 border-t pr-1 text-right font-mono text-[10px]">
        {hour.toString().padStart(2, '0')}
      </div>
      {days.map((day) => {
        const dayIso = isoDay(day);
        const blocks = blocksByCell.get(hourCellKey(dayIso, hour)) ?? [];
        return (
          <div
            key={`${dayIso}-${hour}`}
            className="hairline relative border-t border-l"
            style={{ height: HOUR_HEIGHT }}
          >
            {blocks.map((t) => {
              const start = calendarInstant(t.startAt)!;
              const end = calendarInstant(t.endAt);
              const minutes = calendarGridMinutes(start, end);
              const top = (calendarGridSlot(start).minute / 60) * HOUR_HEIGHT;
              const height = (minutes / 60) * HOUR_HEIGHT - 2;
              const color = laneColor(t);
              const { column, columns: shared } = columns.get(t.id) ?? { column: 0, columns: 1 };
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onOpen(t.id)}
                  // The grid cell carries no day of its own, so without this a
                  // repeated block read as the same "Standup 09:00" every day.
                  aria-label={`${t.title}, ${format(start, 'EEEE, MMMM d, HH:mm')}`}
                  className="text-foreground absolute truncate rounded-md border px-1.5 py-1 text-left text-[11px] transition-all hover:brightness-110"
                  style={{
                    top,
                    height,
                    left: `calc(2px + (100% - 4px) * ${column} / ${shared})`,
                    width: `calc((100% - 4px) / ${shared} - ${shared > 1 ? 2 : 0}px)`,
                    background: `color-mix(in oklch, ${color} 16%, transparent)`,
                    borderColor: `color-mix(in oklch, ${color} 40%, transparent)`,
                  }}
                >
                  <div className="truncate font-medium">{t.title}</div>
                  <div className="text-muted-foreground font-mono text-[10px]">
                    {format(start, 'HH:mm')}
                  </div>
                </button>
              );
            })}
          </div>
        );
      })}
    </>
  );
}
