import Anthropic from '@anthropic-ai/sdk';
import { NextResponse } from 'next/server';
import { newId, parseQuickAdd, quickAddToTask } from '@ops-dashboard/core';
import type {
  Capture,
  CaptureKind,
  JournalEntry,
  Task,
  AppNotification,
} from '@ops-dashboard/core';
import { getAnthropic, MODELS } from '@/lib/server/ai';
import { bearerSecretMatches, requestAllowed } from '@/lib/server/guard';
import { normalizeTimezoneOffset, timeZoneOffsetMinutes } from '@/lib/server/timezone';
import { captureCallerInstant, captureParserNow } from '@/lib/server/capture-time';
import { boundedText } from '@/lib/server/input';
import { triageRequest } from '@/lib/server/triage-request';
import { normalizeTriageResult, type TriageResult } from '@/lib/server/triage-result';
import { MAX_ROUTED_TITLE_LENGTH } from '@/lib/brain-dump-result';
import { journalEntrySource } from '@/lib/journal-source';
import { excerpt } from '@/lib/excerpt';
import { createClient } from '@/utils/supabase/server';
import { createAdminClient, getSingleUserId } from '@/utils/supabase/admin';
import { SYNC_TABLES, toRow } from '@/lib/sync/mapping';
import type { SupabaseClient } from '@supabase/supabase-js';

export const runtime = 'nodejs';

const MAX_RAW = 4000;
/** The feed refuses a notification title over 200 characters; `excerpt` adds an ellipsis. */
const MAX_NOTIFICATION_TITLE_EXCERPT = 200 - 'Captured: '.length - 1;

function bearerMatches(req: Request): boolean {
  return bearerSecretMatches(req.headers.get('authorization'), process.env.OPS_API_SECRET);
}

/** Resolve the persistence target: admin client (watch bearer) or session client (in-app). */
async function resolveTarget(
  req: Request,
): Promise<{ supabase: SupabaseClient; userId: string } | null> {
  if (bearerMatches(req)) {
    const admin = createAdminClient();
    if (!admin) return null;
    const userId = await getSingleUserId(admin);
    return userId ? { supabase: admin, userId } : null;
  }
  const session = await createClient();
  if (!session) return null;
  const { data } = await session.auth.getClaims();
  const userId = data?.claims?.sub;
  return userId ? { supabase: session, userId } : null;
}

function meta(deviceId: string) {
  const now = new Date().toISOString();
  return { id: newId(), createdAt: now, updatedAt: now, version: 1, deviceId };
}

/**
 * Shift parsed time INSTANTS (dueAt/startAt/endAt) from the server's local frame
 * into the caller's local time. `scheduledFor` is deliberately left untouched: it is a
 * date-only LOCAL calendar day that the parser already set from the user's
 * wall-clock text. Re-deriving it from the shifted UTC instant would land it on
 * the wrong day whenever the local time straddles UTC midnight.
 */
function applyTzOffset(
  task: Task,
  tzOffsetMinutes: number | undefined,
  timeZone: string | undefined,
): Task {
  if (typeof tzOffsetMinutes !== 'number' || !Number.isFinite(tzOffsetMinutes)) return task;
  const shift = (iso?: string) =>
    iso ? captureCallerInstant(iso, tzOffsetMinutes, timeZone) : iso;
  const dueAt = shift(task.dueAt);
  const startAt = shift(task.startAt);
  const endAt = shift(task.endAt);
  return {
    ...task,
    ...(dueAt ? { dueAt } : {}),
    ...(startAt ? { startAt } : {}),
    ...(endAt ? { endAt } : {}),
  };
}

function localDate(tzOffsetMinutes: number | undefined): string {
  const ms =
    typeof tzOffsetMinutes === 'number' && Number.isFinite(tzOffsetMinutes)
      ? Date.now() - tzOffsetMinutes * 60_000
      : Date.now();
  return new Date(ms).toISOString().slice(0, 10);
}

async function triage(raw: string): Promise<TriageResult | null> {
  const client = getAnthropic();
  if (!client) return null;
  try {
    const resp = await client.messages.create(triageRequest(raw, MODELS.triage));
    // A reply cut off at the token limit holds half-written fields, and filing
    // it lost the rest of the capture. Without a result the full text is kept.
    if (resp.stop_reason === 'max_tokens') return null;
    const toolUse = resp.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    return normalizeTriageResult(toolUse?.input);
  } catch (err) {
    console.error('[api/capture] triage error:', err);
    return null;
  }
}

export async function POST(req: Request): Promise<Response> {
  if (!(await requestAllowed(req))) {
    return NextResponse.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
  }

  let raw = '';
  let tzOffsetMinutes: number | undefined;
  let timeZone: string | undefined;
  try {
    const body = (await req.json()) as {
      raw?: unknown;
      timeZone?: unknown;
      tzOffsetMinutes?: unknown;
    };
    raw = boundedText(body?.raw, MAX_RAW);
    // A zone name follows daylight saving; a fixed offset from a saved
    // shortcut does not, so prefer the zone when both are sent.
    const zoneOffset = timeZoneOffsetMinutes(body?.timeZone);
    if (zoneOffset !== undefined && typeof body.timeZone === 'string') {
      timeZone = body.timeZone.trim();
    }
    tzOffsetMinutes = zoneOffset ?? normalizeTimezoneOffset(body?.tzOffsetMinutes);
  } catch {
    /* malformed body */
  }
  if (!raw) return NextResponse.json({ ok: false, reason: 'empty' }, { status: 400 });
  const result = await triage(raw);

  // Persistence target (so the capture propagates to every device via realtime).
  const target = await resolveTarget(req);
  const watch = bearerMatches(req);
  if (watch && !target) {
    return NextResponse.json({ ok: false, reason: 'persistence-unavailable' }, { status: 503 });
  }
  const deviceId = watch ? 'watch' : 'server';
  const captureSource = watch ? 'watch' : 'text';

  // Build the routed record (task or journal). Falls back to a plain task when AI
  // isn't available, matching the in-app capture fallback.
  let routedRecord: Task | JournalEntry;
  let routeType: CaptureKind;
  const aiKind: CaptureKind = result?.kind ?? 'task';

  if (result && aiKind === 'journal') {
    const body = result.notes ? `${result.title}\n${result.notes}` : result.title;
    routedRecord = {
      ...meta(deviceId),
      date: localDate(tzOffsetMinutes),
      body,
      mediaUrls: [],
      tags: result.tags ?? [],
      source: journalEntrySource(captureSource),
    } satisfies JournalEntry;
    routeType = 'journal';
  } else {
    const titleInput =
      result && result.dueText ? `${result.title} ${result.dueText}` : (result?.title ?? raw);
    const base = quickAddToTask(parseQuickAdd(titleInput, captureParserNow(tzOffsetMinutes)), {
      id: newId(),
      deviceId,
      order: 0,
    });
    // Without AI the whole capture becomes the title, and raw allows 4000
    // characters where a task title allows 500, so the app rejected any later
    // title edit. Bound it the way the in-app fallback does and keep the full
    // text in the notes, which allow the 4000.
    const titleCharacters = Array.from(base.title);
    const titleTooLong = titleCharacters.length > MAX_ROUTED_TITLE_LENGTH;
    const notes = result?.notes || (titleTooLong ? raw : undefined);
    routedRecord = applyTzOffset(
      {
        ...base,
        title: titleTooLong
          ? titleCharacters.slice(0, MAX_ROUTED_TITLE_LENGTH).join('').trim()
          : base.title,
        // Marks and tags left in the title are read and removed by the parser.
        // A model priority of 0, or tags of its own, replaced what was read,
        // so "Fix the login #web !!" lost its priority or its tag.
        priority: result?.priority || base.priority,
        tags: [...new Set([...base.tags, ...(result?.tags ?? [])])],
        ...(notes ? { notes } : {}),
      },
      tzOffsetMinutes,
      timeZone,
    );
    routeType = 'task';
  }

  // Without a Supabase target, behave like the old route: triage-and-return only.
  if (!target) {
    return NextResponse.json({ ok: true, result, record: routedRecord, kind: routeType });
  }

  const { supabase, userId } = target;
  const capture: Capture = {
    ...meta(deviceId),
    raw,
    source: captureSource,
    status: 'triaged',
    routedTo: { type: routeType, id: routedRecord.id },
    ...(result?.title ? { aiSummary: result.title } : {}),
    aiKind,
  };
  const routedTitle =
    'title' in routedRecord ? routedRecord.title : routedRecord.body.split('\n', 1)[0]?.trim();
  const notification: AppNotification = {
    ...meta(deviceId),
    // Routed titles run to 500 characters. The in-app capture shortens the
    // same notification to the feed's 200, but this route stored the whole
    // title, a record the app itself would refuse to create.
    title: `Captured: ${excerpt(result?.title ?? routedTitle ?? routedRecord.id, MAX_NOTIFICATION_TITLE_EXCERPT)}`,
    kind: 'capture',
    refType: routeType,
    refId: routedRecord.id,
  };

  try {
    const routedTable = routeType === 'journal' ? SYNC_TABLES.journalEntries : SYNC_TABLES.tasks;
    const routedWrite = await supabase.from(routedTable).upsert(toRow(routedRecord, userId));
    if (routedWrite.error) throw routedWrite.error;

    // The routed record is the durable result. Keep its audit trail and feed
    // notification best-effort so an auxiliary table outage cannot report a
    // failed capture after the task or journal entry was already persisted.
    await Promise.allSettled([
      supabase.from(SYNC_TABLES.captures).upsert(toRow(capture, userId)),
      supabase.from(SYNC_TABLES.notifications).upsert(toRow(notification, userId)),
    ]);
  } catch (err) {
    console.error('[api/capture] persist error:', err);
    return NextResponse.json({ ok: false, reason: 'persist-failed' }, { status: 502 });
  }

  return NextResponse.json({ ok: true, result, record: routedRecord, kind: routeType });
}
