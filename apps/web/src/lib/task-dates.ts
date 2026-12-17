import { localDay } from '@ops-dashboard/core';
import type { Task } from '@ops-dashboard/core';
import { compareText } from './compare-text';

type TaskDates = Pick<Task, 'scheduledFor' | 'dueAt'>;

function safePriority(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 3
    ? value
    : 0;
}

/** Earliest valid local calendar day on which a task needs attention. */
export function taskCommitmentDay(task: TaskDates): string | undefined {
  const scheduled = localDay(task.scheduledFor);
  const due = localDay(task.dueAt);
  if (!scheduled) return due;
  if (!due) return scheduled;
  return scheduled < due ? scheduled : due;
}

/**
 * Earliest local calendar day any of a task's three date fields points at.
 *
 * Unlike `taskCommitmentDay`, this also considers `startAt`, so a task whose
 * only dated field is a time block still lands on a day. The work dashboard
 * sections and labels its agenda rows by this day, and the task list orders by
 * it, so the two had grown byte-identical private copies; they have to agree
 * or a task sorts into one day and reads as another.
 *
 * Every field goes through `localDay`: `dueAt` and `startAt` are stored as UTC
 * instants, and slicing their first ten characters would give the UTC day
 * rather than the user's.
 */
export function taskEarliestDay(
  task: Pick<Task, 'scheduledFor' | 'dueAt' | 'startAt'>,
): string | undefined {
  return [task.scheduledFor, task.dueAt, task.startAt]
    .map((value) => localDay(value))
    .filter((value): value is string => Boolean(value))
    .sort()[0];
}

/**
 * Local calendar day a task card labels and colours by: its due day when it has
 * one, otherwise its scheduled day.
 *
 * The board, list, and palette rows each derived this as
 * `task.dueAt?.slice(0, 10) ?? task.scheduledFor`. `dueAt` is stored as a UTC
 * instant (`new Date(...).toISOString()`), so the first ten characters are its
 * UTC calendar day, not the user's. West of UTC an evening due time belongs to
 * the next UTC day, so a task due tonight was labelled "Tomorrow" and escaped
 * the overdue check for a day; east of UTC an early morning due time went the
 * other way.
 *
 * This deliberately keeps the existing due-before-scheduled precedence rather
 * than reusing `taskCommitmentDay`, which answers a different question (the
 * earliest day the task needs attention).
 */
export function taskDueOrScheduledDay(task: TaskDates): string | undefined {
  return localDay(task.dueAt) ?? localDay(task.scheduledFor);
}

export function taskNeedsAttentionBy(task: TaskDates, day: string): boolean {
  if (localDay(day) !== day) return false;
  const scheduled = localDay(task.scheduledFor);
  const due = localDay(task.dueAt);
  return scheduled === day || Boolean(due && due <= day);
}

/**
 * Whether a task is scheduled on one local calendar day.
 *
 * `scheduledFor` is meant to be a date-only local day, and `updateTask`
 * enforces that, but imported and synced rows can still carry a full
 * timestamp: `fromRow` casts without validating, which is the same reason
 * `tasksToMarkdown` groups through `localDay`. Comparing the stored string to
 * the day directly made such a task invisible, not misplaced, because no cell
 * ever matched it.
 */
export function taskScheduledOn(task: Pick<Task, 'scheduledFor'>, day: string): boolean {
  return localDay(day) === day && localDay(task.scheduledFor) === day;
}

/**
 * Tasks grouped by the local calendar day they are scheduled on, keeping the
 * input order within each day. A task matches a day here exactly when
 * `taskScheduledOn` would match it.
 *
 * Grid views used to call `taskScheduledOn` for every task in every cell. Each
 * call parses both dates, and the task list is every scheduled task ever, not
 * just the visible range, so a 42-cell month did 42 full passes per render.
 * Grouping once makes a cell a map lookup.
 */
export function tasksByScheduledDay<T extends Pick<Task, 'scheduledFor'>>(
  tasks: readonly T[],
): Map<string, T[]> {
  const byDay = new Map<string, T[]>();
  for (const task of tasks) {
    const day = localDay(task.scheduledFor);
    if (!day) continue;
    const list = byDay.get(day);
    if (list) list.push(task);
    else byDay.set(day, [task]);
  }
  return byDay;
}

/**
 * Whether a task belongs on a scheduling grid such as the month view.
 *
 * Archived tasks are put away: the week board, calendar week, kanban, and task
 * list all leave them out. The month grid filtered on `deletedAt` alone, so an
 * archived task kept its dot and title on its day and was counted in the
 * day's "N tasks" label.
 */
export function taskOnScheduleGrid(task: Pick<Task, 'deletedAt' | 'status' | 'scheduledFor'>) {
  return !task.deletedAt && task.status !== 'archived' && Boolean(task.scheduledFor);
}

export function taskIsOverdue(task: TaskDates, day: string): boolean {
  if (localDay(day) !== day) return false;
  const scheduled = localDay(task.scheduledFor);
  const due = localDay(task.dueAt);
  return Boolean((scheduled && scheduled < day) || (due && due < day));
}

export function summarizeTodayTasks(tasks: Task[], day: string) {
  const live = tasks.filter((task) => !task.deletedAt && task.status !== 'archived');
  const today = live.filter((task) => {
    if (task.status !== 'done') {
      return taskNeedsAttentionBy(task, day) || localDay(task.startAt) === day;
    }
    return localDay(task.completedAt) === day || taskCommitmentDay(task) === day;
  });
  return {
    total: today.length,
    done: today.filter((task) => task.status === 'done').length,
    overdue: live.filter((task) => task.status !== 'done' && taskIsOverdue(task, day)).length,
  };
}

export function compareTasksByCommitment(left: Task, right: Task): number {
  const leftDay = taskCommitmentDay(left) ?? '9999-12-31';
  const rightDay = taskCommitmentDay(right) ?? '9999-12-31';
  const dayOrder = leftDay.localeCompare(rightDay);
  if (dayOrder !== 0) return dayOrder;
  const leftPriority =
    Number.isInteger(left.priority) && left.priority >= 0 && left.priority <= 3 ? left.priority : 0;
  const rightPriority =
    Number.isInteger(right.priority) && right.priority >= 0 && right.priority <= 3
      ? right.priority
      : 0;
  if (leftPriority !== rightPriority) return rightPriority - leftPriority;
  return compareText(left.id, right.id);
}

export function summarizeOpenTasks(tasks: Task[], day: string) {
  const open = tasks.filter(
    (task) => !task.deletedAt && task.status !== 'done' && task.status !== 'archived',
  );
  return {
    overdue: open.filter((task) => taskIsOverdue(task, day)).length,
    today: open.filter((task) => taskCommitmentDay(task) === day).length,
    high: open.filter((task) => safePriority(task.priority) >= 2).length,
  };
}

export const DAILY_MISSION_SLOTS = 3;

/**
 * Starred open tasks for the Today "daily mission", most pressing first.
 * Starring is not capped, so when more than three are starred the choice of
 * which to show (and their 1-3 numbering) must not depend on database order.
 */
export function dailyMissionTasks(tasks: Task[]): Task[] {
  return tasks
    .filter(
      (task) =>
        !task.deletedAt &&
        task.starred === true &&
        task.status !== 'done' &&
        task.status !== 'archived',
    )
    .sort(compareTasksByCommitment)
    .slice(0, DAILY_MISSION_SLOTS);
}

/**
 * Moves a task's time block onto `day`, keeping its local clock time and
 * length. Calendar views and the Today rail place a timed task by `startAt`,
 * while the week board places it by `scheduledFor`, so rescheduling only the
 * day left a timed task on its old day in one set of views and the new day in
 * the other. Returns an empty patch when there is no readable block or `day`
 * is not a calendar day, so the caller's validation still decides.
 *
 * Quick add sets `dueAt` to the same instant as a typed time ("Call Bob at
 * 3pm"). A due time equal to the start moves with it; left behind, the card
 * was labelled by its old day and turned overdue there. A separate deadline
 * stays where it is.
 */
export function timeBlockOnDay(
  task: Pick<Task, 'startAt' | 'endAt' | 'dueAt'>,
  day: string | undefined,
): Partial<Pick<Task, 'startAt' | 'endAt' | 'dueAt'>> {
  if (!day || localDay(day) !== day || typeof task.startAt !== 'string') return {};
  const start = new Date(task.startAt);
  if (!Number.isFinite(start.getTime())) return {};
  const [year, month, date] = day.split('-').map(Number);
  const moved = new Date(start);
  moved.setFullYear(year!, month! - 1, date!);
  const patch: Partial<Pick<Task, 'startAt' | 'endAt' | 'dueAt'>> = {
    startAt: moved.toISOString(),
  };
  if (typeof task.dueAt === 'string' && Date.parse(task.dueAt) === start.getTime()) {
    patch.dueAt = patch.startAt;
  }
  const end = typeof task.endAt === 'string' ? Date.parse(task.endAt) : NaN;
  if (Number.isFinite(end) && end > start.getTime()) {
    patch.endAt = new Date(moved.getTime() + (end - start.getTime())).toISOString();
  }
  return patch;
}
