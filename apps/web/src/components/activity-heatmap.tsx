'use client';

import { ActivityCalendar } from 'react-activity-calendar';
import { CalendarDays } from 'lucide-react';
import { cn } from '@ops-dashboard/ui';
import { activityPointsSummary, type ActivityDay } from '@/lib/activity';
import { useLiveSettings } from '@/lib/use-settings';
import { useTheme } from './theme-provider';

interface ActivityHeatmapProps {
  data: ActivityDay[];
}

/*
  Five-step amber ramps derived from the project oklch palette.
  Level 0 is the faint surface/sunken color; levels 1-4 escalate
  through the burnt-amber primary signature.

  Light mode ramp  (warm paper → burnt amber)
    0: oklch(0.96 0.006 80)   ~ bg-sunken  →  #F2EDE4
    1: oklch(0.92 0.04  50)   soft peach   →  #EDD8C0
    2: oklch(0.82 0.10  42)   light amber  →  #D4A96A
    3: oklch(0.72 0.15  38)   amber        →  #B87A2F
    4: oklch(0.60 0.20  35)   deep amber   →  #8C4E0A

  Dark mode ramp  (deep bg → bright amber)
    0: oklch(0.19 0.01 280)   ~ bg-raised  →  #27252F
    1: oklch(0.28 0.06  42)   muted amber  →  #3D2E19
    2: oklch(0.42 0.11  40)   warm mid     →  #6B4118
    3: oklch(0.60 0.18  40)   amber        →  #A3601A
    4: oklch(0.74 0.17  42)   bright amber →  #C9882E

  Using CSS var-backed hex approximations so we stay consistent with
  the design system while satisfying react-activity-calendar's
  plain-string color requirement.
*/
const LIGHT_RAMP: [string, string, string, string, string] = [
  '#F2EDE4', // level 0 - faint paper
  '#EDD8C0', // level 1 - soft peach
  '#D4A96A', // level 2 - light amber
  '#B87A2F', // level 3 - amber
  '#8C4E0A', // level 4 - deep amber
];

const DARK_RAMP: [string, string, string, string, string] = [
  '#27252F', // level 0 - deep bg
  '#3D2E19', // level 1 - muted amber shadow
  '#6B4118', // level 2 - warm mid
  '#A3601A', // level 3 - amber
  '#C9882E', // level 4 - bright amber
];

export function ActivityHeatmap({ data }: ActivityHeatmapProps) {
  // ThemeProvider already owns the resolved light/dark value and is what puts
  // the `.dark` class on <html> in the first place. This component used to
  // watch that class with its own MutationObserver, seeded to dark, so in light
  // mode the ramp rendered dark for a frame before the effect corrected it.
  const dark = useTheme().resolved === 'dark';
  // Every other week-aware view reads this setting, including the weekly
  // stats directly above this heatmap on the habits page. `weekStart` here
  // takes the same 0-is-Sunday index the setting stores.
  const weekStartsOn = useLiveSettings().weekStartsOn;
  const { total, peak } = activityPointsSummary(data);
  const activeDays = data.filter((day) => day.count > 0).length;

  if (!data || data.length === 0) {
    return (
      <div
        className={cn('surface text-muted-foreground flex items-center justify-center p-8 text-sm')}
      >
        No activity data yet - start completing tasks, routines, and journal entries.
      </div>
    );
  }

  return (
    <div className={cn('surface overflow-hidden p-0')}>
      <div className="hairline flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="bg-primary/10 text-primary flex size-8 items-center justify-center rounded-[10px]">
            <CalendarDays className="size-4" aria-hidden />
          </span>
          <div>
            <h2 className="text-sm font-semibold tracking-tight">Year identity ledger</h2>
            <p className="text-muted-foreground text-xs">Every completed action leaves a mark.</p>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          <MiniMetric label="points" value={total} />
          <MiniMetric label="days" value={activeDays} />
          <MiniMetric label="peak" value={peak} />
        </div>
      </div>
      <div className="scrollbar-thin overflow-x-auto p-5">
        <ActivityCalendar
          data={data}
          maxLevel={4}
          weekStart={weekStartsOn}
          colorScheme={dark ? 'dark' : 'light'}
          theme={{
            light: LIGHT_RAMP,
            dark: DARK_RAMP,
          }}
          showWeekdayLabels
          // The habits page relies on this legend; it has no swatch row of its own.
          showColorLegend
          fontSize={11}
          labels={{
            // The calendar fills {{count}} with its own unrounded sum.
            totalCount: `${total} activity points in the last year`,
          }}
          style={{
            color: dark ? 'oklch(0.96 0.005 80)' : 'oklch(0.48 0.015 280)',
          }}
        />
      </div>
    </div>
  );
}

function MiniMetric({ label, value }: { label: string; value: number }) {
  return (
    <div className="bg-bg-sunken min-w-[54px] rounded-[10px] border px-2 py-1.5">
      <div className="font-mono text-sm font-semibold tabular-nums">{value}</div>
      <div className="text-subtle-foreground font-mono text-[9px] tracking-[0.12em] uppercase">
        {label}
      </div>
    </div>
  );
}
