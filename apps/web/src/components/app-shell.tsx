'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect } from 'react';
import { modalDialogOpen, useHotkeys } from '@/lib/hotkeys';
import { modalLayerOpen } from '@/lib/modal-layer';
import { useAppStore } from '@/lib/app-store';
import { ensureOrgSetup } from '@/lib/org-setup';
import { CommandPalette } from './command-palette';
import { HelpOverlay } from './help-overlay';
import { TaskEditDrawer } from './task-edit-drawer';
import { WorkLoggerDialog } from './work-logger-dialog';
import { FocusMode } from './focus-mode';
import { ReminderTicker } from './reminder-ticker';
import { SyncBoot } from './sync-boot';
import { AppBadgeSync } from './app-badge-sync';
import { DailyReviewDialog } from './daily-review';

export function AppShell() {
  const router = useRouter();
  const togglePalette = useAppStore((s) => s.togglePalette);
  const toggleHelp = useAppStore((s) => s.toggleHelp);
  const openWorkLogger = useAppStore((s) => s.openWorkLogger);
  const openFocus = useAppStore((s) => s.openFocus);
  const closeAll = useCallback(() => {
    const s = useAppStore.getState();
    s.closePalette();
    s.closeHelp();
    s.closeEdit();
    s.closeQuickAdd();
    s.closeWorkLogger();
    s.closeFocus();
    s.closeReview();
  }, []);
  const focusCapture = useCallback(() => {
    const input = document.querySelector<HTMLInputElement>('[data-quick-task-input]');
    if (input?.offsetParent) {
      input.focus();
      return;
    }
    openWorkLogger('task');
  }, [openWorkLogger]);

  useEffect(() => {
    router.prefetch('/dashboard');
    router.prefetch('/tasks');
    router.prefetch('/projects');
    router.prefetch('/calendar');
    router.prefetch('/inbox');
    router.prefetch('/notepad');
    router.prefetch('/kanban');
    router.prefetch('/power-dialer');
    router.prefetch('/settings');
  }, [router]);

  // One-time org lane setup: seed the default org and move the known LSG
  // projects into it. Idempotent; no-op on devices with nothing to migrate.
  useEffect(() => {
    void ensureOrgSetup();
  }, []);

  useHotkeys([
    { combo: 'mod+k', handler: togglePalette },
    {
      combo: '?',
      handler: toggleHelp,
      // Over its own dialog, `?` still closes the help it opened.
      overModal: true,
      when: () => useAppStore.getState().helpOpen || !modalDialogOpen(),
    },
    { combo: 'g then a', handler: () => openWorkLogger('task') },
    { combo: 'q', handler: focusCapture },
    { combo: 'g then h', handler: () => router.push('/dashboard') },
    { combo: 'g then t', handler: () => router.push('/tasks') },
    { combo: 'g then p', handler: () => router.push('/projects') },
    { combo: 'g then c', handler: () => router.push('/calendar') },
    { combo: 'g then i', handler: () => router.push('/inbox') },
    { combo: 'g then k', handler: () => router.push('/kanban') },
    { combo: 'g then l', handler: () => router.push('/power-dialer') },
    { combo: 'g then n', handler: () => router.push('/notepad') },
    { combo: 'g then s', handler: () => router.push('/settings') },
    { combo: 'f', handler: openFocus },
    {
      combo: 'escape',
      handler: closeAll,
      overModal: true,
      // An open overlay handles Escape itself, and may have a reason to stay:
      // the work logger waits for a running save, and focus mode holds a
      // session it could not save. Closing everything here overrode both. This
      // is left for what has no handler, such as the logger while it loads.
      when: () => !modalLayerOpen(),
    },
  ]);

  return (
    <>
      <CommandPalette />
      <HelpOverlay />
      <TaskEditDrawer />
      <WorkLoggerDialog />
      <FocusMode />
      <ReminderTicker />
      <SyncBoot />
      <AppBadgeSync />
      <DailyReviewDialog />
    </>
  );
}
