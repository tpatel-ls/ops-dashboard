// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@ops-dashboard/core';

const { updateProject } = vi.hoisted(() => ({ updateProject: vi.fn() }));
vi.mock('@/lib/projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/projects')>()),
  updateProject,
}));

const { ProjectSummarySection } = await import('./project-detail');

afterEach(() => {
  cleanup();
  updateProject.mockReset();
});

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });

const project = {
  id: 'p1',
  name: 'Lauch',
  description: 'Ship it',
  status: 'active',
} as unknown as Project;
const edit = 'Edit name and outcome';

describe('ProjectSummarySection', () => {
  it('renames a project without resending its outcome', async () => {
    updateProject.mockResolvedValue(null);
    render(createElement(ProjectSummarySection, { project }));
    await press(edit);
    type('Project name', 'Launch');
    await press('Save');

    expect(updateProject).toHaveBeenCalledWith('p1', { name: 'Launch' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: edit }));
  });

  it('clears the outcome with an explicit undefined', async () => {
    updateProject.mockResolvedValue(null);
    render(createElement(ProjectSummarySection, { project }));
    await press(edit);
    type('Project outcome', ' ');
    await press('Save');

    const patch = updateProject.mock.calls[0]![1];
    expect(Object.keys(patch)).toEqual(['description']);
    expect(patch.description).toBeUndefined();
  });

  it('closes only the form on Escape, not the panel around it', async () => {
    const onWindowKey = vi.fn();
    window.addEventListener('keydown', onWindowKey);
    try {
      render(createElement(ProjectSummarySection, { project }));
      await press(edit);
      fireEvent.keyDown(screen.getByLabelText('Project name'), { key: 'Escape' });

      expect(screen.queryByLabelText('Project name')).toBeNull();
      expect(onWindowKey).not.toHaveBeenCalled();
      expect(updateProject).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', onWindowKey);
    }
  });

  it('keeps the draft open when the save fails', async () => {
    updateProject.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(ProjectSummarySection, { project }));
    await press(edit);
    type('Project name', 'Launch');
    await press('Save');

    expect(screen.getByRole('alert').textContent).toContain('Database closed');
    expect((screen.getByLabelText('Project name') as HTMLInputElement).value).toBe('Launch');
  });
});
