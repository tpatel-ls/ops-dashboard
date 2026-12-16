'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { format } from 'date-fns';
import { getDb } from '@ops-dashboard/core';
import { cn } from '@ops-dashboard/ui';
import { useNow } from '@/lib/use-now';
import { useLiveSettings } from '@/lib/use-settings';
import { useToday } from '@/lib/use-today';
import {
  nextRailBlock,
  railBlockMinutes,
  railHourRange,
  tasksForTodayRail,
  validRailEnd,
} from '@/lib/today-rail';
import { timeBlockColumns } from '@/lib/time-block-columns';

const HOUR_HEIGHT = 44;

export function TodayRail() {
  // The shared clock: a minute tick plus a catch-up when the page is shown
  // again, which this rail used to re-implement with its own two effects.
  const now = useNow();
  const settings = useLiveSettings();

  const today = useToday();
  const blocks = useLiveQuery(async () => {
    const all = await getDb().tasks.toArray();
    return tasksForTodayRail(all, today);
  }, [today]);

  const { startHour, endHour } = railHourRange(
    settings.workdayStart,
    settings.workdayEnd,
    blocks ?? [],
  );
  const hours = Array.from({ length: endHour - startHour + 1 }, (_, i) => startHour + i);
  const minutesIntoDay = (d: Date) => (d.getHours() - startHour) * 60 + d.getMinutes();
  const nowOffset = (minutesIntoDay(now) / 60) * HOUR_HEIGHT;
  const nextBlock = blocks ? nextRailBlock(blocks, now) : undefined;
  // Where each block is drawn, in pixels down the rail.
  const placed = (blocks ?? []).map((t) => {
    const start = new Date(t.startAt!);
    const end = validRailEnd(t.startAt!, t.endAt);
    const top = (minutesIntoDay(start) / 60) * HOUR_HEIGHT;
    const height = end
      ? Math.max(20, (railBlockMinutes(start, end, endHour) / 60) * HOUR_HEIGHT)
      : 32;
    return { task: t, start, end, top, height };
  });
  // Overlapping blocks share the rail's width instead of covering each other.
  const columns = timeBlockColumns(
    placed.map(({ task, top, height }) => ({ id: task.id, start: top, end: top + height })),
  );

  return (
    <div className="surface flex h-full flex-col overflow-hidden">
      <div className="hairline border-b px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-subtle-foreground font-mono text-[10px] tracking-[0.2em] uppercase">
              Hour rail
            </h2>
            <div className="mt-0.5 text-sm font-medium">{format(now, 'EEEE')}</div>
          </div>
          <div className="text-right">
            <div className="text-muted-foreground font-mono text-xs tabular-nums">
              {format(now, 'HH:mm')}
            </div>
            <div className="text-subtle-foreground mt-0.5 font-mono text-[10px]">
              {blocks ? `${blocks.length} block${blocks.length === 1 ? '' : 's'}` : 'loading'}
            </div>
          </div>
        </div>
        <div className="bg-bg-sunken mt-3 rounded-[12px] border px-3 py-2">
          <div className="text-subtle-foreground font-mono text-[10px] tracking-[0.16em] uppercase">
            Next block
          </div>
          <div className="text-muted-foreground mt-0.5 truncate text-xs">
            {/* Before the first read this said there was no upcoming block. */}
            {blocks === undefined
              ? 'Loading'
              : nextBlock
                ? `${format(new Date(nextBlock.startAt!), 'HH:mm')} · ${nextBlock.title}`
                : 'No upcoming time block'}
          </div>
        </div>
      </div>
      <div className="relative flex-1 scrollbar-thin overflow-y-auto">
        <div className="relative" style={{ height: hours.length * HOUR_HEIGHT }}>
          {hours.map((h, i) => (
            <div
              key={h}
              className="hairline absolute right-0 left-12 border-t"
              style={{ top: i * HOUR_HEIGHT }}
            >
              <span className="text-subtle-foreground absolute -top-2 -left-12 w-10 text-right font-mono text-[10px]">
                {h.toString().padStart(2, '0')}:00
              </span>
            </div>
          ))}
          {placed.map(({ task: t, start, end, top, height }) => {
            const done = t.status === 'done';
            const { column, columns: shared } = columns.get(t.id) ?? { column: 0, columns: 1 };
            return (
              <div
                key={t.id}
                className={cn(
                  'border-primary/30 bg-primary/15 text-foreground absolute rounded-md border px-2 py-1 text-[11px]',
                  'shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)]',
                  done && 'border-border bg-bg-sunken text-muted-foreground',
                )}
                // The rail's blocks sit between 3.5rem on the left and 0.5rem on
                // the right.
                style={{
                  top,
                  height,
                  left: `calc(3.5rem + (100% - 4rem) * ${column} / ${shared})`,
                  width: `calc((100% - 4rem) / ${shared} - ${shared > 1 ? 2 : 0}px)`,
                }}
              >
                <div className={cn('truncate font-medium', done && 'line-through')}>{t.title}</div>
                <div className="text-muted-foreground font-mono text-[10px]">
                  {format(start, 'HH:mm')}
                  {end ? <> to {format(end, 'HH:mm')}</> : null}
                  {done ? <> · done</> : null}
                </div>
              </div>
            );
          })}
          {blocks && blocks.length === 0 ? (
            <div className="bg-card/80 text-muted-foreground absolute top-16 right-2 left-14 rounded-[14px] border border-dashed px-3 py-4 text-center text-xs leading-5">
              Schedule a task with a start time to make the rail operational.
            </div>
          ) : null}
          {nowOffset >= 0 && nowOffset <= hours.length * HOUR_HEIGHT ? (
            <div
              className="absolute right-0 left-12 z-10 flex items-center"
              style={{ top: nowOffset }}
            >
              <span className="bg-primary -ml-1.5 size-2.5 rounded-full shadow-[0_0_0_3px_color-mix(in_oklch,var(--color-primary)_30%,transparent)]" />
              <span className="bg-primary/60 h-px flex-1" />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
