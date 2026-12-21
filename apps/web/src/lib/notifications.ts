'use client';

import { getDb, newId } from '@ops-dashboard/core';
import type { Reminder, Task } from '@ops-dashboard/core';

export type PermissionState = 'default' | 'granted' | 'denied' | 'unsupported';

export function notificationPermission(): PermissionState {
  if (typeof window === 'undefined') return 'unsupported';
  if (!('Notification' in window)) return 'unsupported';
  return Notification.permission as PermissionState;
}

export async function requestNotifications(): Promise<PermissionState> {
  if (notificationPermission() === 'unsupported') return 'unsupported';
  try {
    const result = await Notification.requestPermission();
    return result === 'granted' || result === 'denied' || result === 'default'
      ? result
      : notificationPermission();
  } catch {
    return notificationPermission();
  }
}

export async function ensureServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration('/');
    if (existing) return existing;
    return await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  } catch {
    return null;
  }
}

function reminderFields(taskId: string, triggerAt: string): Pick<Reminder, 'taskId' | 'triggerAt'> {
  if (typeof taskId !== 'string') throw new Error('Reminder task is required.');
  if (typeof triggerAt !== 'string') throw new Error('Reminder time must be a valid date.');
  const normalizedTaskId = taskId.trim();
  const normalizedTriggerAt = triggerAt.trim();
  const timestamp = Date.parse(normalizedTriggerAt);
  if (!normalizedTaskId) throw new Error('Reminder task is required.');
  if (!normalizedTriggerAt || !Number.isFinite(timestamp)) {
    throw new Error('Reminder time must be a valid date.');
  }
  return { taskId: normalizedTaskId, triggerAt: new Date(timestamp).toISOString() };
}

export async function scheduleReminder(taskId: string, triggerAt: string): Promise<Reminder> {
  const fields = reminderFields(taskId, triggerAt);
  const db = getDb();
  const task = await db.tasks.get(fields.taskId);
  if (!task || task.deletedAt || task.status === 'done' || task.status === 'archived') {
    throw new Error('Task is not available for reminders.');
  }
  // The drawer's datetime-local field accepts any time, and a reminder set for
  // a moment that has already passed was due at once, so it fired on the next
  // check (within 30 seconds) instead of when the user meant, usually a slip
  // of the day or the AM/PM.
  if (Date.parse(fields.triggerAt) <= Date.now()) {
    throw new Error('Reminder time must be in the future.');
  }
  const reminder: Reminder = {
    id: newId(),
    ...fields,
    delivered: false,
  };
  await db.reminders.put(reminder);
  return reminder;
}

export async function cancelReminder(reminderId: string): Promise<void> {
  await getDb().reminders.delete(reminderId);
}

let dueReminderRun: Promise<number> | null = null;

async function fireDueReminders(now: Date): Promise<number> {
  if (notificationPermission() !== 'granted') return 0;
  if (!Number.isFinite(now.getTime())) return 0;
  const db = getDb();
  // `delivered` is a boolean and cannot be an IndexedDB key; query by the
  // indexed `triggerAt` and filter undelivered in memory.
  const due = await db.reminders
    .where('triggerAt')
    .belowOrEqual(now.toISOString())
    .filter((r) => !r.delivered)
    .toArray();
  let fired = 0;
  for (const r of due) {
    if (!r.triggerAt.trim() || !Number.isFinite(Date.parse(r.triggerAt))) {
      await db.reminders.delete(r.id);
      continue;
    }
    const task = await db.tasks.get(r.taskId);
    if (!task || task.deletedAt || task.status === 'done' || task.status === 'archived') {
      await db.reminders.delete(r.id);
      continue;
    }
    try {
      const reg =
        'serviceWorker' in navigator
          ? await navigator.serviceWorker.getRegistration('/')
          : undefined;
      const opts: NotificationOptions = {
        // `??` alone kept a blank string. `updateTask` folds empty notes to
        // undefined, but synced rows reach Dexie through `fromRow`, which casts
        // without validating and only drops nulls, so a task whose notes were
        // cleared on another device arrives here as '' and produced a
        // notification with an empty body.
        body: typeof task.notes === 'string' ? task.notes.trim() || 'Reminder' : 'Reminder',
        tag: `ops-${r.id}`,
        data: { taskId: task.id, reminderId: r.id },
      };
      if (reg) await reg.showNotification(task.title, opts);
      else new Notification(task.title, opts);
      fired += 1;
      await db.reminders.update(r.id, { delivered: true });
    } catch {
      /* ignore */
    }
  }
  return fired;
}

export function checkAndFireDueReminders(now: Date = new Date()): Promise<number> {
  if (dueReminderRun) return dueReminderRun;
  const run = fireDueReminders(now).finally(() => {
    if (dueReminderRun === run) dueReminderRun = null;
  });
  dueReminderRun = run;
  return run;
}

export function attachTaskReminder(task: Task, triggerAt: string): Reminder {
  if (task.deletedAt || task.status === 'done' || task.status === 'archived') {
    throw new Error('Task is not available for reminders.');
  }
  return { id: newId(), ...reminderFields(task.id, triggerAt), delivered: false };
}
