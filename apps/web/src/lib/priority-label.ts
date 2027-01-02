import type { Priority } from '@ops-dashboard/core';

/**
 * What each priority is called, everywhere it is shown.
 *
 * The task list, the board, and the add dialog said "Important" and "Critical"
 * while the task drawer and the shortcut help called the same two "Med" and
 * "Urgent", and the open tasks list showed "P3" for the most pressing work,
 * which most people read as the least.
 */
export const PRIORITY_LABELS: Record<Priority, string> = {
  0: 'None',
  1: 'Low',
  2: 'Important',
  3: 'Critical',
};
