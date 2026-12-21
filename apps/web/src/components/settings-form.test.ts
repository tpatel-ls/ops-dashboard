// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DEFAULT_SETTINGS } from '@ops-dashboard/core';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const importAll = vi.fn<(value: unknown) => Promise<void>>();
const exportAll = vi.fn<() => Promise<unknown>>();
const downloadJson = vi.fn();

vi.mock('./theme-provider', () => ({ useTheme: () => ({ theme: 'system', setTheme: vi.fn() }) }));
const requestNotifications = vi.hoisted(() => vi.fn<() => Promise<string>>());
const permission = vi.hoisted(() => ({ value: 'default' }));
vi.mock('@/lib/notifications', () => ({
  notificationPermission: () => permission.value,
  requestNotifications,
}));
vi.mock('@/lib/export', () => ({
  downloadJson,
  downloadText: vi.fn(),
  exportAll,
  importAll,
  tasksToMarkdown: vi.fn(),
}));
// Unconfigured unless a test supplies a client.
const supabase = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: () => supabase.client !== null,
  getSupabase: () => supabase.client,
}));
vi.mock('@/components/sync-status', () => ({ SyncStatus: () => null, LastSynced: () => null }));
vi.mock('@/components/organizations-manager', () => ({ OrganizationsManager: () => null }));
const updateSettings = vi.hoisted(() => vi.fn());
const settingsPatch = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/lib/settings', () => ({
  DEFAULT_VIEWS: ['today'],
  getSettings: async () => ({
    ...DEFAULT_SETTINGS,
    ...settingsPatch.value,
    updatedAt: '2026-10-28T00:00:00.000Z',
  }),
  updateSettings,
}));

const { SettingsForm } = await import('./settings-form');

afterEach(() => {
  cleanup();
  importAll.mockReset();
  exportAll.mockReset();
  downloadJson.mockReset();
  requestNotifications.mockReset();
  updateSettings.mockReset();
  supabase.client = null;
  settingsPatch.value = {};
});

async function chooseBackup(contents: string) {
  render(createElement(SettingsForm));
  await screen.findByRole('button', { name: 'Import JSON' });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  // jsdom's File has no text(), so hand the handler the two members it reads.
  const file = { name: 'backup.json', text: async () => contents };
  fireEvent.change(input, { target: { files: [file] } });
}

describe('SettingsForm import', () => {
  it('confirms a successful import instead of staying silent', async () => {
    importAll.mockResolvedValue();
    await chooseBackup('{"version":1}');

    expect(await screen.findByText('Imported backup.json.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Imported backup.json.');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows why an import failed inline rather than in a blocking alert', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    importAll.mockRejectedValue(new Error('Export version is not supported.'));
    await chooseBackup('{"version":9}');

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Import failed: Export version is not supported.',
    );
    expect(alert).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  it('says a file that is not JSON is not JSON, not what the parser choked on', async () => {
    await chooseBackup('PK\u0003\u0004 zipped backup');

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Import failed: backup.json is not a JSON file. Choose a file made by Export JSON.',
    );
    expect(importAll).not.toHaveBeenCalled();
  });
});

describe('SettingsForm export', () => {
  it('says the export failed instead of leaving the button looking dead', async () => {
    exportAll.mockRejectedValue(new Error('The database connection is closing.'));
    render(createElement(SettingsForm));
    fireEvent.click(await screen.findByRole('button', { name: 'Export JSON' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Export failed: The database connection is closing.',
    );
    expect(downloadJson).not.toHaveBeenCalled();
  });

  it('downloads the snapshot when the export succeeds', async () => {
    const snapshot = { version: 1, tasks: [], projects: [], whiteboards: [] };
    exportAll.mockResolvedValue(snapshot);
    render(createElement(SettingsForm));
    fireEvent.click(await screen.findByRole('button', { name: 'Export JSON' }));

    await vi.waitFor(() => expect(downloadJson).toHaveBeenCalledWith(snapshot, expect.any(String)));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('SettingsForm appearance', () => {
  it('tells assistive technology which theme is selected', async () => {
    render(createElement(SettingsForm));
    const group = await screen.findByRole('group', { name: 'Color theme' });
    const pressed = Array.from(group.querySelectorAll('button')).map((button) => [
      button.textContent,
      button.getAttribute('aria-pressed'),
    ]);

    expect(pressed).toEqual([
      ['light', 'false'],
      ['dark', 'false'],
      ['system', 'true'],
    ]);
  });
});

describe('SettingsForm save failures', () => {
  it('says a setting was not saved instead of leaving an unhandled rejection', async () => {
    updateSettings.mockRejectedValueOnce(new DOMException('Quota', 'QuotaExceededError'));
    render(createElement(SettingsForm));
    const weekStart = await screen.findByRole('combobox', { name: 'Week starts on' });

    await act(async () => fireEvent.change(weekStart, { target: { value: '0' } }));

    expect(updateSettings).toHaveBeenCalledWith({ weekStartsOn: 0 });
    expect(screen.getByRole('alert').textContent).toBe('Could not save that setting.');
  });

  it('clears the failure once a later change saves', async () => {
    updateSettings
      .mockRejectedValueOnce(new Error('Settings could not be read.'))
      .mockImplementation(async (patch: object) => ({ ...DEFAULT_SETTINGS, ...patch }));
    render(createElement(SettingsForm));
    const weekStart = await screen.findByRole('combobox', { name: 'Week starts on' });

    await act(async () => fireEvent.change(weekStart, { target: { value: '0' } }));
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not save that setting. Settings could not be read.',
    );

    await act(async () => fireEvent.change(weekStart, { target: { value: '0' } }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('SettingsForm reminders', () => {
  it('explains how to unblock notifications instead of offering a request that cannot prompt', async () => {
    requestNotifications.mockResolvedValue('denied');
    render(createElement(SettingsForm));

    fireEvent.click(await screen.findByRole('button', { name: 'Request permission' }));

    expect(await screen.findByText(/Notifications are blocked for this site\./)).toBeTruthy();
    expect(screen.getByText('Notifications blocked')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Request permission' })).toBeNull();
  });

  it('says why reminders will not go off in a browser without notifications', async () => {
    permission.value = 'unsupported';
    try {
      render(createElement(SettingsForm));

      expect(await screen.findByText('Notifications not available')).toBeTruthy();
      expect(screen.getByText(/This browser cannot show notifications/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Request permission' })).toBeNull();
    } finally {
      permission.value = 'default';
    }
  });
});

describe('SettingsForm number fields', () => {
  it('lets a value be typed digit by digit instead of clamping each keystroke', async () => {
    updateSettings.mockImplementation(async (patch: object) => ({
      ...DEFAULT_SETTINGS,
      ...patch,
    }));
    render(createElement(SettingsForm));
    const focus = (await screen.findByLabelText('Focus minutes')) as HTMLInputElement;

    fireEvent.change(focus, { target: { value: '' } });
    fireEvent.change(focus, { target: { value: '4' } });
    expect(focus.value).toBe('4');
    fireEvent.change(focus, { target: { value: '45' } });
    fireEvent.blur(focus);

    expect(updateSettings.mock.calls).toEqual([[{ pomodoroFocusMinutes: 45 }]]);
    expect(await screen.findByDisplayValue('45')).toBe(focus);
  });

  it('saves an out-of-range value on blur and keeps the saved value for a blank field', async () => {
    updateSettings.mockImplementation(async (patch: object) => ({
      ...DEFAULT_SETTINGS,
      ...patch,
    }));
    render(createElement(SettingsForm));
    const breakField = (await screen.findByLabelText('Break minutes')) as HTMLInputElement;
    const slipping = screen.getByLabelText('Slipping after (days)') as HTMLInputElement;

    fireEvent.change(breakField, { target: { value: '45' } });
    expect(updateSettings).not.toHaveBeenCalled();
    fireEvent.keyDown(breakField, { key: 'Enter' });
    expect(updateSettings.mock.calls).toEqual([[{ pomodoroBreakMinutes: 45 }]]);

    fireEvent.change(slipping, { target: { value: '' } });
    fireEvent.blur(slipping);
    expect(updateSettings).toHaveBeenCalledTimes(1);
    expect(slipping.value).toBe(String(DEFAULT_SETTINGS.slippingDays));
  });
});

describe('SettingsForm workday', () => {
  it('keeps the other time when an edit puts the workday end before its start', async () => {
    updateSettings.mockImplementation(async (patch: object) => ({
      ...DEFAULT_SETTINGS,
      ...patch,
    }));
    render(createElement(SettingsForm));
    const start = (await screen.findByLabelText('Workday start')) as HTMLInputElement;
    const end = screen.getByLabelText('Workday end') as HTMLInputElement;
    expect([start.value, end.value]).toEqual(['08:00', '18:00']);

    fireEvent.change(start, { target: { value: '19:00' } });

    expect(updateSettings).not.toHaveBeenCalled();
    expect([start.value, end.value]).toEqual(['19:00', '18:00']);
    expect(screen.getByRole('alert').textContent).toMatch(/must end after it starts/);
    expect(start.getAttribute('aria-invalid')).toBe('true');

    fireEvent.change(end, { target: { value: '23:00' } });

    expect(updateSettings.mock.calls).toEqual([[{ workdayStart: '19:00', workdayEnd: '23:00' }]]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('asks for both times instead of an order when a workday time is cleared', async () => {
    render(createElement(SettingsForm));
    const end = (await screen.findByLabelText('Workday end')) as HTMLInputElement;

    fireEvent.change(end, { target: { value: '' } });

    expect(updateSettings).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('Enter both workday times to save.');
  });
});

describe('SettingsForm daily review time', () => {
  it('keeps a cleared time blank while it is retyped instead of saving the default', async () => {
    updateSettings.mockImplementation(async (patch: object) => ({
      ...DEFAULT_SETTINGS,
      ...patch,
    }));
    render(createElement(SettingsForm));
    const review = (await screen.findByLabelText('Daily review at')) as HTMLInputElement;
    expect(review.value).toBe(DEFAULT_SETTINGS.dailyReviewAt);

    fireEvent.change(review, { target: { value: '' } });

    expect(updateSettings).not.toHaveBeenCalled();
    expect(review.value).toBe('');

    fireEvent.change(review, { target: { value: '18:45' } });

    expect(updateSettings.mock.calls).toEqual([[{ dailyReviewAt: '18:45' }]]);
    expect(await screen.findByDisplayValue('18:45')).toBe(review);
  });

  it('shows the saved time again when the field is left blank', async () => {
    render(createElement(SettingsForm));
    const review = (await screen.findByLabelText('Daily review at')) as HTMLInputElement;

    fireEvent.change(review, { target: { value: '' } });
    fireEvent.blur(review);

    expect(updateSettings).not.toHaveBeenCalled();
    expect(review.value).toBe(DEFAULT_SETTINGS.dailyReviewAt);
  });
});

describe('SettingsForm field descriptions', () => {
  it('describes a field with its hint instead of folding the hint into its name', async () => {
    render(createElement(SettingsForm));
    // An exact match: the hint is no longer part of the name.
    const review = await screen.findByLabelText('Daily review at');
    const describedBy = review.getAttribute('aria-describedby')!;
    expect(document.getElementById(describedBy)?.textContent).toBe(
      'Saved, but the prompt is still manual.',
    );
  });

  it('names each toggle by its label and describes it with its description', async () => {
    render(createElement(SettingsForm));
    const lefty = await screen.findByRole('checkbox', { name: 'Lefty mode' });
    expect(lefty.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(lefty.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Saved, but the whiteboard toolbar does not move yet.',
    );
  });
});

describe('SettingsForm account', () => {
  it('still offers Sign out to a signed-in user while offline', async () => {
    settingsPatch.value = { syncEnabled: true };
    // Offline: getUser asks the server and fails, the stored session is intact.
    supabase.client = {
      auth: {
        getUser: async () => ({ data: { user: null }, error: new Error('Failed to fetch') }),
        getSession: async () => ({
          data: { session: { user: { id: 'user-1', email: 'me@example.com' } } },
          error: null,
        }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
    };
    render(createElement(SettingsForm));

    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeTruthy();
    expect(screen.getByText('Signed in as me@example.com')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /sign in/i })).toBeNull();
  });

  it('offers Sign in again once the session ends in another tab', async () => {
    settingsPatch.value = { syncEnabled: true };
    let onAuth: ((event: string, session: unknown) => void) | undefined;
    const unsubscribe = vi.fn();
    supabase.client = {
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: 'user-1', email: 'me@example.com' } } },
          error: null,
        }),
        onAuthStateChange: (callback: typeof onAuth) => {
          onAuth = callback;
          return { data: { subscription: { unsubscribe } } };
        },
      },
    };
    const { unmount } = render(createElement(SettingsForm));
    await screen.findByRole('button', { name: 'Sign out' });

    act(() => onAuth?.('SIGNED_OUT', null));

    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Sign in to sync' })).toBeTruthy();
    unmount();
    expect(unsubscribe).toHaveBeenCalled();
  });
});
