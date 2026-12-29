'use client';

import { getDb, matchByName, parseQuickAdd, todayIso } from '@ops-dashboard/core';
import type {
  CaptureKind,
  CaptureSource,
  FoodItem,
  MealType,
  Priority,
  Project,
  Routine,
  Task,
} from '@ops-dashboard/core';
import { createCapture, dismissCapture, setCaptureRoute } from './captures';
import { createFoodLog, deleteFoodLog } from './food-logs';
import { createJournalEntry, deleteJournalEntry } from './journal';
import { createNote, deleteNote } from './notes';
import { createQuote, deleteQuote, makeThought } from './quotes';
import { isRoutineActiveOn, isRoutineDoneOn, toggleRoutineCheck } from './routines';
import { addTask, addTaskToProject, softDeleteTask } from './tasks';
import { fetchWithTimeout } from './fetch-timeout';
import { journalEntrySource } from './journal-source';
import {
  boundedDraftText,
  brainDumpChunks,
  MAX_NUTRITION_ESTIMATE,
  MAX_ROUTED_FOOD_ITEMS,
  MAX_ROUTED_FOOD_TEXT_LENGTH,
  MAX_ROUTED_ITEMS,
  MAX_ROUTED_TITLE_LENGTH,
  routedTag,
  normalizeBrainDumpItems,
  type RoutedItemDraft,
} from './brain-dump-result';

export { journalEntrySource } from './journal-source';
export { normalizeBrainDumpItem, type RoutedItemDraft } from './brain-dump-result';

export interface RoutedResult {
  captureId: string;
  kind: CaptureKind;
  title: string;
  recordType: 'task' | 'journalEntry' | 'note' | 'quote' | 'foodLog' | 'routineCheck';
  recordId: string;
  /** e.g. the project name, "640 kcal", or the routine name. */
  detail?: string;
  /** Set on fallback results created while the AI was unreachable. */
  aiOffline?: boolean;
  undo: () => Promise<void>;
}

/** Marks a dump typed in the food log, so the model files it as food. */
export const FOOD_LOG_PREFIX = '(food log) ';

interface RouteContext {
  projects: Project[];
  routines: Routine[];
  source: CaptureSource;
}

/**
 * The universal capture path: send ANY free-form dump (one line or a ramble)
 * through /api/braindump, then file every returned item into its real record
 * through the sync-aware lib helpers. Each item gets its own Capture for the
 * Inbox audit trail and an undo closure that soft-deletes what was created.
 * When the AI is unreachable, every non-empty line becomes a task (NL date
 * parsing still applies) and results are flagged aiOffline.
 * `onFailed` gets the text of each item that could not be saved, so a caller
 * that clears its input can hand those back.
 */
export async function processBrainDump(
  raw: string,
  source: CaptureSource,
  onFailed: (text: string) => void = () => {},
): Promise<RoutedResult[]> {
  const text = raw.trim();
  if (!text) return [];

  const db = getDb();
  const [projects, routines] = await Promise.all([
    db.projects
      .filter(
        (p) => !p.deletedAt && !p.archivedAt && p.status !== 'archived' && p.status !== 'done',
      )
      .toArray(),
    // Only routines that accept a check-in today: toggleRoutineCheck refuses a
    // finished fixed routine, which left a matching habit capture unrouted
    // instead of falling back to a task.
    db.routines
      .filter((r) => !r.deletedAt && !r.archivedAt && isRoutineActiveOn(r, todayIso()))
      .toArray(),
  ]);

  const ctx: RouteContext = { projects, routines, source };
  // The route reads at most MAX_BRAIN_DUMP_TEXT_LENGTH characters, so a long
  // dump goes up in pieces; otherwise everything past the limit was dropped.
  const results: RoutedResult[] = [];
  for (const chunk of brainDumpChunks(text)) {
    results.push(...(await processBrainDumpChunk(chunk, ctx, onFailed)));
  }
  return results;
}

async function processBrainDumpChunk(
  text: string,
  ctx: RouteContext,
  onFailed: (text: string) => void,
): Promise<RoutedResult[]> {
  let drafts: RoutedItemDraft[] | null = null;
  try {
    const res = await fetchWithTimeout('/api/braindump', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text,
        context: {
          projects: ctx.projects.map((p) => p.name),
          routines: ctx.routines.map((r) => r.name),
          date: todayIso(),
        },
      }),
    });
    const json = (await res.json()) as { ok?: boolean; items?: RoutedItemDraft[] };
    drafts = acceptedBrainDumpItems(res.ok, json);
  } catch {
    /* network error / offline -> fallback below */
  }

  if (!drafts) return fallbackToTasks(text, ctx.source, onFailed);

  const results: RoutedResult[] = [];
  for (const draft of drafts) {
    if (typeof draft?.title !== 'string' || !draft.title.trim()) continue;
    try {
      results.push(await routeItem(draft, ctx));
    } catch (err) {
      console.error('[route-items] failed to route an item:', err);
      onFailed(draftText(draft));
    }
  }
  // A valid AI response means the network path worked. If every individual
  // persistence attempt failed, do not replay the entire input through the
  // offline fallback: an item may have been written before a later routing
  // step failed, and replaying it can create duplicates.
  return results;
}

/** One line holding what the user said about an item, ready to route again. */
function draftText(draft: RoutedItemDraft): string {
  return [draft.title, draft.dueText, draft.notes]
    .map((part) => part?.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ');
}

export function acceptedBrainDumpItems(
  responseOk: boolean,
  value: unknown,
): RoutedItemDraft[] | null {
  if (!responseOk || !value || typeof value !== 'object') return null;
  const payload = value as { ok?: unknown; items?: unknown };
  if (payload.ok !== true || !Array.isArray(payload.items)) return null;
  const items = normalizeBrainDumpItems(payload.items);
  return items.length > 0 ? items : null;
}

async function routeItem(draft: RoutedItemDraft, ctx: RouteContext): Promise<RoutedResult> {
  const title = (draft.title ?? '').trim();
  const cap = await createCapture(title, ctx.source);
  try {
    return await fileItem(cap.id, title, draft, ctx);
  } catch (err) {
    await dropFailedCapture(cap.id);
    throw err;
  }
}

/**
 * Dismiss the capture of an item that could not be filed. The caller hands the
 * text back to try again, and each try makes its own capture, so the failed
 * ones stayed pending for good: in the Inbox count, the app badge, and the
 * briefing's routing queue, for work that had since been saved.
 */
async function dropFailedCapture(captureId: string): Promise<void> {
  try {
    await dismissCapture(captureId);
  } catch (err) {
    console.error('[route-items] could not dismiss a failed capture:', err);
  }
}

async function fileItem(
  captureId: string,
  title: string,
  draft: RoutedItemDraft,
  ctx: RouteContext,
): Promise<RoutedResult> {
  const aiKind = normalizeCaptureKind(draft.kind);

  switch (aiKind) {
    case 'food':
      return routeFood(captureId, title, draft, ctx.source);
    case 'habit': {
      const routine = matchByName(ctx.routines, draft.routineName ?? title);
      if (routine) return routeHabit(captureId, title, routine);
      // No matching routine: degrade to a task rather than dropping the item.
      return routeTask(captureId, aiKind, title, draft, ctx);
    }
    case 'journal':
      return routeJournal(captureId, title, draft, ctx.source);
    case 'note':
    case 'person':
      return routeNote(captureId, aiKind, title, draft);
    case 'quote':
      return routeQuote(captureId, title, draft);
    default:
      // task, event (dated task), and anything unrecognized.
      return routeTask(captureId, aiKind, title, draft, ctx);
  }
}

async function routeTask(
  captureId: string,
  aiKind: CaptureKind,
  title: string,
  draft: RoutedItemDraft,
  ctx: RouteContext,
): Promise<RoutedResult> {
  const project = matchByName(ctx.projects, draft.projectName);
  const dueText = draft.dueText?.trim();
  const input = dueText ? `${title} ${dueText}` : title;
  // Tags and priority marks left in the title ("Fix the login #web !!") are
  // read and removed by quick add. The model often returns neither, and sending
  // that as "none" replaced what was read, so both were gone from the task.
  const priority = normalizeCapturePriority(draft.priority);
  const overrides: Partial<Task> = {
    ...(priority > 0 ? { priority } : {}),
    tags: normalizeCaptureTags([...parseQuickAdd(input).tags, ...(draft.tags ?? [])]),
    ...(draft.notes?.trim() ? { notes: draft.notes.trim() } : {}),
  };
  const task = project
    ? await addTaskToProject(input, project, overrides)
    : await addTask(input, overrides);
  await setCaptureRoute(captureId, { type: 'task', id: task.id }, aiKind, title);
  return {
    captureId,
    kind: aiKind,
    title: task.title,
    recordType: 'task',
    recordId: task.id,
    ...(project ? { detail: project.name } : {}),
    undo: async () => {
      await softDeleteTask(task.id);
      await dismissCapture(captureId);
    },
  };
}

async function routeFood(
  captureId: string,
  title: string,
  draft: RoutedItemDraft,
  source: CaptureSource,
): Promise<RoutedResult> {
  const items = normalizeCaptureFoodItems(draft.food?.items);
  const log = await createFoodLog({
    description: title,
    items,
    mealType: toMealType(draft.food?.mealType),
    source,
  });
  await setCaptureRoute(captureId, { type: 'food', id: log.id }, 'food', title);
  return {
    captureId,
    kind: 'food',
    title,
    recordType: 'foodLog',
    recordId: log.id,
    detail: `${log.totalCalories} kcal`,
    undo: async () => {
      await deleteFoodLog(log.id);
      await dismissCapture(captureId);
    },
  };
}

async function routeHabit(
  captureId: string,
  title: string,
  routine: Routine,
): Promise<RoutedResult> {
  const date = todayIso();
  // Read the day the way the Routines page does. Looking at one record for the
  // exact day missed a check another device had left beside an unchecked one,
  // or one stored as an instant, and undoing the capture then cleared a
  // check-in the user had made before it.
  const checks = await getDb().routineChecks.where('routineId').equals(routine.id).toArray();
  const changed = !isRoutineDoneOn(checks, routine.id, date);
  if (changed) await toggleRoutineCheck(routine.id, date, true, 'capture');
  await setCaptureRoute(captureId, { type: 'habit', id: routine.id }, 'habit', title);
  return {
    captureId,
    kind: 'habit',
    title,
    recordType: 'routineCheck',
    recordId: routine.id,
    detail: routine.name,
    undo: async () => {
      if (changed) await toggleRoutineCheck(routine.id, date, false, 'capture');
      await dismissCapture(captureId);
    },
  };
}

async function routeJournal(
  captureId: string,
  title: string,
  draft: RoutedItemDraft,
  source: CaptureSource,
): Promise<RoutedResult> {
  const notes = draft.notes?.trim();
  const entry = await createJournalEntry({
    body: notes ? `${title}\n${notes}` : title,
    source: journalEntrySource(source),
  });
  await setCaptureRoute(captureId, { type: 'journal', id: entry.id }, 'journal', title);
  return {
    captureId,
    kind: 'journal',
    title,
    recordType: 'journalEntry',
    recordId: entry.id,
    undo: async () => {
      await deleteJournalEntry(entry.id);
      await dismissCapture(captureId);
    },
  };
}

async function routeNote(
  captureId: string,
  aiKind: CaptureKind,
  title: string,
  draft: RoutedItemDraft,
): Promise<RoutedResult> {
  const note = await createNote({
    title,
    body: draft.notes?.trim() || title,
    tags: normalizeCaptureTags(draft.tags),
  });
  await setCaptureRoute(captureId, { type: 'note', id: note.id }, aiKind, title);
  return {
    captureId,
    kind: aiKind,
    title,
    recordType: 'note',
    recordId: note.id,
    undo: async () => {
      await deleteNote(note.id);
      await dismissCapture(captureId);
    },
  };
}

async function routeQuote(
  captureId: string,
  title: string,
  draft: RoutedItemDraft,
): Promise<RoutedResult> {
  // A quote has no notes field, so what was said around it (who said it, where
  // it came from) was dropped. Its first thought is where the app shows that.
  const notes = draft.notes?.trim();
  const quote = await createQuote({
    text: title,
    tags: normalizeCaptureTags(draft.tags),
    ...(notes ? { thoughts: [makeThought(notes)] } : {}),
  });
  await setCaptureRoute(captureId, { type: 'quote', id: quote.id }, 'quote', title);
  return {
    captureId,
    kind: 'quote',
    title,
    recordType: 'quote',
    recordId: quote.id,
    undo: async () => {
      await deleteQuote(quote.id);
      await dismissCapture(captureId);
    },
  };
}

/** AI unreachable: every non-empty line becomes a task; NL parsing still works. */
async function fallbackToTasks(
  text: string,
  source: CaptureSource,
  onFailed: (text: string) => void,
): Promise<RoutedResult[]> {
  const lines = fallbackCaptureLines(text);
  const results: RoutedResult[] = [];
  for (const line of lines) {
    // One line that cannot be saved must not stop the rest: the rejection
    // reached the caller with the earlier lines already filed, so they were
    // never listed and a retry filed them twice.
    let captureId: string | undefined;
    try {
      const cap = await createCapture(line, source);
      captureId = cap.id;
      // The food log marker is for the model. Offline there is no model to read
      // it, and it ended up in the title of the task.
      const text = line.startsWith(FOOD_LOG_PREFIX)
        ? `Log food: ${line.slice(FOOD_LOG_PREFIX.length)}`
        : line;
      const title = boundedDraftText(text, MAX_ROUTED_TITLE_LENGTH) ?? text;
      // Dictation and pasted paragraphs arrive as one line. Everything past
      // the title limit was dropped while the notepad cleared the text, so
      // keep the full line in the notes, as /api/capture does without AI.
      const task = title === text ? await addTask(text) : await addTask(title, { notes: text });
      await setCaptureRoute(cap.id, { type: 'task', id: task.id });
      results.push({
        captureId: cap.id,
        kind: 'task',
        title: task.title,
        recordType: 'task',
        recordId: task.id,
        aiOffline: true,
        undo: async () => {
          await softDeleteTask(task.id);
          await dismissCapture(cap.id);
        },
      });
    } catch (err) {
      console.error('[route-items] failed to save an offline line:', err);
      if (captureId) await dropFailedCapture(captureId);
      onFailed(line);
    }
  }
  return results;
}

/** The most characters a task's notes hold. */
const MAX_OFFLINE_LINE_LENGTH = 4_000;

// A leading list bullet, number, or checkbox: "- ", "* ", "• ", "1. ", "2) ",
// "[ ] ", "- [x] ". The marker needs trailing whitespace, so "-5 degrees" and
// "1.5 hours" keep their text.
const LIST_MARKER_RE = /^\s*(?:(?:[-*+\u2022]|\d{1,3}[.)])\s+)?(?:\[[ xX]?\]\s+)?/;

/**
 * Offline, each line of the dump becomes one task. The capture prompt expects
 * "mixed lists", and with the AI unreachable a pasted bullet list was filed as
 * tasks titled "- Call Sam", so the list marker is dropped first. A line that
 * is only a marker is skipped.
 *
 * Lines come back whole. One too long for a task's notes becomes several, so
 * none of it is lost.
 */
export function fallbackCaptureLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(LIST_MARKER_RE, '').trim())
    .filter(Boolean)
    .slice(0, MAX_ROUTED_ITEMS)
    .flatMap((line) => brainDumpChunks(line, MAX_OFFLINE_LINE_LENGTH));
}

const KNOWN_KINDS: CaptureKind[] = [
  'task',
  'note',
  'journal',
  'event',
  'person',
  'quote',
  'routine',
  'food',
  'habit',
];

export function normalizeCaptureKind(kind: unknown): CaptureKind {
  const normalized = typeof kind === 'string' ? kind.trim().toLowerCase() : undefined;
  return KNOWN_KINDS.includes(normalized as CaptureKind) ? (normalized as CaptureKind) : 'task';
}

export function normalizeCapturePriority(p: number | undefined): Priority {
  if (typeof p !== 'number' || !Number.isFinite(p)) return 0;
  return Math.min(3, Math.max(0, Math.round(p))) as Priority;
}

export function normalizeCaptureTags(tags: string[] | undefined): string[] {
  if (!Array.isArray(tags)) return [];
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const value of tags) {
    if (normalized.length >= 20) break;
    // Bound first, then canonicalize through the same helper the brain dump
    // path uses. Lowercasing without NFKC left this route storing "café" and
    // "cafe\u0301" (and "\uFF2C\uFF33\uFF27" and "LSG") as separate tags, so the
    // same tag captured two ways did not collapse.
    const bounded = boundedDraftText(value, 64);
    const tag = bounded ? routedTag(bounded) : undefined;
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      normalized.push(tag);
    }
  }
  return normalized;
}

const MEAL_TYPES: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];

function toMealType(v: string | undefined): MealType {
  const normalized = v?.trim().toLowerCase();
  return MEAL_TYPES.includes(normalized as MealType) ? (normalized as MealType) : 'snack';
}

type DraftFoodItem = NonNullable<NonNullable<RoutedItemDraft['food']>['items']>[number];

export function normalizeCaptureFoodItems(value: unknown): FoodItem[] {
  if (!Array.isArray(value)) return [];
  const items: FoodItem[] = [];
  for (const raw of value) {
    if (items.length >= MAX_ROUTED_FOOD_ITEMS) break;
    const item = toFoodItem(raw as DraftFoodItem);
    if (item) items.push(item);
  }
  return items;
}

function boundedFoodText(value: unknown): string {
  return typeof value === 'string'
    ? Array.from(value.trim()).slice(0, MAX_ROUTED_FOOD_TEXT_LENGTH).join('')
    : '';
}

function toFoodItem(raw: DraftFoodItem): FoodItem | null {
  const name = boundedFoodText(raw?.name);
  if (!name) return null;
  const quantity = boundedFoodText(raw?.quantity);
  const protein = roundMacro(raw?.protein);
  const carbs = roundMacro(raw?.carbs);
  const fat = roundMacro(raw?.fat);
  return {
    name,
    ...(quantity ? { quantity } : {}),
    calories: roundMacro(raw?.calories) ?? 0,
    ...(protein !== undefined ? { protein } : {}),
    ...(carbs !== undefined ? { carbs } : {}),
    ...(fat !== undefined ? { fat } : {}),
  };
}

function roundMacro(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v)
    ? Math.min(MAX_NUTRITION_ESTIMATE, Math.max(0, Math.round(v)))
    : undefined;
}
