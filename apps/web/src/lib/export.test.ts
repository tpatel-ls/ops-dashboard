import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project, Task, Whiteboard } from '@ops-dashboard/core';
import { releaseDownloadUrl, tasksToMarkdown, validateOpsExport } from './export';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function task(title: string, scheduledFor?: string): Task {
  return {
    id: title,
    title,
    status: 'todo',
    priority: 0,
    tags: [],
    order: 0,
    reminders: [],
    checklist: [],
    createdAt: '2026-07-28T00:00:00.000Z',
    updatedAt: '2026-07-28T00:00:00.000Z',
    version: 1,
    deviceId: 'test',
    ...(scheduledFor ? { scheduledFor } : {}),
  };
}

function project(name: string): Project {
  return {
    id: name,
    name,
    color: '#123456',
    kind: 'project',
    status: 'active',
    milestones: [],
    checklists: [],
    createdAt: '2026-07-28T00:00:00.000Z',
    updatedAt: '2026-07-28T00:00:00.000Z',
    version: 1,
    deviceId: 'test',
  };
}

function whiteboard(name: string): Whiteboard {
  return {
    id: name,
    name,
    document: null,
    linkedTaskIds: [],
    createdAt: '2026-07-28T00:00:00.000Z',
    updatedAt: '2026-07-28T00:00:00.000Z',
    version: 1,
    deviceId: 'test',
  };
}

describe('tasksToMarkdown', () => {
  it('groups malformed scheduled dates as unscheduled', () => {
    const markdown = tasksToMarkdown([task('Recover imported task', 'not-a-date')], 'Tasks');

    expect(markdown).toContain('## Unscheduled');
    expect(markdown).toContain('- [ ] Recover imported task');
  });

  it('groups a timestamp scheduled value by its local calendar day', () => {
    const markdown = tasksToMarkdown(
      [task('Imported with a time', '2026-07-28T15:30:00.000Z')],
      'Tasks',
    );

    expect(markdown).toContain('## Tuesday, July 28, 2026');
    expect(markdown).toContain('- [ ] Imported with a time');
    expect(markdown).not.toContain('## Unscheduled');
  });

  it('formats valid scheduled dates', () => {
    const markdown = tasksToMarkdown([task('Tuesday task', '2026-07-28')], 'Tasks');

    expect(markdown).toContain('## Tuesday, July 28, 2026');
  });

  it('tells the same date in different years apart', () => {
    const markdown = tasksToMarkdown(
      [task('Last year', '2025-07-28'), task('This year', '2026-07-28')],
      'Tasks',
    );

    expect(markdown).toContain('## Monday, July 28, 2025');
    expect(markdown).toContain('## Tuesday, July 28, 2026');
    expect(markdown.indexOf('2025')).toBeLessThan(markdown.indexOf('2026'));
  });

  it('exports tasks with malformed synced tag collections', () => {
    const malformed = task('Imported task');
    malformed.tags = null as never;

    expect(() => tasksToMarkdown([malformed], 'Tasks')).not.toThrow();
    expect(tasksToMarkdown([malformed], 'Tasks')).toContain('- [ ] Imported task');
  });

  it('keeps multiline titles and tags on one task line', () => {
    const multiline = task('First line\n## Injected heading');
    multiline.tags = ['work\nnotes'];

    const markdown = tasksToMarkdown([multiline], 'Tasks');

    expect(markdown).toContain('- [ ] First line \\#\\# Injected heading #work-notes');
    expect(markdown).not.toContain('\n## Injected heading');
  });

  it('escapes markdown formatting in exported user text', () => {
    const formatted = task('Review **bold** [link](https://example.com)');
    formatted.tags = ['ops*team'];

    const markdown = tasksToMarkdown([formatted], 'Tasks #1');

    expect(markdown).toContain('# Tasks \\#1');
    expect(markdown).toContain(
      '- [ ] Review \\*\\*bold\\*\\* \\[link\\]\\(https://example\\.com\\) #ops\\*team',
    );
  });

  it('escapes raw HTML and strikethrough in exported user text', () => {
    const markdown = tasksToMarkdown([task('Fix the <details> tag ~~soon~~ &amp;')], 'Tasks');

    expect(markdown).toContain('- [ ] Fix the \\<details\\> tag \\~\\~soon\\~\\~ \\&amp;');
  });

  it('prints a deadline that differs from the day the task is listed under', () => {
    const deadlineOnly = task('File taxes');
    deadlineOnly.dueAt = '2026-04-15';
    const sameDay = task('Call Sam', '2026-07-28');
    sameDay.dueAt = '2026-07-28';

    const markdown = tasksToMarkdown([deadlineOnly, sameDay], 'Tasks');

    expect(markdown).toContain('- [ ] File taxes (due Wednesday, April 15, 2026)');
    expect(markdown).toMatch(/- \[ \] Call Sam$/m);
  });

  it('omits deleted and archived tasks from readable exports', () => {
    const deleted = task('Deleted task');
    deleted.deletedAt = '2026-08-01T12:00:00.000Z';
    const archived = task('Archived task');
    archived.status = 'archived';

    const markdown = tasksToMarkdown([task('Active task'), deleted, archived], 'Tasks');

    expect(markdown).toContain('Active task');
    expect(markdown).not.toContain('Deleted task');
    expect(markdown).not.toContain('Archived task');
  });

  it('orders each day by priority and task order', () => {
    const normal = task('Normal', '2026-07-28');
    normal.order = 2;
    const first = task('First', '2026-07-28');
    first.order = 1;
    const urgent = task('Urgent', '2026-07-28');
    urgent.priority = 3;

    const markdown = tasksToMarkdown([normal, urgent, first], 'Tasks');

    expect(markdown.indexOf('Urgent')).toBeLessThan(markdown.indexOf('First'));
    expect(markdown.indexOf('First')).toBeLessThan(markdown.indexOf('Normal'));
  });
});

describe('validateOpsExport', () => {
  it('rejects missing or malformed export timestamps', () => {
    const base = { version: 1, tasks: [], projects: [], whiteboards: [] };

    expect(() => validateOpsExport(base)).toThrow('Invalid export timestamp');
    expect(() => validateOpsExport({ ...base, exportedAt: 'not-a-timestamp' })).toThrow(
      'Invalid export timestamp',
    );
  });

  it('rejects missing record collections before opening the database', () => {
    expect(() =>
      validateOpsExport({
        version: 1,
        exportedAt: '2026-07-30T12:00:00.000Z',
        tasks: [],
      }),
    ).toThrow('Invalid export projects');
  });

  it('rejects records without stable IDs', () => {
    expect(() =>
      validateOpsExport({
        version: 1,
        exportedAt: '2026-07-30T12:00:00.000Z',
        tasks: [{ title: 'Missing ID' }],
        projects: [],
        whiteboards: [],
      }),
    ).toThrow('Invalid export tasks');
  });

  it('rejects blank or padded record IDs', () => {
    const base = {
      version: 1 as const,
      exportedAt: '2026-07-30T12:00:00.000Z',
      projects: [],
      whiteboards: [],
    };

    expect(() => validateOpsExport({ ...base, tasks: [{ id: '   ' }] })).toThrow(
      'Invalid export tasks',
    );
    expect(() => validateOpsExport({ ...base, tasks: [{ id: ' task-1 ' }] })).toThrow(
      'Invalid export tasks',
    );
  });

  it('names the rejected record so a failed import can be acted on', () => {
    const base = {
      version: 1 as const,
      exportedAt: '2026-07-30T12:00:00.000Z',
      projects: [],
      whiteboards: [],
    };
    const good = {
      id: 'task-1',
      title: 'Keep',
      status: 'todo',
      priority: 0,
      tags: [],
      reminders: [],
      checklist: [],
      order: 0,
      createdAt: '2026-07-30T12:00:00.000Z',
      updatedAt: '2026-07-30T12:00:00.000Z',
      version: 1,
      deviceId: 'device-1',
    };

    expect(() =>
      validateOpsExport({ ...base, tasks: [good, { ...good, id: 'task-2', title: '' }] }),
    ).toThrow('Invalid export tasks: id task-2');
    expect(() => validateOpsExport({ ...base, tasks: [{ title: 'No id' }] })).toThrow(
      'Invalid export tasks: entry 1',
    );
  });

  it('rejects duplicate IDs before bulk import can overwrite records', () => {
    const duplicate = task('Duplicate task');
    expect(() =>
      validateOpsExport({
        version: 1,
        exportedAt: '2026-07-30T12:00:00.000Z',
        tasks: [duplicate, { ...duplicate }],
        projects: [],
        whiteboards: [],
      }),
    ).toThrow('Invalid export tasks');
  });

  it('rejects malformed task fields and nested collections', () => {
    const invalid = { ...task('Invalid task'), tags: [42] };

    expect(() =>
      validateOpsExport({
        version: 1,
        exportedAt: '2026-07-30T12:00:00.000Z',
        tasks: [invalid],
        projects: [],
        whiteboards: [],
      }),
    ).toThrow('Invalid export tasks');
  });

  it('rejects blank task checklist items', () => {
    const invalid = {
      ...task('Invalid checklist'),
      checklist: [{ id: 'item-1', text: '   ', done: false }],
    };

    expect(() =>
      validateOpsExport({
        version: 1,
        exportedAt: '2026-07-30T12:00:00.000Z',
        tasks: [invalid],
        projects: [],
        whiteboards: [],
      }),
    ).toThrow('Invalid export tasks');
  });

  it('rejects malformed optional task scheduling and recurrence fields', () => {
    const base = {
      version: 1 as const,
      exportedAt: '2026-07-30T12:00:00.000Z',
      projects: [],
      whiteboards: [],
    };

    expect(() =>
      validateOpsExport({ ...base, tasks: [{ ...task('Bad day'), scheduledFor: '2026-02-30' }] }),
    ).toThrow('Invalid export tasks');
    expect(() =>
      validateOpsExport({
        ...base,
        tasks: [{ ...task('Bad recurrence'), recurrence: { freq: 'weekly', interval: 0 } }],
      }),
    ).toThrow('Invalid export tasks');
  });

  it('keeps the series day a month-end recurrence records', () => {
    const base = {
      version: 1 as const,
      exportedAt: '2026-07-30T12:00:00.000Z',
      projects: [],
      whiteboards: [],
    };
    const recurrence = { freq: 'monthly' as const, interval: 1, monthDay: 31 };

    expect(
      validateOpsExport({ ...base, tasks: [{ ...task('Rent'), recurrence }] }).tasks[0]?.recurrence,
    ).toEqual(recurrence);
    expect(() =>
      validateOpsExport({
        ...base,
        tasks: [{ ...task('Rent'), recurrence: { ...recurrence, monthDay: 32 } }],
      }),
    ).toThrow('Invalid export tasks');
  });

  it('rejects inverted task time blocks', () => {
    const invalid = {
      ...task('Backwards meeting'),
      startAt: '2026-08-20T14:00:00.000Z',
      endAt: '2026-08-20T13:00:00.000Z',
    };

    expect(() =>
      validateOpsExport({
        version: 1,
        exportedAt: '2026-07-30T12:00:00.000Z',
        tasks: [invalid],
        projects: [],
        whiteboards: [],
      }),
    ).toThrow('Invalid export tasks');
  });

  it('rejects fractional reminder offsets', () => {
    const invalid = {
      ...task('Bad reminder'),
      reminders: [
        {
          id: 'reminder-1',
          taskId: 'Bad reminder',
          triggerAt: '2026-07-30T12:00:00.000Z',
          delivered: false,
          offsetMinutes: 1.5,
        },
      ],
    };

    expect(() =>
      validateOpsExport({
        version: 1,
        exportedAt: '2026-07-30T12:00:00.000Z',
        tasks: [invalid],
        projects: [],
        whiteboards: [],
      }),
    ).toThrow('Invalid export tasks');
  });

  it('rejects reminders attached to a different task', () => {
    const invalid = {
      ...task('Expected task'),
      reminders: [
        {
          id: 'reminder-1',
          taskId: 'Other task',
          triggerAt: '2026-07-30T12:00:00.000Z',
          delivered: false,
        },
      ],
    };

    expect(() =>
      validateOpsExport({
        version: 1,
        exportedAt: '2026-07-30T12:00:00.000Z',
        tasks: [invalid],
        projects: [],
        whiteboards: [],
      }),
    ).toThrow('Invalid export tasks');
  });

  it('rejects malformed optional project planning fields', () => {
    expect(() =>
      validateOpsExport({
        version: 1,
        exportedAt: '2026-07-30T12:00:00.000Z',
        tasks: [],
        projects: [{ ...project('Bad project'), dueDate: '2026-02-30' }],
        whiteboards: [],
      }),
    ).toThrow('Invalid export projects');
  });

  it('rejects projects with blank colors', () => {
    expect(() =>
      validateOpsExport({
        version: 1,
        exportedAt: '2026-07-30T12:00:00.000Z',
        tasks: [],
        projects: [{ ...project('Bad color'), color: '   ' }],
        whiteboards: [],
      }),
    ).toThrow('Invalid export projects');
  });

  it('rejects timestamped milestone calendar dates', () => {
    expect(() =>
      validateOpsExport({
        version: 1,
        exportedAt: '2026-07-30T12:00:00.000Z',
        tasks: [],
        projects: [
          {
            ...project('Bad milestone'),
            milestones: [
              {
                id: 'milestone-1',
                title: 'Launch',
                done: false,
                dueAt: '2026-08-20T12:00:00.000Z',
              },
            ],
          },
        ],
        whiteboards: [],
      }),
    ).toThrow('Invalid export projects');
  });

  it('rejects duplicate project checklist item IDs', () => {
    const item = { id: 'item-1', text: 'Review launch', done: false };
    expect(() =>
      validateOpsExport({
        version: 1,
        exportedAt: '2026-07-30T12:00:00.000Z',
        tasks: [],
        projects: [
          {
            ...project('Bad checklist'),
            checklists: [{ id: 'list-1', name: 'Launch', items: [item, { ...item }] }],
          },
        ],
        whiteboards: [],
      }),
    ).toThrow('Invalid export projects');
  });

  it('rejects malformed project and whiteboard structures', () => {
    const base = {
      version: 1 as const,
      exportedAt: '2026-07-30T12:00:00.000Z',
      tasks: [],
    };

    expect(() =>
      validateOpsExport({
        ...base,
        projects: [{ ...project('Invalid project'), milestones: [null] }],
        whiteboards: [],
      }),
    ).toThrow('Invalid export projects');
    expect(() =>
      validateOpsExport({
        ...base,
        projects: [],
        whiteboards: [{ ...whiteboard('Invalid board'), linkedTaskIds: [42] }],
      }),
    ).toThrow('Invalid export whiteboards');
  });

  it('rejects dangling links between exported records', () => {
    expect(() =>
      validateOpsExport({
        version: 1,
        exportedAt: '2026-07-30T12:00:00.000Z',
        tasks: [{ ...task('Orphan task'), projectId: 'missing-project' }],
        projects: [],
        whiteboards: [],
      }),
    ).toThrow('Invalid export references');

    expect(() =>
      validateOpsExport({
        version: 1,
        exportedAt: '2026-07-30T12:00:00.000Z',
        tasks: [],
        projects: [],
        whiteboards: [{ ...whiteboard('Orphan board'), linkedTaskIds: ['missing-task'] }],
      }),
    ).toThrow('Invalid export references');
  });

  it('rejects whiteboards without a saved document', () => {
    const missingDocument: Partial<Whiteboard> = { ...whiteboard('Incomplete board') };
    delete missingDocument.document;

    expect(() =>
      validateOpsExport({
        version: 1,
        exportedAt: '2026-07-30T12:00:00.000Z',
        tasks: [],
        projects: [],
        whiteboards: [missingDocument],
      }),
    ).toThrow('Invalid export whiteboards');
  });

  it('rejects malformed sync metadata on imported records', () => {
    expect(() =>
      validateOpsExport({
        version: 1,
        exportedAt: '2026-07-30T12:00:00.000Z',
        tasks: [{ ...task('Invalid version'), version: Number.NaN }],
        projects: [],
        whiteboards: [],
      }),
    ).toThrow('Invalid export tasks');
  });

  it('accepts a structurally valid version one export', () => {
    const payload = {
      version: 1 as const,
      exportedAt: '2026-07-30T12:00:00.000Z',
      tasks: [task('Valid task')],
      projects: [project('Valid project')],
      whiteboards: [whiteboard('Valid board')],
    };

    expect(validateOpsExport(payload)).toBe(payload);
  });
});

describe('releaseDownloadUrl', () => {
  it('keeps blob URLs alive until the browser starts the download', () => {
    vi.useFakeTimers();
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('URL', { revokeObjectURL });

    releaseDownloadUrl('blob:download');

    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:download');
  });
});
