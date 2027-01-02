// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppNotification } from '@ops-dashboard/core';

let notifications: Partial<AppNotification>[] = [];

// Calling `refresh()` re-runs every live query, as a Dexie write would.
const liveQueries = new Set<() => void>();
const refresh = () => liveQueries.forEach((rerun) => rerun());
vi.mock('dexie-react-hooks', async () => {
  const { useEffect, useState } = await import('react');
  return {
    useLiveQuery: (query: () => Promise<unknown>) => {
      const [value, setValue] = useState<unknown>();
      useEffect(() => {
        const rerun = () => void query().then(setValue);
        liveQueries.add(rerun);
        rerun();
        return () => {
          liveQueries.delete(rerun);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return value;
    },
  };
});
vi.mock('@ops-dashboard/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
  getDb: () => ({ notifications: { toArray: async () => notifications } }),
}));
const markNotificationRead = vi.fn();
const markAllNotificationsRead = vi.fn();
vi.mock('@/lib/feed', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/feed')>()),
  markNotificationRead,
  markAllNotificationsRead,
}));

const { NotificationsFeed } = await import('./notifications-feed');

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  notifications = [];
  markNotificationRead.mockReset();
  markAllNotificationsRead.mockReset();
});

describe('NotificationsFeed', () => {
  it('names the notification each mark-as-read button dismisses', async () => {
    notifications = [
      { id: 'n1', kind: 'reminder', title: 'Pay rent', createdAt: '2026-11-08T09:00:00.000Z' },
      { id: 'n2', kind: 'capture', title: 'Call Dana', createdAt: '2026-11-08T08:00:00.000Z' },
    ];
    render(createElement(NotificationsFeed));
    await act(async () => {});

    screen.getByRole('button', { name: 'Mark as read: Call Dana' }).click();
    expect(markNotificationRead).toHaveBeenCalledWith('n2');
    expect(screen.getByRole('button', { name: 'Mark as read: Pay rent' })).toBeTruthy();
  });

  it('does not cut a notification, which cannot be opened', async () => {
    const title = 'Captured three tasks, a journal entry, and a note from your voice memo';
    const body = 'Call the bank about the mortgage. Book the venue. Send the invites by Friday.';
    notifications = [
      { id: 'n1', kind: 'capture', title, body, createdAt: '2026-11-08T09:00:00.000Z' },
    ];
    render(createElement(NotificationsFeed));
    await act(async () => {});

    for (const text of [title, body]) {
      expect(screen.getByText(text).className).not.toMatch(/truncate|line-clamp/);
    }
  });

  it('names the mark-all button by the text it shows', async () => {
    notifications = [
      { id: 'n1', kind: 'reminder', title: 'Pay rent', createdAt: '2026-11-08T09:00:00.000Z' },
    ];
    render(createElement(NotificationsFeed));
    await act(async () => {});

    const button = screen.getByRole('button', { name: 'Mark all read' });
    expect(button.textContent?.trim()).toBe('Mark all read');
  });

  it('keeps a notification age current on a page left open', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-19T09:00:10.000Z'));
    notifications = [
      { id: 'n1', kind: 'reminder', title: 'Pay rent', createdAt: '2026-11-19T09:00:00.000Z' },
    ];
    render(createElement(NotificationsFeed));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText('less than a minute ago')).toBeTruthy();

    await act(async () => vi.advanceTimersByTimeAsync(10 * 60_000));

    expect(screen.getByText('10 minutes ago')).toBeTruthy();
  });

  it('labels the section by a level-2 heading', async () => {
    render(createElement(NotificationsFeed));
    await act(async () => {});

    const heading = screen.getByRole('heading', { level: 2, name: 'Notifications' });
    expect(screen.getByRole('region', { name: 'Notifications' }).contains(heading)).toBe(true);
  });

  it('says when marking a notification read fails', async () => {
    notifications = [
      { id: 'n1', kind: 'reminder', title: 'Pay rent', createdAt: '2026-11-08T09:00:00.000Z' },
    ];
    markNotificationRead.mockRejectedValue(new DOMException('Quota', 'QuotaExceededError'));
    render(createElement(NotificationsFeed));
    await act(async () => {});

    await act(async () => screen.getByRole('button', { name: 'Mark as read: Pay rent' }).click());

    expect(screen.getByRole('alert').textContent).toBe('Could not mark "Pay rent" as read.');
  });

  it('says when marking every notification read fails', async () => {
    notifications = [
      { id: 'n1', kind: 'reminder', title: 'Pay rent', createdAt: '2026-11-08T09:00:00.000Z' },
    ];
    markAllNotificationsRead.mockRejectedValue(new DOMException('Quota', 'QuotaExceededError'));
    render(createElement(NotificationsFeed));
    await act(async () => {});

    await act(async () => screen.getByRole('button', { name: 'Mark all read' }).click());

    expect(screen.getByRole('alert').textContent).toBe(
      'Could not mark every notification as read.',
    );
  });

  it('keeps keyboard focus in the feed when a notification is marked read', async () => {
    notifications = [
      { id: 'n1', kind: 'reminder', title: 'Pay rent', createdAt: '2026-11-08T09:00:00.000Z' },
      { id: 'n2', kind: 'capture', title: 'Call Dana', createdAt: '2026-11-08T08:00:00.000Z' },
    ];
    markNotificationRead.mockImplementation(async (id: string) => {
      notifications = notifications.filter((n) => n.id !== id);
    });
    render(createElement(NotificationsFeed));
    await act(async () => {});
    const first = screen.getByRole('button', { name: 'Mark as read: Pay rent' });
    first.focus();

    await act(async () => first.click());
    await act(async () => refresh());

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Mark as read: Call Dana' }),
    );
  });

  it('focuses the feed once marking all read empties it', async () => {
    notifications = [
      { id: 'n1', kind: 'reminder', title: 'Pay rent', createdAt: '2026-11-08T09:00:00.000Z' },
    ];
    markAllNotificationsRead.mockImplementation(async () => {
      notifications = [];
    });
    render(createElement(NotificationsFeed));
    await act(async () => {});
    const button = screen.getByRole('button', { name: 'Mark all read' });
    button.focus();

    await act(async () => button.click());
    await act(async () => refresh());

    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Notifications' }));
  });
});
