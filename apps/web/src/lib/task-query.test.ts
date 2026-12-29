import { describe, expect, it } from 'vitest';
import type { Task } from '@ops-dashboard/core';
import {
  compareProjectTasks,
  compareCompletedTasks,
  compareTasks,
  compareTasksBy,
  matchesTaskSearch,
  matchesTaskTag,
  safeTaskPriority,
  safeTaskTags,
  selectedTagChip,
  taskTagCounts,
} from './task-query';

function task(id: string, patch: Partial<Task> = {}): Task {
  return {
    id,
    title: id,
    status: 'todo',
    priority: 0,
    tags: [],
    reminders: [],
    checklist: [],
    order: 0,
    createdAt: '2026-07-15T12:00:00.000Z',
    updatedAt: '2026-07-15T12:00:00.000Z',
    version: 1,
    deviceId: 'test',
    ...patch,
  };
}

describe('compareTasks', () => {
  it('normalizes malformed priorities for focus ordering', () => {
    expect(safeTaskPriority(Number.NaN)).toBe(0);
    expect(safeTaskPriority(3)).toBe(3);
    expect(safeTaskPriority(1.5)).toBe(0);
    expect(safeTaskPriority(9)).toBe(0);
  });

  it('uses ids to stabilize otherwise identical task ordering', () => {
    const tasks = [task('b'), task('a')];
    expect(tasks.sort(compareTasks).map((item) => item.id)).toEqual(['a', 'b']);
  });
  it('sorts dated tasks first by date and then by priority', () => {
    const tasks = [
      task('undated', { priority: 3 }),
      task('tomorrow', { scheduledFor: '2026-07-16', priority: 3 }),
      task('today-normal', { scheduledFor: '2026-07-15', priority: 0 }),
      task('today-urgent', { scheduledFor: '2026-07-15', priority: 3 }),
    ];

    expect(tasks.sort(compareTasks).map((item) => item.id)).toEqual([
      'today-urgent',
      'today-normal',
      'tomorrow',
      'undated',
    ]);
  });

  it('sorts timestamps by their browser-local calendar day', () => {
    const timestamp = '2026-08-01T00:30:00+14:00';
    const tasks = [
      task('calendar-day', { scheduledFor: '2026-08-01' }),
      task('local-day', { dueAt: timestamp }),
    ];

    expect(tasks.sort(compareTasks).map((item) => item.id)).toEqual(['local-day', 'calendar-day']);
  });

  it('treats impossible scheduled days as undated', () => {
    const tasks = [
      task('invalid', { scheduledFor: '2026-02-30', priority: 3 }),
      task('valid', { scheduledFor: '2026-03-01' }),
    ];

    expect(tasks.sort(compareTasks).map((item) => item.id)).toEqual(['valid', 'invalid']);
  });

  it('sorts by the earliest commitment when task dates disagree', () => {
    const overdueDue = task('due-first', {
      scheduledFor: '2026-08-30',
      dueAt: '2026-08-20T17:00:00.000Z',
    });
    const earlierSchedule = task('scheduled', { scheduledFor: '2026-08-25' });

    expect([earlierSchedule, overdueDue].sort(compareTasks).map((item) => item.id)).toEqual([
      'due-first',
      'scheduled',
    ]);
  });

  it('uses order and title as stable tie breakers', () => {
    const tasks = [
      task('z', { title: 'Zulu', order: 2 }),
      task('b', { title: 'Beta', order: 1 }),
      task('a', { title: 'Alpha', order: 1 }),
    ];

    expect(tasks.sort(compareTasks).map((item) => item.title)).toEqual(['Alpha', 'Beta', 'Zulu']);
  });

  it('uses ids to break otherwise identical ties', () => {
    const tasks = [task('z', { title: 'Same', order: 1 }), task('a', { title: 'Same', order: 1 })];

    expect(tasks.sort(compareTasks).map((item) => item.id)).toEqual(['a', 'z']);
  });

  it('sorts predictably when imported numeric fields are malformed', () => {
    const tasks = [
      task('invalid-order', { order: Number.NaN }),
      task('valid-order', { order: 2 }),
      task('invalid-priority', {
        priority: Number.POSITIVE_INFINITY as Task['priority'],
        order: 1,
      }),
      task('urgent', { priority: 3, order: 3 }),
    ];

    expect(tasks.sort(compareTasks).map((item) => item.id)).toEqual([
      'urgent',
      'invalid-priority',
      'valid-order',
      'invalid-order',
    ]);
  });

  it('keeps default sorting available when synced titles are malformed', () => {
    const malformed = task('malformed', { title: null as never });
    const valid = task('valid', { title: 'Review' });

    expect([valid, malformed].sort(compareTasks).map((item) => item.id)).toEqual([
      'malformed',
      'valid',
    ]);
  });
});

describe('compareCompletedTasks', () => {
  it('puts the latest completion first and unreadable times last', () => {
    const tasks = [
      task('unknown', { completedAt: 'not-a-timestamp', scheduledFor: '2026-07-01' }),
      task('older', { completedAt: '2026-07-15T09:00:00.000Z', scheduledFor: '2026-07-10' }),
      task('missing', { scheduledFor: '2026-07-02' }),
      task('newer', { completedAt: '2026-07-16T09:00:00.000Z', scheduledFor: '2026-07-16' }),
    ];

    expect(tasks.sort(compareCompletedTasks).map((item) => item.id)).toEqual([
      'newer',
      'older',
      'unknown',
      'missing',
    ]);
  });
});

describe('compareProjectTasks', () => {
  it('keeps completed tasks last and malformed orders stable', () => {
    const tasks = [
      task('done', { status: 'done', order: 0 }),
      task('invalid-order', { order: Number.NaN }),
      task('first', { order: 1 }),
    ];

    expect(tasks.sort(compareProjectTasks).map((item) => item.id)).toEqual([
      'first',
      'invalid-order',
      'done',
    ]);
  });
});

describe('compareTasksBy', () => {
  const dated = task('dated', { scheduledFor: '2026-07-16', priority: 0 });
  const urgent = task('urgent', { priority: 3 });

  it('preserves the current order as the default', () => {
    expect([urgent, dated].sort((a, b) => compareTasksBy('default', a, b))).toEqual([
      dated,
      urgent,
    ]);
  });

  it('keeps dated work first for due-date sorting', () => {
    expect([urgent, dated].sort((a, b) => compareTasksBy('due', a, b))).toEqual([dated, urgent]);
  });

  it('orders by the due day, not the scheduled day, for due-date sorting', () => {
    const dueSoon = task('due-soon', { scheduledFor: '2026-07-20', dueAt: '2026-07-17T09:00:00' });
    const dueLater = task('due-later', {
      scheduledFor: '2026-07-15',
      dueAt: '2026-07-19T09:00:00',
    });

    expect([dueLater, dueSoon].sort((a, b) => compareTasksBy('due', a, b))).toEqual([
      dueSoon,
      dueLater,
    ]);
    // The default sort still leads with the earliest scheduled day.
    expect([dueSoon, dueLater].sort((a, b) => compareTasksBy('default', a, b))).toEqual([
      dueLater,
      dueSoon,
    ]);
  });

  it('sorts tasks without a due day after those that have one', () => {
    const due = task('due', { dueAt: '2026-07-30T09:00:00' });
    const scheduledEarlier = task('scheduled', { scheduledFor: '2026-07-15' });

    expect([scheduledEarlier, due].sort((a, b) => compareTasksBy('due', a, b))).toEqual([
      due,
      scheduledEarlier,
    ]);
  });

  it('puts urgent work first for priority sorting', () => {
    expect([dated, urgent].sort((a, b) => compareTasksBy('priority', a, b))).toEqual([
      urgent,
      dated,
    ]);
  });

  it('puts the most recently updated work first for recent sorting', () => {
    const older = task('older', {
      priority: 3,
      scheduledFor: '2026-07-15',
      updatedAt: '2026-07-15T09:00:00.000Z',
    });
    const newer = task('newer', {
      updatedAt: '2026-07-16T09:00:00.000Z',
    });

    expect([older, newer].sort((a, b) => compareTasksBy('recent', a, b))).toEqual([newer, older]);
  });

  it('puts malformed update timestamps after valid recent work', () => {
    const valid = task('valid', { updatedAt: '2026-07-15T09:00:00.000Z' });
    const malformed = task('malformed', { updatedAt: 'not-a-timestamp', priority: 3 });

    expect([malformed, valid].sort((a, b) => compareTasksBy('recent', a, b))).toEqual([
      valid,
      malformed,
    ]);
  });
});

describe('matchesTaskSearch', () => {
  it('drops malformed tag collections and entries', () => {
    expect(safeTaskTags(null)).toEqual([]);
    expect(safeTaskTags(['work', 42, 'home', null, 'work'])).toEqual(['work', 'home']);
  });

  it('trims blank tags and collapses Unicode-equivalent spellings', () => {
    expect(safeTaskTags([' Work ', 'work', ' ', 'Café', 'Cafe\u0301'])).toEqual(['Work', 'Café']);
  });

  it('bounds oversized synced tag collections and entries', () => {
    const tags = ['keep', 'x'.repeat(2_049), ...Array.from({ length: 100 }, (_, i) => `tag-${i}`)];

    expect(safeTaskTags(tags)).toEqual([
      'keep',
      ...Array.from({ length: 98 }, (_, i) => `tag-${i}`),
    ]);
  });

  const launchTask = task('launch', { title: 'Prepare Launch Review' });

  it('matches task titles without case sensitivity', () => {
    expect(matchesTaskSearch(launchTask, 'launch')).toBe(true);
    expect(matchesTaskSearch(launchTask, 'REVIEW')).toBe(true);
  });

  it('matches the related project name', () => {
    expect(matchesTaskSearch(launchTask, 'blue text', 'Blue Text')).toBe(true);
  });

  it('matches task notes and tags', () => {
    const detailed = task('follow-up', {
      title: 'Contact customer',
      notes: 'Confirm the renewal timeline',
      tags: ['Retention'],
    });

    expect(matchesTaskSearch(detailed, 'renewal')).toBe(true);
    expect(matchesTaskSearch(detailed, 'retention')).toBe(true);
  });

  it('keeps every task for an empty query and rejects unrelated text', () => {
    expect(matchesTaskSearch(launchTask, '   ')).toBe(true);
    expect(matchesTaskSearch(launchTask, 'billing')).toBe(false);
  });

  it('matches canonically equivalent Unicode text', () => {
    const unicodeTask = task('unicode', {
      title: 'Prepare Caf\u00e9 Review',
      notes: 'Coordinate with ＬＳ Global',
    });

    expect(matchesTaskSearch(unicodeTask, 'Cafe\u0301')).toBe(true);
    expect(matchesTaskSearch(unicodeTask, 'LS global')).toBe(true);
  });

  it('ignores a malformed synced tag collection', () => {
    const malformed = task('malformed', { tags: [42 as never, null as never] });

    expect(matchesTaskSearch(malformed, 'urgent')).toBe(false);
  });
});

describe('matchesTaskTag', () => {
  const taggedTask = task('tagged', { tags: ['Dialer', 'FollowUp'] });

  it('matches a selected tag without case sensitivity', () => {
    expect(matchesTaskTag(taggedTask, '  dialer  ')).toBe(true);
    expect(matchesTaskTag(taggedTask, 'FOLLOWUP')).toBe(true);
    expect(matchesTaskTag(taggedTask, 'finance')).toBe(false);
  });

  it('keeps every task when no tag is selected', () => {
    expect(matchesTaskTag(taggedTask, null)).toBe(true);
    expect(matchesTaskTag(taggedTask, '   ')).toBe(true);
  });

  it('matches canonically equivalent Unicode tags', () => {
    const taggedTask = task('unicode-tag', { tags: ['Caf\u00e9'] });

    expect(matchesTaskTag(taggedTask, 'Cafe\u0301')).toBe(true);
  });

  it('treats a malformed synced tag collection as untagged', () => {
    expect(matchesTaskTag(task('malformed', { tags: undefined as never }), 'urgent')).toBe(false);
  });
});

describe('taskTagCounts', () => {
  it('groups spellings that matchesTaskTag treats as the same tag', () => {
    const tasks = [
      task('a', { tags: ['Work', 'Café'] }),
      task('b', { tags: ['work', 'Café'] }),
      task('c', { tags: ['WORK', 'work'] }),
    ];
    const counts = taskTagCounts(tasks);

    expect(counts).toEqual([
      ['Work', 3],
      ['Café', 2],
    ]);
    for (const [tag, count] of counts) {
      expect(tasks.filter((item) => matchesTaskTag(item, tag))).toHaveLength(count);
    }
  });

  it('orders equal counts by label and skips blank or malformed tags', () => {
    const tasks = [
      task('a', { tags: ['zeta', ' ', 'alpha'] }),
      task('b', { tags: 'zeta' as never }),
      task('c', { tags: [42, null] as never }),
    ];
    expect(taskTagCounts(tasks)).toEqual([
      ['alpha', 1],
      ['zeta', 1],
    ]);
  });
});

describe('selectedTagChip', () => {
  it('drops a selection once no task carries the tag', () => {
    const before = taskTagCounts([task('a', { tags: ['errand'] }), task('b', { tags: ['work'] })]);
    expect(selectedTagChip(before, 'errand')).toBe('errand');

    const after = taskTagCounts([task('b', { tags: ['work'] })]);
    expect(selectedTagChip(after, 'errand')).toBeNull();
  });

  it('follows the chip when its label changes spelling', () => {
    const counts = taskTagCounts([task('b', { tags: ['work'] })]);
    expect(selectedTagChip(counts, 'Work')).toBe('work');
    expect(selectedTagChip(counts, null)).toBeNull();
    expect(selectedTagChip(counts, '  ')).toBeNull();
  });
});
