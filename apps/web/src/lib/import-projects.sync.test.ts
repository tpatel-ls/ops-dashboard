import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project, Task } from '@ops-dashboard/core';

const mocks = vi.hoisted(() => ({
  tables: {} as Record<string, unknown[]>,
  patchRecord: vi.fn(async (_table: string, _id: string, patch: object) => patch),
  addTask: vi.fn(async (title: string) => ({ id: `task-${title}`, title })),
  createDomain: vi.fn(async ({ name }: { name: string }) => ({ id: `domain-${name}`, name })),
  createOrganization: vi.fn(async () => ({ id: 'org-seed' })),
}));

vi.mock('@ops-dashboard/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ops-dashboard/core')>();
  const table = (name: string) => ({
    toArray: async () => mocks.tables[name] ?? [],
    where: () => ({ equals: () => ({ toArray: async () => mocks.tables[name] ?? [] }) }),
  });
  return {
    ...actual,
    getDb: () => ({
      table,
      ...Object.fromEntries(
        ['projects', 'domains', 'organizations', 'tasks'].map((name) => [name, table(name)]),
      ),
    }),
  };
});
vi.mock('./records', () => ({ patchRecord: mocks.patchRecord }));
vi.mock('./tasks', () => ({ addTask: mocks.addTask }));
vi.mock('./domains', () => ({ createDomain: mocks.createDomain }));
vi.mock('./organizations', () => ({ createOrganization: mocks.createOrganization }));
vi.mock('./projects', () => ({ createProject: vi.fn() }));

const { importPortfolioProjects } = await import('./import-projects');

beforeEach(() => {
  mocks.patchRecord.mockClear();
  mocks.addTask.mockClear();
});

describe('importPortfolioProjects with malformed synced records', () => {
  it('upgrades the stored project instead of throwing on a non-text name or title', async () => {
    const strayMilestone = { id: 'm-bad', title: 42, done: false };
    mocks.tables = {
      organizations: [{ id: 'org-bad', name: null }],
      domains: [{ id: 'domain-bad', name: 7 }],
      projects: [
        { id: 'project-bad', name: null },
        {
          id: 'project-blue',
          name: 'Blue Text',
          milestones: [strayMilestone],
          checklists: [{ id: 'c-bad', name: null, items: [] }],
        },
      ],
      tasks: [
        { id: 'task-bad', title: null, tags: null },
        { id: 'task-blue', title: 'Blue texting capabilities air-tight', tags: null },
      ],
    };

    await expect(importPortfolioProjects(['Blue Text'])).resolves.toMatchObject({
      projectsUpdated: 1,
    });

    const [, id, patch] = mocks.patchRecord.mock.calls[0]!;
    expect(id).toBe('project-blue');
    // Stored entries are kept as they were; the seed adds its own beside them.
    expect((patch as { milestones: unknown[] }).milestones[0]).toBe(strayMilestone);
    expect((patch as { milestones: unknown[] }).milestones).toHaveLength(4);
    expect(mocks.addTask).toHaveBeenCalled();
    expect(mocks.patchRecord).toHaveBeenCalledWith(
      'tasks',
      'task-blue',
      expect.objectContaining({ tags: ['blue-text', 'apple', 'reliability'] }),
    );
  });
});

describe('importPortfolioProjects dates', () => {
  // This seed task has a 90 minute block at 10:00 on the day of the import.
  const TIMED = 'Blue texting capabilities air-tight';

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 11, 27, 9), toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function importOver(task: object) {
    mocks.tables = {
      projects: [{ id: 'project-blue', name: 'Blue Text' }],
      tasks: [{ id: 'task-blue', title: TIMED, ...task }],
    };
    await importPortfolioProjects(['Blue Text']);
    return mocks.patchRecord.mock.calls.find(([, id]) => id === 'task-blue')![2] as Partial<Task>;
  }

  it('stores a milestone due date as a calendar day', async () => {
    await importOver({});

    const patch = mocks.patchRecord.mock.calls[0]![2] as Partial<Project>;
    expect(patch.milestones?.map((milestone) => milestone.dueAt)).toEqual([
      '2027-01-03',
      '2027-01-10',
      '2027-01-17',
    ]);
  });
  it('places the seed time block on a task with no schedule', async () => {
    const start = new Date(2026, 11, 27, 10).toISOString();

    expect(await importOver({})).toMatchObject({
      scheduledFor: '2026-12-27',
      startAt: start,
      endAt: new Date(2026, 11, 27, 11, 30).toISOString(),
      dueAt: start,
    });
  });

  it('adds no time on the seed day to a task planned for another day', async () => {
    const patch = await importOver({ scheduledFor: '2026-12-30' });

    expect(patch).not.toHaveProperty('startAt');
    expect(patch).not.toHaveProperty('endAt');
    expect(patch).not.toHaveProperty('dueAt');
  });

  it('does not move or end a stored time block on the seed day', async () => {
    const patch = await importOver({ startAt: new Date(2026, 11, 30, 14).toISOString() });

    expect(patch).not.toHaveProperty('scheduledFor');
    expect(patch).not.toHaveProperty('endAt');
  });
});
