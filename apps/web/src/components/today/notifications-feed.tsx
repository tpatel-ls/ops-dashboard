'use client';

import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bell, Check, CheckCheck } from 'lucide-react';
import { getDb } from '@ops-dashboard/core';
import {
  compareNotificationRecency,
  markAllNotificationsRead,
  markNotificationRead,
  notificationAge,
} from '@/lib/feed';
import { cn } from '@ops-dashboard/ui';
import { saveErrorMessage } from '@/lib/save-error';
import { useNow } from '@/lib/use-now';
import { useRemovalFocus } from '@/lib/use-removal-focus';

const KIND_LABEL: Record<string, string> = {
  capture: 'capture',
  reminder: 'reminder',
  summary: 'summary',
  review: 'review',
  system: 'system',
};

export function NotificationsFeed() {
  const now = useNow();
  const feed = useLiveQuery(async () => {
    const all = await getDb().notifications.toArray();
    const unread = all.filter((n) => !n.deletedAt && !n.readAt).sort(compareNotificationRecency);
    // The header counts every unread notification; only the list is capped.
    return { items: unread.slice(0, 5), unreadCount: unread.length };
  });
  const notifications = feed?.items;
  // Both writes used to be fired and forgotten, so a failed one left the
  // notification in place with no word of why and an unhandled rejection.
  const [error, setError] = useState<string | null>(null);

  // Each read notification leaves the unread list, taking its focused button
  // with it, and Mark all read removes itself too.
  const { containerRef, remember, forget } = useRemovalFocus<HTMLElement>(notifications);

  async function run(trigger: HTMLElement, write: () => Promise<unknown>, failure: string) {
    setError(null);
    remember(trigger);
    try {
      await write();
    } catch (err) {
      forget();
      setError(saveErrorMessage(failure, err));
    }
  }

  return (
    <section
      ref={containerRef}
      id="notifications"
      tabIndex={-1}
      aria-labelledby="notifications-title"
      aria-busy={notifications === undefined}
      className="surface-flat scroll-mt-20"
    >
      <div className="hairline flex items-center gap-1.5 border-b px-4 py-2.5">
        <Bell className="text-primary size-3.5" aria-hidden />
        <h2
          id="notifications-title"
          className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase"
        >
          Notifications
        </h2>
        <span className="text-muted-foreground ml-auto font-mono text-[10px] tabular-nums">
          {feed === undefined ? 'Loading' : `${feed.unreadCount} unread`}
        </span>
        {notifications && notifications.length > 0 ? (
          <button
            type="button"
            onClick={(event) =>
              void run(
                event.currentTarget,
                markAllNotificationsRead,
                'Could not mark every notification as read.',
              )
            }
            className="text-muted-foreground hover:bg-accent hover:text-foreground ml-2 inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] transition-colors"
          >
            <CheckCheck className="size-3" aria-hidden />
            {/* The visible text is the name. An aria-label of "Mark all as
                read" did not contain the "All read" on screen, so a voice
                control user saying what they saw matched nothing. */}
            Mark all read
          </button>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="text-destructive border-b px-4 py-2 text-xs">
          {error}
        </p>
      ) : null}

      {notifications && notifications.length > 0 ? (
        <>
          <ul className="divide-border flex flex-col divide-y">
            {notifications.map((n) => (
              <li key={n.id} className="flex items-start gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    {/* Nothing opens a notification, so show all of it here. */}
                    <span className="min-w-0 text-[13px] leading-5 wrap-anywhere">{n.title}</span>
                    <span
                      className={cn(
                        'bg-bg-sunken text-muted-foreground shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] tracking-[0.1em] uppercase',
                      )}
                    >
                      {KIND_LABEL[n.kind] ?? n.kind}
                    </span>
                  </div>
                  {n.body && (
                    <p className="text-muted-foreground mt-0.5 text-[12px] wrap-anywhere whitespace-pre-wrap">
                      {n.body}
                    </p>
                  )}
                  <p className="text-subtle-foreground mt-0.5 font-mono text-[10px]">
                    {notificationAge(n.createdAt, now)}
                  </p>
                </div>
                <button
                  type="button"
                  data-removal-focus
                  onClick={(event) =>
                    void run(
                      event.currentTarget,
                      () => markNotificationRead(n.id),
                      `Could not mark "${n.title}" as read.`,
                    )
                  }
                  className="text-muted-foreground hover:bg-accent hover:text-foreground mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-md transition-colors"
                  aria-label={`Mark as read: ${n.title}`}
                >
                  <Check className="size-3.5" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          {feed && feed.unreadCount > notifications.length ? (
            <p className="text-muted-foreground border-t px-4 py-2.5 text-xs">
              And {feed.unreadCount - notifications.length} more unread notification
              {feed.unreadCount - notifications.length === 1 ? '' : 's'}.
            </p>
          ) : null}
        </>
      ) : (
        <p className="text-muted-foreground px-4 py-5 text-sm">
          {notifications === undefined ? 'Loading notifications.' : 'You are all caught up.'}
        </p>
      )}
    </section>
  );
}
