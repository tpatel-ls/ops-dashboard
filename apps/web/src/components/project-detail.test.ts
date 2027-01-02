// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Domain, Organization, Project, Task, WorkLog } from '@ops-dashboard/core';

let liveOrganizations: Array<Partial<Organization>> = [];
let liveProjects: Array<Partial<Project>> = [];
// Run each live query once, against the in-memory rows below.
vi.mock('dexie-react-hooks', async () => {
  const { useEffect, useState } = await import('react');
  return {
    useLiveQuery: (query: () => Promise<unknown>, deps: unknown[] = []) => {
      const [value, setValue] = useState<unknown>();
      useEffect(() => {
        void query().then(setValue);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, deps);
      return value;
    },
  };
});
vi.mock('@ops-dashboard/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
  getDb: () => ({
    organizations: { toArray: async () => liveOrganizations },
    projects: { get: async (id: string) => liveProjects.find((p) => p.id === id) },
    tasks: {
      toArray: async () => projectTasks,
      where: () => ({ equals: () => ({ toArray: async () => liveTasks }) }),
    },
    workLogs: { toArray: async () => liveWorkLogs },
  }),
}));
let liveTasks: Array<{ id: string; deletedAt?: string }> = [];
let projectTasks: Array<Partial<Task>> = [];
let liveWorkLogs: Array<Partial<WorkLog>> = [];
const deleteWorkLog = vi.fn();
const logWork = vi.fn();
const addTaskToProject = vi.fn();
vi.mock('@/lib/tasks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tasks')>()),
  addTaskToProject,
}));
vi.mock('@/lib/worklogs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/worklogs')>()),
  logWork,
  deleteWorkLog,
}));

const {
  ChecklistsSection,
  LinkedTasksSection,
  LogWorkSection,
  MetaSection,
  MilestonesSection,
  ProjectDetail,
} = await import('./project-detail');
const projectsLib = await import('@/lib/projects');
const tasksLib = await import('@/lib/tasks');

afterEach(() => {
  cleanup();
  liveOrganizations = [];
  liveProjects = [];
  projectTasks = [];
  liveWorkLogs = [];
  deleteWorkLog.mockReset();
  logWork.mockReset();
  addTaskToProject.mockReset();
});

describe('MetaSection organization picker', () => {
  it('keeps showing an archived organization the project still belongs to', async () => {
    liveOrganizations = [
      { id: 'acme', name: 'Acme', order: 0 },
      { id: 'old', name: 'Old Co', order: 1, archivedAt: '2026-10-01T00:00:00.000Z' },
      { id: 'gone', name: 'Gone Co', order: 2, archivedAt: '2026-10-01T00:00:00.000Z' },
    ];
    const project = { id: 'p-1', name: 'Launch', status: 'active', orgId: 'old' } as Project;
    render(createElement(MetaSection, { project, domains: [] }));

    const select = screen.getByRole('combobox', {
      name: 'Project organization',
    }) as HTMLSelectElement;
    await vi.waitFor(() => expect(select.options).toHaveLength(3));
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      'Personal',
      'Acme',
      'Old Co (archived)',
    ]);
    expect(select.value).toBe('old');
  });

  it('moves a project and its tasks back to Personal', async () => {
    const updateProject = vi.spyOn(projectsLib, 'updateProject').mockResolvedValue(null as never);
    const updateTask = vi.spyOn(tasksLib, 'updateTask').mockResolvedValue(undefined);
    liveOrganizations = [{ id: 'acme', name: 'Acme', order: 0 }];
    liveTasks = [{ id: 't-1' }, { id: 't-2', deletedAt: '2026-10-01T00:00:00.000Z' }];
    const project = { id: 'p-1', name: 'Launch', status: 'active', orgId: 'acme' } as Project;
    try {
      render(createElement(MetaSection, { project, domains: [] }));
      const select = screen.getByRole('combobox', { name: 'Project organization' });
      await screen.findByRole('option', { name: 'Acme' });
      fireEvent.change(select, { target: { value: '' } });

      // Both validators reject a null link, so the clear must be undefined.
      await vi.waitFor(() => expect(updateTask).toHaveBeenCalledTimes(1));
      expect(updateProject).toHaveBeenCalledWith('p-1', { orgId: undefined });
      expect(updateTask).toHaveBeenCalledWith('t-1', { orgId: undefined });
    } finally {
      updateProject.mockRestore();
      updateTask.mockRestore();
      liveTasks = [];
    }
  });

  it('reports an organization change that fails instead of dropping it', async () => {
    const updateProject = vi
      .spyOn(projectsLib, 'updateProject')
      .mockRejectedValue(
        new Error('Project organization link must contain at most 128 characters.'),
      );
    liveOrganizations = [{ id: 'acme', name: 'Acme', order: 0 }];
    const project = { id: 'p-1', name: 'Launch', status: 'active' } as Project;
    try {
      render(createElement(MetaSection, { project, domains: [] }));
      const select = screen.getByRole('combobox', { name: 'Project organization' });
      await screen.findByRole('option', { name: 'Acme' });
      fireEvent.change(select, { target: { value: 'acme' } });

      expect((await screen.findByRole('alert')).textContent).toBe(
        'Could not change the organization. Project organization link must contain at most 128 characters.',
      );
    } finally {
      updateProject.mockRestore();
    }
  });
});

describe('MetaSection domain picker', () => {
  it('offers an archived domain only to the project still linked to it', () => {
    const domains = [
      { id: 'work', name: 'Work' },
      { id: 'old', name: 'Old Show', archivedAt: '2026-10-01T00:00:00.000Z' },
      { id: 'gone', name: 'Gone', archivedAt: '2026-10-01T00:00:00.000Z' },
    ] as Domain[];
    const project = { id: 'p-1', name: 'Launch', status: 'active', domainId: 'old' } as Project;
    render(createElement(MetaSection, { project, domains }));

    const select = screen.getByRole('combobox', { name: 'Project domain' }) as HTMLSelectElement;
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      '- none -',
      'Work',
      'Old Show (archived)',
    ]);
    expect(select.value).toBe('old');
  });
});

describe('MetaSection due date', () => {
  it('reports a due date before the start date instead of silently reverting', async () => {
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      startDate: '2026-11-10',
    } as Project;
    liveProjects = [project];
    render(createElement(MetaSection, { project, domains: [] }));

    fireEvent.change(screen.getByLabelText('Project due date'), {
      target: { value: '2026-11-01' },
    });

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not save this change. Project due date must not precede its start date.',
    );
  });

  it('shows the start date a due date is checked against, and clears it', async () => {
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      startDate: '2026-11-10',
    } as Project;
    const updateProject = vi.spyOn(projectsLib, 'updateProject').mockResolvedValue(null as never);
    try {
      render(createElement(MetaSection, { project, domains: [] }));
      const start = screen.getByLabelText('Project start date') as HTMLInputElement;

      expect(start.value).toBe('2026-11-10');
      fireEvent.change(start, { target: { value: '' } });
      await vi.waitFor(() =>
        expect(updateProject).toHaveBeenCalledWith('p-1', { startDate: undefined }),
      );
    } finally {
      updateProject.mockRestore();
    }
  });

  // A synced dueDate can be a full timestamp, which a date input cannot show,
  // so the field read as empty while the card showed a due date.
  it('shows a timestamp due date as its local day', () => {
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      dueDate: new Date(2026, 10, 20, 10).toISOString(),
    } as Project;
    render(createElement(MetaSection, { project, domains: [] }));

    expect((screen.getByLabelText('Project due date') as HTMLInputElement).value).toBe(
      '2026-11-20',
    );
  });

  it('shows a synced status this build does not know and lets it be changed to Active', async () => {
    const project = { id: 'p-1', name: 'Launch', status: 'blocked' } as unknown as Project;
    const updateProject = vi.spyOn(projectsLib, 'updateProject').mockResolvedValue(null as never);
    try {
      render(createElement(MetaSection, { project, domains: [] }));
      const select = screen.getByRole('combobox', { name: 'Project status' }) as HTMLSelectElement;

      expect(select.selectedOptions[0]?.textContent).toBe('blocked');
      fireEvent.change(select, { target: { value: 'active' } });
      await vi.waitFor(() =>
        expect(updateProject).toHaveBeenCalledWith('p-1', { status: 'active' }),
      );
    } finally {
      updateProject.mockRestore();
    }
  });

  it('shows a synced kind this build does not know and lets it be changed to Project', async () => {
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      kind: 'program',
    } as unknown as Project;
    const updateProject = vi.spyOn(projectsLib, 'updateProject').mockResolvedValue(null as never);
    try {
      render(createElement(MetaSection, { project, domains: [] }));
      const select = screen.getByRole('combobox', { name: 'Project kind' }) as HTMLSelectElement;

      expect(select.selectedOptions[0]?.textContent).toBe('program');
      fireEvent.change(select, { target: { value: 'project' } });
      await vi.waitFor(() =>
        expect(updateProject).toHaveBeenCalledWith('p-1', { kind: 'project' }),
      );
    } finally {
      updateProject.mockRestore();
    }
  });
});

describe('LogWorkSection', () => {
  const project = { id: 'p-1', name: 'Launch', status: 'active' } as Project;

  it('explains the minute limit instead of silently ignoring a longer entry', () => {
    render(createElement(LogWorkSection, { project }));
    fireEvent.change(screen.getByLabelText('Minutes worked'), { target: { value: '1500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));

    expect(screen.getByRole('alert').textContent).toBe('Enter whole minutes between 1 and 1440.');
    expect(logWork).not.toHaveBeenCalled();
  });

  it('marks the minutes field invalid until it is edited', () => {
    render(createElement(LogWorkSection, { project }));
    const minutes = screen.getByLabelText('Minutes worked');
    fireEvent.change(minutes, { target: { value: '1500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));

    expect(minutes.getAttribute('aria-invalid')).toBe('true');
    expect(minutes.getAttribute('aria-errormessage')).toBe(screen.getByRole('alert').id);

    fireEvent.change(minutes, { target: { value: '30' } });
    expect(minutes.getAttribute('aria-invalid')).toBeNull();
  });

  it('does not mark the minutes field invalid when the save fails', async () => {
    logWork.mockRejectedValue(new DOMException('Quota exceeded', 'QuotaExceededError'));
    render(createElement(LogWorkSection, { project }));
    const minutes = screen.getByLabelText('Minutes worked');
    fireEvent.change(minutes, { target: { value: '45' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));

    await screen.findByRole('alert');
    expect(minutes.getAttribute('aria-invalid')).toBeNull();
  });

  it.each([
    { status: 'done' },
    { status: 'archived' },
    { status: 'active', archivedAt: '2026-12-01T00:00:00.000Z' },
  ])('offers no log form for a project that cannot take work (%j)', (fields) => {
    render(createElement(LogWorkSection, { project: { ...project, ...fields } as Project }));

    expect(screen.getByText('Reopen this project to log work on it.')).toBeTruthy();
    expect(screen.queryByLabelText('Minutes worked')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Log' })).toBeNull();
  });

  it('reports a rejected save and keeps the entry', async () => {
    logWork.mockRejectedValue(new DOMException('Quota exceeded', 'QuotaExceededError'));
    render(createElement(LogWorkSection, { project }));
    fireEvent.change(screen.getByLabelText('Minutes worked'), { target: { value: '45' } });
    fireEvent.change(screen.getByLabelText('Progress note'), { target: { value: 'Draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not log this work. Your entry is still here.',
    );
    expect(logWork).toHaveBeenCalledWith('p-1', 45, 'Draft');
    expect((screen.getByLabelText('Minutes worked') as HTMLInputElement).value).toBe('45');
    expect((screen.getByLabelText('Progress note') as HTMLInputElement).value).toBe('Draft');
  });
});

describe('LinkedTasksSection', () => {
  const project = { id: 'p-1', name: 'Launch', status: 'active' } as Project;

  it('reports a rejected task and keeps the text', async () => {
    addTaskToProject.mockImplementation(
      (await vi.importActual<typeof import('@/lib/tasks')>('@/lib/tasks')).addTaskToProject,
    );
    render(createElement(LinkedTasksSection, { project }));
    const input = await screen.findByRole<HTMLInputElement>('textbox', {
      name: 'Add task to Launch',
    });
    // The title limit is 500 characters, so addTaskToProject rejects this one.
    const title = 'x'.repeat(501);
    fireEvent.change(input, { target: { value: title } });
    fireEvent.submit(input.form!);

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not add this task. Your text is still here. Task title must contain at most 500 characters.',
    );
    expect(input.value).toBe(title);
  });

  it('reports a task checkbox toggle that fails', async () => {
    projectTasks = [{ id: 't-1', title: 'Draft brief', status: 'todo', projectId: 'p-1' }];
    const setTaskStatus = vi
      .spyOn(tasksLib, 'setTaskStatus')
      .mockRejectedValueOnce(new DOMException('Quota', 'QuotaExceededError'));
    render(createElement(LinkedTasksSection, { project }));

    const toggle = await screen.findByRole('button', { name: 'Mark as done: Draft brief' });
    await act(async () => fireEvent.click(toggle));

    expect(setTaskStatus).toHaveBeenCalledWith('t-1', 'done');
    expect(screen.getByRole('alert').textContent).toBe('Could not complete "Draft brief".');
    setTaskStatus.mockRestore();
  });

  it('returns focus to the field after a task is added', async () => {
    render(createElement(LinkedTasksSection, { project }));
    const input = await screen.findByRole<HTMLInputElement>('textbox', {
      name: 'Add task to Launch',
    });
    // Browsers blur a focused input when it becomes disabled for the save;
    // jsdom does not, so the save stands in for that focus loss.
    addTaskToProject.mockImplementation(async () => {
      input.blur();
    });

    input.focus();
    fireEvent.change(input, { target: { value: 'Ship spec' } });
    await act(async () => {
      fireEvent.submit(input.form!);
    });

    expect(addTaskToProject).toHaveBeenCalledWith('Ship spec', project);
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
  });

  it('leaves focus alone when the field was not focused at submit', async () => {
    render(createElement(LinkedTasksSection, { project }));
    const input = await screen.findByRole<HTMLInputElement>('textbox', {
      name: 'Add task to Launch',
    });
    addTaskToProject.mockResolvedValue(undefined);

    fireEvent.change(input, { target: { value: 'Ship spec' } });
    await act(async () => {
      fireEvent.submit(input.form!);
    });

    expect(addTaskToProject).toHaveBeenCalled();
    expect(document.activeElement).not.toBe(input);
  });
});

describe('MilestonesSection', () => {
  it('reports a rejected milestone and keeps the draft', async () => {
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      milestones: [],
    } as unknown as Project;
    render(createElement(MilestonesSection, { project }));
    fireEvent.click(screen.getByRole('button', { name: 'Add milestone' }));
    // Milestone titles are limited to 500 characters, so updateProject rejects this one.
    const title = 'x'.repeat(501);
    fireEvent.change(screen.getByLabelText('Milestone title'), { target: { value: title } });
    fireEvent.keyDown(screen.getByLabelText('Milestone title'), { key: 'Enter' });

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not add this milestone. Your draft is still here. Milestone title must contain at most 500 characters.',
    );
    expect((screen.getByLabelText('Milestone title') as HTMLInputElement).value).toBe(title);
  });
});

describe('MilestonesSection due dates', () => {
  it('labels a due date like a task day instead of the stored ISO day', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 5, 9, 0));
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      milestones: [
        { id: 'm1', title: 'Beta', done: false, dueAt: '2026-12-06' },
        { id: 'm2', title: 'Spec', done: false, dueAt: '2026-12-01' },
        { id: 'm3', title: 'Kickoff', done: true, dueAt: '2026-11-20' },
      ],
    } as unknown as Project;
    try {
      render(createElement(MilestonesSection, { project }));
    } finally {
      vi.useRealTimers();
    }

    const dueOf = (title: string) => screen.getByText(title).nextElementSibling;
    expect(dueOf('Beta')?.textContent).toBe('Tomorrow');
    expect(dueOf('Spec')?.textContent).toBe('Overdue · Dec 1');
    expect(dueOf('Kickoff')?.textContent).toBe('Nov 20');
    expect(dueOf('Kickoff')?.getAttribute('datetime')).toBe('2026-11-20');
  });
});

describe('ChecklistsSection', () => {
  it('names the item each check button toggles', () => {
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      checklists: [
        {
          id: 'cl-1',
          name: 'Prep',
          items: [
            { id: 'a', text: 'Book venue', done: false },
            { id: 'b', text: 'Send invites', done: true },
          ],
        },
      ],
    } as unknown as Project;
    render(createElement(ChecklistsSection, { project }));
    fireEvent.click(screen.getByRole('button', { name: /Prep/ }));

    expect(screen.getByRole('button', { name: 'Check: Book venue' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Uncheck: Send invites' })).toBeTruthy();
  });

  it('reports a rejected checklist item and keeps it in the field', async () => {
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      checklists: [{ id: 'cl-1', name: 'Prep', items: [] }],
    } as unknown as Project;
    render(createElement(ChecklistsSection, { project }));
    fireEvent.click(screen.getByRole('button', { name: /Prep/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    // Item text is limited to 500 characters, so updateProject rejects this one.
    const text = 'x'.repeat(501);
    const field = screen.getByLabelText('New item for Prep') as HTMLInputElement;
    fireEvent.change(field, { target: { value: text } });
    fireEvent.keyDown(field, { key: 'Enter' });

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not add this item. Your draft is still here. Checklist item must contain at most 500 characters.',
    );
    expect((screen.getByLabelText('New item for Prep') as HTMLInputElement).value).toBe(text);
  });

  it('renames a checklist and keeps its items', async () => {
    const items = [{ id: 'a', text: 'Book venue', done: false }];
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      checklists: [{ id: 'cl-1', name: 'Perp', items }],
    } as unknown as Project;
    const updateProject = vi.spyOn(projectsLib, 'updateProject').mockResolvedValue(null as never);
    try {
      render(createElement(ChecklistsSection, { project }));
      fireEvent.click(screen.getByRole('button', { name: /Perp/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Rename checklist' }));
      fireEvent.change(screen.getByLabelText('New checklist name'), { target: { value: 'Prep' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      await vi.waitFor(() =>
        expect(updateProject).toHaveBeenCalledWith('p-1', {
          checklists: [{ id: 'cl-1', name: 'Prep', items }],
        }),
      );
      // The form closes and hands focus back to the button that opened it.
      const rename = await screen.findByRole('button', { name: 'Rename checklist' });
      expect(document.activeElement).toBe(rename);
    } finally {
      updateProject.mockRestore();
    }
  });

  it('reports a rejected checklist name and keeps the draft', async () => {
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      checklists: [],
    } as unknown as Project;
    render(createElement(ChecklistsSection, { project }));
    fireEvent.click(screen.getByRole('button', { name: 'Add checklist' }));
    const name = 'x'.repeat(501);
    fireEvent.change(screen.getByLabelText('Checklist name'), { target: { value: name } });
    fireEvent.keyDown(screen.getByLabelText('Checklist name'), { key: 'Enter' });

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not add this checklist. Your draft is still here. Checklist name must contain at most 500 characters.',
    );
    expect((screen.getByLabelText('Checklist name') as HTMLInputElement).value).toBe(name);
  });
});

describe('project detail section outline', () => {
  const project = {
    id: 'p-1',
    name: 'Launch',
    status: 'active',
    milestones: [],
    checklists: [],
  } as unknown as Project;

  it('heads each section with an h3 under the drawer title', async () => {
    render(createElement(MilestonesSection, { project }));
    render(createElement(ChecklistsSection, { project }));
    render(createElement(LinkedTasksSection, { project }));
    render(createElement(LogWorkSection, { project }));

    await screen.findByRole('heading', { level: 3, name: 'Tasks' });
    expect(
      screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent),
    ).toEqual(['Milestones', 'Checklists', 'Tasks', 'Log work']);
  });
});

describe('add forms inside the project panel', () => {
  it('keep an Escape that closes the form from also closing the panel', () => {
    // The panel closes on any Escape that reaches window.
    const reachedWindow = vi.fn();
    window.addEventListener('keydown', reachedWindow);
    try {
      const project = {
        id: 'p-1',
        name: 'Launch',
        status: 'active',
        milestones: [],
        checklists: [{ id: 'cl-1', name: 'Prep', items: [] }],
      } as unknown as Project;
      render(createElement(MilestonesSection, { project }));
      render(createElement(ChecklistsSection, { project }));

      fireEvent.click(screen.getByRole('button', { name: 'Add milestone' }));
      fireEvent.keyDown(screen.getByLabelText('Milestone title'), { key: 'Escape' });
      expect(screen.queryByLabelText('Milestone title')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Add milestone' }));
      fireEvent.keyDown(screen.getByLabelText('Milestone due date'), { key: 'Escape' });
      expect(screen.queryByLabelText('Milestone due date')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Add checklist' }));
      fireEvent.keyDown(screen.getByLabelText('Checklist name'), { key: 'Escape' });
      expect(screen.queryByLabelText('Checklist name')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: /Prep/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
      fireEvent.keyDown(screen.getByLabelText('New item for Prep'), { key: 'Escape' });
      expect(screen.queryByLabelText('New item for Prep')).toBeNull();

      expect(reachedWindow).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', reachedWindow);
    }
  });
});

describe('MilestonesSection controls', () => {
  it('names the button that opens the form apart from the form submit', () => {
    const project = { id: 'p-1', name: 'Launch', status: 'active', milestones: [] };
    render(createElement(MilestonesSection, { project: project as unknown as Project }));
    fireEvent.click(screen.getByRole('button', { name: 'Add milestone' }));

    expect(screen.getAllByRole('button', { name: 'Add' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Add milestone' })).toHaveLength(1);
  });
});

describe('ProjectDetail header', () => {
  it.each([
    ['missing', undefined],
    ['unknown', 'client'],
  ])('names a synced project whose kind is %s as the project the board files it as', (_, kind) => {
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      kind,
      milestones: [],
      checklists: [],
    } as unknown as Project;
    render(createElement(ProjectDetail, { project, onClose: () => {}, domains: [] }));

    const title = screen.getByRole('heading', { level: 2, name: 'Launch' });
    expect(title.nextElementSibling?.firstElementChild?.textContent).toBe('Project');
  });

  it('names a synced status this build does not know instead of leaving the chip empty', () => {
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'blocked',
      kind: 'project',
      milestones: [],
      checklists: [],
    } as unknown as Project;
    render(createElement(ProjectDetail, { project, onClose: () => {}, domains: [] }));

    const title = screen.getByRole('heading', { level: 2, name: 'Launch' });
    expect(title.nextElementSibling?.lastElementChild?.textContent).toBe('blocked');
  });
});

describe('ProjectDetail header Add task', () => {
  const base = { id: 'p-1', name: 'Launch', kind: 'project', milestones: [], checklists: [] };

  it('opens the work logger on an active project', () => {
    const project = { ...base, status: 'active' } as unknown as Project;
    render(createElement(ProjectDetail, { project, onClose: () => {}, domains: [] }));

    expect(screen.getByRole('button', { name: 'Add task' })).toBeTruthy();
  });

  it.each(['done', 'archived'])(
    'is not offered on a %s project, whose tasks the logger would leave unlinked',
    async (status) => {
      const project = { ...base, status } as unknown as Project;
      render(createElement(ProjectDetail, { project, onClose: () => {}, domains: [] }));

      // The Tasks section still adds tasks to the project itself.
      expect(await screen.findByRole('textbox', { name: 'Add task to Launch' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Add task' })).toBeNull();
    },
  );
});

describe('add forms inside the project panel focus', () => {
  it('return focus to their add button so it does not leave the dialog', () => {
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      milestones: [],
      checklists: [{ id: 'cl-1', name: 'Prep', items: [] }],
    } as unknown as Project;
    render(createElement(MilestonesSection, { project }));
    render(createElement(ChecklistsSection, { project }));

    fireEvent.click(screen.getByRole('button', { name: 'Add milestone' }));
    fireEvent.keyDown(screen.getByLabelText('Milestone title'), { key: 'Escape' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add milestone' }));

    fireEvent.click(screen.getByRole('button', { name: 'Add checklist' }));
    fireEvent.keyDown(screen.getByLabelText('Checklist name'), { key: 'Escape' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add checklist' }));

    fireEvent.click(screen.getByRole('button', { name: /Prep/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    fireEvent.keyDown(screen.getByLabelText('New item for Prep'), { key: 'Escape' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add item' }));
  });
});

describe('project panel add buttons', () => {
  it('report whether the milestone and checklist forms are open', () => {
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      milestones: [],
      checklists: [],
    } as unknown as Project;
    render(createElement(MilestonesSection, { project }));
    render(createElement(ChecklistsSection, { project }));

    for (const name of ['Add milestone', 'Add checklist']) {
      const button = screen.getByRole('button', { name });
      expect(button.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(button);
      expect(button.getAttribute('aria-expanded')).toBe('true');
    }
  });
});

describe('project panel toggle failures', () => {
  it('reports a milestone toggle that fails instead of doing nothing', async () => {
    const updateProject = vi
      .spyOn(projectsLib, 'updateProject')
      .mockRejectedValue(new Error('Database closed'));
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      milestones: [{ id: 'm1', title: 'Beta', done: false }],
    } as unknown as Project;
    try {
      render(createElement(MilestonesSection, { project }));
      fireEvent.click(screen.getByRole('button', { name: 'Mark complete: Beta' }));

      expect((await screen.findByRole('alert')).textContent).toBe(
        'Could not update this milestone. Database closed',
      );
    } finally {
      updateProject.mockRestore();
    }
  });

  it('reports a checklist item toggle that fails instead of doing nothing', async () => {
    const updateProject = vi
      .spyOn(projectsLib, 'updateProject')
      .mockRejectedValue(new Error('Database closed'));
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      checklists: [
        { id: 'cl-1', name: 'Prep', items: [{ id: 'a', text: 'Book venue', done: false }] },
      ],
    } as unknown as Project;
    try {
      render(createElement(ChecklistsSection, { project }));
      fireEvent.click(screen.getByRole('button', { name: /Prep/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Check: Book venue' }));

      expect((await screen.findByRole('alert')).textContent).toBe(
        'Could not update this item. Database closed',
      );
    } finally {
      updateProject.mockRestore();
    }
  });
});

describe('project panel add forms', () => {
  it('add one entry when Enter is pressed twice before the save settles', async () => {
    let settle = () => {};
    const updateProject = vi
      .spyOn(projectsLib, 'updateProject')
      .mockImplementation(() => new Promise((resolve) => (settle = () => resolve(null))));
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      milestones: [],
      checklists: [{ id: 'cl-1', name: 'Prep', items: [] }],
    } as unknown as Project;
    const enterTwice = async (label: string) => {
      const field = screen.getByLabelText(label);
      fireEvent.change(field, { target: { value: 'Beta' } });
      fireEvent.keyDown(field, { key: 'Enter' });
      fireEvent.keyDown(field, { key: 'Enter' });
      expect(updateProject).toHaveBeenCalledTimes(1);
      await act(async () => settle());
      expect(screen.queryByLabelText(label)).toBeNull();
      updateProject.mockClear();
    };
    try {
      render(createElement(MilestonesSection, { project }));
      fireEvent.click(screen.getByRole('button', { name: 'Add milestone' }));
      await enterTwice('Milestone title');
      cleanup();

      render(createElement(ChecklistsSection, { project }));
      fireEvent.click(screen.getByRole('button', { name: /Prep/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
      await enterTwice('New item for Prep');
      fireEvent.click(screen.getByRole('button', { name: 'Add checklist' }));
      await enterTwice('Checklist name');
    } finally {
      updateProject.mockRestore();
    }
  });
});

describe('MilestonesSection remove', () => {
  const beta = { id: 'm1', title: 'Beta', done: false };
  const launch = { id: 'm2', title: 'Launch day', done: true };
  const withMilestones = (milestones: unknown[]) =>
    ({ id: 'p-1', name: 'Launch', status: 'active', milestones }) as unknown as Project;

  it('removes a milestone only on a second activation and moves focus to the next', async () => {
    const updateProject = vi.spyOn(projectsLib, 'updateProject').mockResolvedValue(null);
    try {
      const { rerender } = render(
        createElement(MilestonesSection, { project: withMilestones([beta, launch]) }),
      );
      const remove = screen.getByRole('button', { name: 'Remove milestone: Beta' });
      remove.focus();
      fireEvent.click(remove);
      expect(updateProject).not.toHaveBeenCalled();
      await act(async () => fireEvent.click(remove));
      expect(updateProject).toHaveBeenCalledWith('p-1', { milestones: [launch] });

      rerender(createElement(MilestonesSection, { project: withMilestones([launch]) }));
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Remove milestone: Launch day' }),
      );
    } finally {
      updateProject.mockRestore();
    }
  });

  it('reports a removal that fails', async () => {
    const updateProject = vi
      .spyOn(projectsLib, 'updateProject')
      .mockRejectedValue(new Error('Database closed'));
    try {
      render(createElement(MilestonesSection, { project: withMilestones([beta]) }));
      const remove = screen.getByRole('button', { name: 'Remove milestone: Beta' });
      fireEvent.click(remove);
      fireEvent.click(remove);

      expect((await screen.findByRole('alert')).textContent).toBe(
        'Could not remove this milestone. Database closed',
      );
    } finally {
      updateProject.mockRestore();
    }
  });
});

describe('ChecklistsSection remove', () => {
  const venue = { id: 'a', text: 'Book venue', done: false };
  const invites = { id: 'b', text: 'Send invites', done: true };
  const prep = { id: 'cl-1', name: 'Prep', items: [venue, invites] };
  const other = { id: 'cl-2', name: 'Travel', items: [] };
  const withLists = (checklists: unknown[]) =>
    ({ id: 'p-1', name: 'Launch', status: 'active', checklists }) as unknown as Project;

  it('removes an item, then a whole checklist, each on a second activation', async () => {
    const updateProject = vi.spyOn(projectsLib, 'updateProject').mockResolvedValue(null);
    try {
      const { rerender } = render(
        createElement(ChecklistsSection, { project: withLists([prep, other]) }),
      );
      fireEvent.click(screen.getByRole('button', { name: /Prep/ }));
      const item = screen.getByRole('button', { name: 'Remove item: Book venue' });
      item.focus();
      fireEvent.click(item);
      expect(updateProject).not.toHaveBeenCalled();
      await act(async () => fireEvent.click(item));
      const shorter = { ...prep, items: [invites] };
      expect(updateProject).toHaveBeenLastCalledWith('p-1', { checklists: [shorter, other] });
      rerender(createElement(ChecklistsSection, { project: withLists([shorter, other]) }));
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Remove item: Send invites' }),
      );

      const list = screen.getByRole('button', { name: 'Remove checklist' });
      list.focus();
      fireEvent.click(list);
      expect(updateProject).toHaveBeenCalledTimes(1);
      await act(async () =>
        fireEvent.click(screen.getByRole('button', { name: 'Confirm remove checklist' })),
      );
      expect(updateProject).toHaveBeenLastCalledWith('p-1', { checklists: [other] });
      rerender(createElement(ChecklistsSection, { project: withLists([other]) }));
      expect(document.activeElement).not.toBe(document.body);
    } finally {
      updateProject.mockRestore();
    }
  });

  it('reports a removal that fails', async () => {
    const updateProject = vi
      .spyOn(projectsLib, 'updateProject')
      .mockRejectedValue(new Error('Database closed'));
    try {
      render(createElement(ChecklistsSection, { project: withLists([prep]) }));
      fireEvent.click(screen.getByRole('button', { name: /Prep/ }));
      const item = screen.getByRole('button', { name: 'Remove item: Book venue' });
      fireEvent.click(item);
      fireEvent.click(item);

      expect((await screen.findByRole('alert')).textContent).toBe(
        'Could not remove this item. Database closed',
      );
    } finally {
      updateProject.mockRestore();
    }
  });
});

describe('MilestonesSection edit', () => {
  const beta = { id: 'm1', title: 'Beta', done: false, dueAt: '2026-12-03' };
  const launch = { id: 'm2', title: 'Launch day', done: true };
  const project = {
    id: 'p-1',
    name: 'Launch',
    status: 'active',
    milestones: [beta, launch],
  } as unknown as Project;
  const save = () =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });

  it('renames, moves, and undates a milestone without reordering the list', async () => {
    const updateProject = vi.spyOn(projectsLib, 'updateProject').mockResolvedValue(null);
    try {
      render(createElement(MilestonesSection, { project }));
      const edit = { name: 'Edit milestone: Beta' };
      fireEvent.click(screen.getByRole('button', edit));
      fireEvent.change(screen.getByLabelText('Milestone due date'), {
        target: { value: '2026-12-10' },
      });
      await save();
      expect(updateProject).toHaveBeenLastCalledWith('p-1', {
        milestones: [{ ...beta, dueAt: '2026-12-10' }, launch],
      });
      expect(document.activeElement).toBe(screen.getByRole('button', edit));

      fireEvent.click(screen.getByRole('button', edit));
      fireEvent.change(screen.getByLabelText('Milestone title'), { target: { value: 'Beta 2' } });
      fireEvent.change(screen.getByLabelText('Milestone due date'), { target: { value: '' } });
      await save();
      expect(updateProject).toHaveBeenLastCalledWith('p-1', {
        milestones: [{ id: 'm1', title: 'Beta 2', done: false }, launch],
      });
    } finally {
      updateProject.mockRestore();
    }
  });

  it('writes nothing when nothing was edited', async () => {
    const updateProject = vi.spyOn(projectsLib, 'updateProject').mockResolvedValue(null);
    try {
      render(createElement(MilestonesSection, { project }));
      fireEvent.click(screen.getByRole('button', { name: 'Edit milestone: Beta' }));
      await save();
      expect(updateProject).not.toHaveBeenCalled();
    } finally {
      updateProject.mockRestore();
    }
  });
});

describe('ChecklistsSection edit', () => {
  const venue = { id: 'a', text: 'Bok venue', done: true };
  const invites = { id: 'b', text: 'Send invites', done: false };
  const project = {
    id: 'p-1',
    name: 'Launch',
    status: 'active',
    checklists: [{ id: 'cl-1', name: 'Prep', items: [venue, invites] }],
  } as unknown as Project;

  it('rewords one item in place', async () => {
    const updateProject = vi.spyOn(projectsLib, 'updateProject').mockResolvedValue(null);
    try {
      render(createElement(ChecklistsSection, { project }));
      fireEvent.click(screen.getByRole('button', { name: /Prep/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Edit item: Bok venue' }));
      fireEvent.change(screen.getByLabelText('Checklist item'), {
        target: { value: 'Book venue' },
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      });

      expect(updateProject).toHaveBeenCalledWith('p-1', {
        checklists: [
          { id: 'cl-1', name: 'Prep', items: [{ ...venue, text: 'Book venue' }, invites] },
        ],
      });
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Edit item: Bok venue' }),
      );
    } finally {
      updateProject.mockRestore();
    }
  });

  it('keeps an item that is too long in its field with the reason', async () => {
    render(createElement(ChecklistsSection, { project }));
    fireEvent.click(screen.getByRole('button', { name: /Prep/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit item: Bok venue' }));
    const text = 'x'.repeat(501);
    fireEvent.change(screen.getByLabelText('Checklist item'), { target: { value: text } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });

    expect(screen.getByRole('alert').textContent).toBe(
      'Could not save this item. Your text is still here. Checklist item must contain at most 500 characters.',
    );
    expect((screen.getByLabelText('Checklist item') as HTMLInputElement).value).toBe(text);
  });
});

describe('LogWorkSection logged work', () => {
  const project = { id: 'p-1', name: 'Launch', status: 'active' } as Project;
  const workLog = (id: string, at: string, minutes: number, note?: string) => ({
    id,
    projectId: 'p-1',
    at,
    minutes,
    note,
  });

  it('lists this project, newest first, and removes an entry on a second activation', async () => {
    deleteWorkLog.mockResolvedValue(undefined);
    liveWorkLogs = [
      workLog('w1', '2020-03-02T15:00:00.000Z', 30, 'Kickoff'),
      workLog('w2', '2020-03-05T15:00:00.000Z', 45, 'Draft copy'),
      { ...workLog('w3', '2020-03-06T15:00:00.000Z', 60), projectId: 'p-2' },
      { ...workLog('w4', '2020-03-07T15:00:00.000Z', 60), deletedAt: '2020-03-08T00:00:00.000Z' },
    ];
    render(createElement(LogWorkSection, { project }));

    const list = await screen.findByRole('list', { name: 'Logged work' });
    expect(Array.from(list.children).map((row) => row.textContent)).toEqual([
      'Mar 5, 202045mDraft copy',
      'Mar 2, 202030mKickoff',
    ]);
    const remove = screen.getByRole('button', {
      name: 'Remove work log: 45 minutes on Mar 5, 2020',
    });
    fireEvent.click(remove);
    expect(deleteWorkLog).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(remove));
    expect(deleteWorkLog).toHaveBeenCalledWith('w2');
  });

  it('keeps a long history behind a button and reports a removal that fails', async () => {
    deleteWorkLog.mockRejectedValue(new Error('Database closed'));
    liveWorkLogs = Array.from({ length: 7 }, (_, i) =>
      workLog(`w${i}`, `2020-03-0${i + 1}T15:00:00.000Z`, 10 + i),
    );
    render(createElement(LogWorkSection, { project }));

    const list = await screen.findByRole('list', { name: 'Logged work' });
    expect(list.children).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 7 work logs' }));
    expect(list.children).toHaveLength(7);

    const remove = screen.getByRole('button', {
      name: 'Remove work log: 10 minutes on Mar 1, 2020',
    });
    fireEvent.click(remove);
    await act(async () => fireEvent.click(remove));
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not remove this work log. Database closed',
    );
  });
});

describe('LinkedTasksSection days', () => {
  it('shows the day of each dated task and says when it is overdue', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 30, 9));
    projectTasks = [
      { id: 't1', title: 'Late', status: 'todo', projectId: 'p-1', scheduledFor: '2026-12-20' },
      { id: 't2', title: 'Next', status: 'todo', projectId: 'p-1', scheduledFor: '2026-12-31' },
      { id: 't3', title: 'Someday', status: 'todo', projectId: 'p-1' },
      { id: 't4', title: 'Shipped', status: 'done', projectId: 'p-1', scheduledFor: '2026-12-20' },
    ];
    try {
      const project = { id: 'p-1', name: 'Launch', status: 'active' } as Project;
      render(createElement(LinkedTasksSection, { project }));
      const dayOf = (title: string) =>
        screen.getByText(title).closest('li')!.querySelector('time')?.textContent;

      await screen.findByText('Late');
      expect(dayOf('Late')).toBe('Overdue · Dec 20');
      expect(dayOf('Next')).toBe('Tomorrow');
      expect(dayOf('Someday')).toBeUndefined();
      expect(dayOf('Shipped')).toBe('Dec 20');
    } finally {
      vi.useRealTimers();
    }
  });
});
