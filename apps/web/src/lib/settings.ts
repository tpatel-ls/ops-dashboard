'use client';

import { DEFAULT_SETTINGS, getDb } from '@ops-dashboard/core';
import type { Settings } from '@ops-dashboard/core';

/** Fails to compile when T still has members, naming the missing ones. */
type Exhaustive<T extends never> = T;

const THEMES = ['light', 'dark', 'system'] as const satisfies readonly Settings['theme'][];
export const DEFAULT_VIEWS = [
  'today',
  'week',
  'month',
  'kanban',
  'whiteboard',
  'calendar',
  'inbox',
  'tasks',
  'routines',
  'habits',
  'projects',
  'content',
  'library',
  'people',
  'domains',
] as const satisfies readonly Settings['defaultView'][];

// These lists drive the settings form and reject unknown stored values, so a
// theme or view added to the core union but missing here would be silently
// unreachable. Assert both cover their union.
export type UnlistedTheme = Exhaustive<Exclude<Settings['theme'], (typeof THEMES)[number]>>;
export type UnlistedDefaultView = Exhaustive<
  Exclude<Settings['defaultView'], (typeof DEFAULT_VIEWS)[number]>
>;

export function defaultViewPath(view: Settings['defaultView']): string {
  return view === 'whiteboard' ? '/whiteboards' : `/${view}`;
}

function booleanSetting(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function listedSetting<T extends string>(value: unknown, values: readonly T[], fallback: T): T {
  return typeof value === 'string' && values.includes(value as T) ? (value as T) : fallback;
}

function boundedMinutes(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function clockTime(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return fallback;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? value : fallback;
}

function timeZone(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const candidate = value.trim();
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: candidate }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/** Fill settings added after the first schema and repair invalid timer values. */
export function normalizeSettings(value?: Partial<Settings> | null): Settings {
  const normalizedTimeZone = timeZone(value?.timezone);
  const requestedWorkdayStart = clockTime(value?.workdayStart, DEFAULT_SETTINGS.workdayStart);
  const requestedWorkdayEnd = clockTime(value?.workdayEnd, DEFAULT_SETTINGS.workdayEnd);
  const workdayRangeValid = requestedWorkdayStart < requestedWorkdayEnd;
  return {
    id: 'singleton',
    workdayStart: workdayRangeValid ? requestedWorkdayStart : DEFAULT_SETTINGS.workdayStart,
    workdayEnd: workdayRangeValid ? requestedWorkdayEnd : DEFAULT_SETTINGS.workdayEnd,
    weekStartsOn:
      value?.weekStartsOn === 0 || value?.weekStartsOn === 1
        ? value.weekStartsOn
        : DEFAULT_SETTINGS.weekStartsOn,
    theme: listedSetting(value?.theme, THEMES, DEFAULT_SETTINGS.theme),
    syncEnabled: booleanSetting(value?.syncEnabled, DEFAULT_SETTINGS.syncEnabled),
    defaultView: listedSetting(value?.defaultView, DEFAULT_VIEWS, DEFAULT_SETTINGS.defaultView),
    leftyMode: booleanSetting(value?.leftyMode, DEFAULT_SETTINGS.leftyMode),
    pomodoroFocusMinutes: boundedMinutes(
      value?.pomodoroFocusMinutes,
      DEFAULT_SETTINGS.pomodoroFocusMinutes,
      5,
      90,
    ),
    pomodoroBreakMinutes: boundedMinutes(
      value?.pomodoroBreakMinutes,
      DEFAULT_SETTINGS.pomodoroBreakMinutes,
      1,
      30,
    ),
    dailyReviewAt: clockTime(value?.dailyReviewAt, DEFAULT_SETTINGS.dailyReviewAt),
    ...(normalizedTimeZone ? { timezone: normalizedTimeZone } : {}),
    aiEnabled: booleanSetting(value?.aiEnabled, DEFAULT_SETTINGS.aiEnabled),
    captureAutoReminder: booleanSetting(
      value?.captureAutoReminder,
      DEFAULT_SETTINGS.captureAutoReminder,
    ),
    slippingDays: boundedMinutes(value?.slippingDays, DEFAULT_SETTINGS.slippingDays, 1, 365),
    updatedAt:
      typeof value?.updatedAt === 'string' && Number.isFinite(Date.parse(value.updatedAt))
        ? new Date(Date.parse(value.updatedAt)).toISOString()
        : new Date().toISOString(),
  };
}

/** Read settings, seeding the singleton on first access. */
export async function getSettings(): Promise<Settings> {
  const db = getDb();
  const existing = await db.settings.get('singleton');
  const normalized = normalizeSettings(existing);
  if (!existing || JSON.stringify(existing) !== JSON.stringify(normalized)) {
    // Writing the repaired copy back only saves the next reader the repair,
    // which `useLiveSettings` repeats anyway. With storage full it rejected,
    // and the read that had already succeeded was lost with it: the Settings
    // page (and its Export JSON) never left the loading skeleton, and the home
    // route skipped the chosen default view. `updateSettings` still reports a
    // failed save, since its own write throws.
    try {
      await db.settings.put(normalized);
    } catch {
      // Keep the normalized settings that were read.
    }
  }
  return normalized;
}

/** Patch settings (settings are device-local; not synced). */
export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const db = getDb();
  const current = await getSettings();
  const next = normalizeSettings({ ...current, ...patch, updatedAt: new Date().toISOString() });
  await db.settings.put(next);
  return next;
}
