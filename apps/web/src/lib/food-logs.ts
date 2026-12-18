'use client';

import { computeFoodTotals, localDay, todayIso } from '@ops-dashboard/core';
import type { CaptureSource, FoodItem, FoodLog, MealType } from '@ops-dashboard/core';
import { newRecord, patchRecord, putRecord, softDeleteRecord } from './records';
import { compareText } from './compare-text';

const MAX_NUTRITION_ESTIMATE = 1_000_000;

export { computeFoodTotals };

/**
 * A stored nutrition number, or 0 when it cannot contribute to a total.
 *
 * `computeFoodTotals` only ever stores a rounded, non-negative, finite total,
 * and the write path recomputes totals from validated items rather than
 * trusting the caller. Synced rows skip all of that: `fromRow` casts without
 * validating, so a stored total or item estimate is not guaranteed to be a
 * usable number. Adding one raw makes the running sum NaN, which then renders
 * as "NaN kcal" and, in the weekly chart, makes `Math.max` NaN so every bar
 * height collapses.
 */
export function foodEstimate(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.min(value, MAX_NUTRITION_ESTIMATE)
    : 0;
}

export function safeFoodItems(value: unknown): FoodItem[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_FOOD_ITEMS).filter((item): item is FoodItem => {
    if (!item || typeof item !== 'object') return false;
    const candidate = item as Partial<FoodItem>;
    const estimates = [candidate.protein, candidate.carbs, candidate.fat];
    return (
      typeof candidate.name === 'string' &&
      Boolean(candidate.name.trim()) &&
      Array.from(candidate.name.trim()).length <= MAX_FOOD_ITEM_NAME_LENGTH &&
      (candidate.quantity === undefined || typeof candidate.quantity === 'string') &&
      (candidate.quantity === undefined ||
        Array.from(candidate.quantity.trim()).length <= MAX_FOOD_ITEM_QUANTITY_LENGTH) &&
      typeof candidate.calories === 'number' &&
      Number.isFinite(candidate.calories) &&
      candidate.calories >= 0 &&
      candidate.calories <= MAX_NUTRITION_ESTIMATE &&
      estimates.every(
        (estimate) =>
          estimate === undefined ||
          (typeof estimate === 'number' &&
            Number.isFinite(estimate) &&
            estimate >= 0 &&
            estimate <= MAX_NUTRITION_ESTIMATE),
      )
    );
  });
}

function addFoodTotal(total: number, value: number): number {
  return Math.min(Number.MAX_SAFE_INTEGER, total + value);
}

export interface FoodLogTotals {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

/** Totals across a set of food logs, ignoring unusable stored values. */
export function sumFoodLogTotals(
  logs: Array<Pick<FoodLog, 'totalCalories' | 'totalProtein' | 'totalCarbs' | 'totalFat'>>,
): FoodLogTotals {
  return logs.reduce<FoodLogTotals>(
    (totals, log) => ({
      calories: addFoodTotal(totals.calories, foodEstimate(log.totalCalories)),
      protein: addFoodTotal(totals.protein, foodEstimate(log.totalProtein)),
      carbs: addFoodTotal(totals.carbs, foodEstimate(log.totalCarbs)),
      fat: addFoodTotal(totals.fat, foodEstimate(log.totalFat)),
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 },
  );
}

export function compareFoodLogCreation(
  left: Pick<FoodLog, 'id' | 'createdAt'>,
  right: Pick<FoodLog, 'id' | 'createdAt'>,
): number {
  const leftTimestamp =
    typeof left.createdAt === 'string' ? Date.parse(left.createdAt) : Number.NaN;
  const rightTimestamp =
    typeof right.createdAt === 'string' ? Date.parse(right.createdAt) : Number.NaN;
  const leftValid = Number.isFinite(leftTimestamp);
  const rightValid = Number.isFinite(rightTimestamp);
  if (leftValid && rightValid && leftTimestamp !== rightTimestamp) {
    return leftTimestamp - rightTimestamp;
  }
  if (leftValid !== rightValid) return leftValid ? -1 : 1;
  return compareText(left.id, right.id);
}

/** Return live food logs whose stored date resolves to the requested day. */
export function foodLogsForDay(logs: FoodLog[], day: string): FoodLog[] {
  if (localDay(day) !== day) return [];
  return logs
    .filter((log) => !log.deletedAt && localDay(log.date) === day)
    .sort(compareFoodLogCreation);
}

/**
 * Calories per requested day, keyed in the order given. Each log is placed on
 * the local day its stored date resolves to, the same rule `foodLogsForDay`
 * uses, so a synced timestamp date counts toward the bar for the day that
 * lists it instead of being dropped by an exact key match.
 */
export function foodCaloriesByDay(
  logs: Array<Pick<FoodLog, 'date' | 'deletedAt' | 'totalCalories'>>,
  days: string[],
): Map<string, number> {
  const byDay = new Map<string, number>(days.map((day) => [day, 0]));
  for (const log of logs) {
    if (log.deletedAt) continue;
    const day = localDay(log.date);
    const total = day === undefined ? undefined : byDay.get(day);
    if (total === undefined) continue;
    byDay.set(day!, addFoodTotal(total, foodEstimate(log.totalCalories)));
  }
  return byDay;
}

const MEAL_TYPES = new Set<MealType>(['breakfast', 'lunch', 'dinner', 'snack']);
const CAPTURE_SOURCES = new Set<CaptureSource>(['text', 'voice', 'watch', 'journal', 'notepad']);
const MAX_FOOD_ITEMS = 100;
const MAX_FOOD_DESCRIPTION_LENGTH = 8_000;
const MAX_FOOD_ITEM_NAME_LENGTH = 500;
const MAX_FOOD_ITEM_QUANTITY_LENGTH = 200;

function normalizeFoodItems(items: unknown): FoodItem[] {
  if (!Array.isArray(items)) throw new Error('Food items must be valid.');
  if (items.length > MAX_FOOD_ITEMS)
    throw new Error('Food items must contain at most 100 entries.');
  return items.map((item) => {
    if (!item || typeof item !== 'object') throw new Error('Food items must be valid.');
    const candidate = item as Partial<FoodItem>;
    if (typeof candidate.name !== 'string') throw new Error('Food items must be valid.');
    if (candidate.quantity !== undefined && typeof candidate.quantity !== 'string') {
      throw new Error('Food items must be valid.');
    }
    const name = candidate.name.trim();
    if (!name) throw new Error('Food item name is required.');
    if (Array.from(name).length > MAX_FOOD_ITEM_NAME_LENGTH) {
      throw new Error('Food item name must contain at most 500 characters.');
    }
    if (
      !Number.isFinite(candidate.calories) ||
      (candidate.calories ?? -1) < 0 ||
      candidate.calories! > MAX_NUTRITION_ESTIMATE
    ) {
      throw new Error('Food item calories must be a non-negative number.');
    }
    for (const [label, value] of [
      ['protein', candidate.protein],
      ['carbs', candidate.carbs],
      ['fat', candidate.fat],
    ] as const) {
      if (
        value !== undefined &&
        (!Number.isFinite(value) || value < 0 || value > MAX_NUTRITION_ESTIMATE)
      ) {
        throw new Error(`Food item ${label} must be a non-negative number.`);
      }
    }
    const quantity = candidate.quantity?.trim();
    if (quantity && Array.from(quantity).length > MAX_FOOD_ITEM_QUANTITY_LENGTH) {
      throw new Error('Food item quantity must contain at most 200 characters.');
    }
    return {
      name,
      ...(quantity ? { quantity } : {}),
      calories: candidate.calories!,
      ...(candidate.protein !== undefined ? { protein: candidate.protein } : {}),
      ...(candidate.carbs !== undefined ? { carbs: candidate.carbs } : {}),
      ...(candidate.fat !== undefined ? { fat: candidate.fat } : {}),
    };
  });
}

function normalizeFoodPatch(patch: Partial<FoodLog>): Partial<FoodLog> {
  const normalized = { ...patch };
  if (Object.hasOwn(normalized, 'description')) {
    if (typeof normalized.description !== 'string') {
      throw new Error('Food description is required.');
    }
    normalized.description = normalized.description.trim();
    if (!normalized.description) throw new Error('Food description is required.');
    if (Array.from(normalized.description).length > MAX_FOOD_DESCRIPTION_LENGTH) {
      throw new Error('Food description must contain at most 8000 characters.');
    }
  }
  if (Object.hasOwn(normalized, 'date')) {
    if (typeof normalized.date !== 'string') throw new Error('Food log date must be valid.');
    assertFoodDate(normalized.date);
  }
  if (Object.hasOwn(normalized, 'mealType') && !MEAL_TYPES.has(normalized.mealType!)) {
    throw new Error('Meal type must be valid.');
  }
  if (normalized.source !== undefined && !CAPTURE_SOURCES.has(normalized.source)) {
    throw new Error('Food log source must be valid.');
  }
  for (const key of ['totalCalories', 'totalProtein', 'totalCarbs', 'totalFat'] as const) {
    delete normalized[key];
  }
  if (Object.hasOwn(normalized, 'items')) {
    if (!normalized.items) throw new Error('Food items must be valid.');
    normalized.items = normalizeFoodItems(normalized.items);
    Object.assign(normalized, computeFoodTotals(normalized.items));
  }
  return normalized;
}

export interface CreateFoodLogInput {
  /** What the user actually said/typed. */
  description: string;
  items: FoodItem[];
  mealType?: MealType;
  /** Local YYYY-MM-DD; defaults to today. */
  date?: string;
  source?: CaptureSource;
}

/** Create a food log; totals are always derived from the items. */
export function createFoodLog(input: CreateFoodLogInput): Promise<FoodLog> {
  const fields = normalizeFoodPatch({
    description: input.description,
    items: input.items,
    mealType: input.mealType ?? 'snack',
    date: input.date ?? todayIso(),
    source: input.source,
  });

  return putRecord(
    'foodLogs',
    newRecord<FoodLog>({
      date: fields.date!,
      mealType: fields.mealType!,
      description: fields.description!,
      items: fields.items!,
      ...computeFoodTotals(fields.items!),
      ...(fields.source ? { source: fields.source } : {}),
    }),
  );
}

export function updateFoodLog(id: string, patch: Partial<FoodLog>) {
  return patchRecord<FoodLog>('foodLogs', id, normalizeFoodPatch(patch));
}

function assertFoodDate(date: string): void {
  if (localDay(date) !== date) throw new Error('Food log date must be valid.');
}

export const deleteFoodLog = (id: string) => softDeleteRecord<FoodLog>('foodLogs', id);
