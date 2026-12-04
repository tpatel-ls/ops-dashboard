import { localDay } from '@ops-dashboard/core';
import type { Task } from '@ops-dashboard/core';
import { timeBlockOnDay } from './task-dates';

export function taskCompletedOn(task: Task, day: string): boolean {
  return localDay(day) === day && !task.deletedAt && localDay(task.completedAt) === day;
}

export function taskNeedsRollForward(task: Task, day: string): boolean {
  if (localDay(day) !== day) return false;
  if (task.deletedAt || task.status === 'done' || task.status === 'archived') return false;
  const scheduledDay = localDay(task.scheduledFor);
  const dueDay = localDay(task.dueAt);
  return Boolean((scheduledDay && scheduledDay <= day) || (dueDay && dueDay <= day));
}

export function rollForwardPatch(task: Task, currentDay: string, targetDay: string): Partial<Task> {
  if (localDay(currentDay) !== currentDay || localDay(targetDay) !== targetDay) {
    throw new Error('Review dates must be valid calendar days.');
  }
  // A task can slip on its deadline alone while it is planned for a later
  // day. Rolling it forward moved that plan back to tomorrow, so a task
  // scheduled for Friday but due today jumped from Friday to tomorrow.
  const scheduledDay = localDay(task.scheduledFor);
  const patch: Partial<Task> =
    scheduledDay && scheduledDay > currentDay
      ? {}
      : { scheduledFor: targetDay, ...timeBlockOnDay(task, targetDay) };
  const dueDay = localDay(task.dueAt);
  if (!task.dueAt || !dueDay || dueDay > currentDay) return patch;
  if (/^\d{4}-\d{2}-\d{2}$/.test(task.dueAt)) {
    patch.dueAt = targetDay;
    return patch;
  }

  const due = new Date(task.dueAt);
  const [year, month, day] = targetDay.split('-').map(Number);
  due.setFullYear(year!, month! - 1, day!);
  patch.dueAt = due.toISOString();
  return patch;
}

export interface RollForwardFailure {
  task: Task;
  error: unknown;
}

/**
 * Rolls each task forward and returns the ones that could not be moved.
 *
 * One refusal must not stop the rest. A recurring task whose recurrence ends
 * today cannot move to tomorrow, and when the loop stopped there, every task
 * after it stayed behind and every retry failed on the same task again.
 */
export async function rollForwardTasks(
  tasks: Task[],
  currentDay: string,
  targetDay: string,
  update: (id: string, patch: Partial<Task>) => Promise<unknown>,
): Promise<RollForwardFailure[]> {
  const failures: RollForwardFailure[] = [];
  for (const task of tasks) {
    try {
      await update(task.id, rollForwardPatch(task, currentDay, targetDay));
    } catch (error) {
      failures.push({ task, error });
    }
  }
  return failures;
}
