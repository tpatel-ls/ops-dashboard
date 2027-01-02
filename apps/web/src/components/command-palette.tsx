'use client';

import { Command } from 'cmdk';

import { useLiveQuery } from 'dexie-react-hooks';
import Fuse from 'fuse.js';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import {
  BookOpen,
  Boxes,
  Calendar,
  CalendarDays,
  CalendarRange,
  Check,
  Download,
  Flame,
  FolderKanban,
  Hash,
  Inbox,
  KanbanSquare,
  LayoutDashboard,
  ListTodo,
  MonitorSmartphone,
  MoonStar,
  NotebookPen,
  PenLine,
  PhoneCall,
  Plus,
  Repeat,
  Search,
  Settings as SettingsIcon,
  Sparkles,
  Users,
  Utensils,
  Video,
  X,
} from 'lucide-react';
import { getDb, PERSONAL_COLOR, todayIso } from '@ops-dashboard/core';
import type { OrgContext } from '@ops-dashboard/core';
import { useAppStore } from '@/lib/app-store';
import { wrapTabFocus } from '@/lib/focus-trap';
import { useModalLayer } from '@/lib/modal-layer';
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock';
import { taskDueOrScheduledDay } from '@/lib/task-dates';
import { useInstallPrompt } from '@/lib/use-install-prompt';
import { useOrgStore } from '@/lib/org-store';
import { taskDateLabel, taskSearchStatus } from '@/lib/task-presentation';
import { addTask } from '@/lib/tasks';
import { destinationOrgId, resolveWorkDestination } from '@/lib/work-logger';
import { safeTaskTags } from '@/lib/task-query';
import { useActiveOrgs } from './org-switcher';
import { isComposingKeyEvent } from '@/lib/hotkeys';
import { matchesPaletteEntry, orderTaskMatches } from '@/lib/palette-match';
import { saveErrorMessage } from '@/lib/save-error';

const NAV = [
  { id: 'nav-dashboard', label: 'Today', href: '/dashboard', icon: LayoutDashboard, hint: 'g h' },
  { id: 'nav-tasks', label: 'Tasks', href: '/tasks', icon: ListTodo, hint: 'g t' },
  { id: 'nav-projects', label: 'Projects', href: '/projects', icon: FolderKanban, hint: 'g p' },
  { id: 'nav-calendar', label: 'Calendar', href: '/calendar', icon: Calendar, hint: 'g c' },
  // No hint: there is no `g w` / `g m` chord. The app registers g then
  // a/h/t/p/c/i/k/l/n/s and nothing else, and neither the `?` overlay nor
  // docs/keyboard-shortcuts.md lists these two.
  { id: 'nav-week', label: 'Week', href: '/week', icon: CalendarRange },
  { id: 'nav-month', label: 'Month', href: '/month', icon: CalendarDays },
  { id: 'nav-inbox', label: 'Inbox', href: '/inbox', icon: Inbox, hint: 'g i' },
  { id: 'nav-kanban', label: 'Board', href: '/kanban', icon: KanbanSquare, hint: 'g k' },
  {
    id: 'nav-power-dialer',
    label: 'Power Dialer',
    href: '/power-dialer',
    icon: PhoneCall,
    hint: 'g l',
  },
  { id: 'nav-notepad', label: 'Notepad', href: '/notepad', icon: NotebookPen, hint: 'g n' },
  { id: 'nav-settings', label: 'Settings', href: '/settings', icon: SettingsIcon, hint: 'g s' },
];

/**
 * Pages the sidebar leaves out to stay short. The palette left them out too,
 * so reaching one mostly meant typing its address. They are listed once
 * something is typed, and `terms` holds other words for what a page keeps.
 */
export const MORE_PAGES = [
  {
    id: 'nav-library',
    label: 'Library',
    href: '/library',
    icon: BookOpen,
    terms: ['journal', 'notes', 'quotes', 'books', 'reading'],
  },
  { id: 'nav-people', label: 'People', href: '/people', icon: Users, terms: ['contacts'] },
  { id: 'nav-content', label: 'Content', href: '/content', icon: Video, terms: ['publishing'] },
  { id: 'nav-routines', label: 'Routines', href: '/routines', icon: Repeat, terms: ['habits'] },
  {
    id: 'nav-habits',
    label: 'Identity Calendar',
    href: '/habits',
    icon: Flame,
    terms: ['habits', 'streak', 'score', 'activity'],
  },
  {
    id: 'nav-food',
    label: 'Food',
    href: '/food',
    icon: Utensils,
    terms: ['meals', 'calories'],
  },
  {
    id: 'nav-whiteboards',
    label: 'Whiteboards',
    href: '/whiteboards',
    icon: PenLine,
    terms: ['canvas', 'drawing'],
  },
  { id: 'nav-domains', label: 'Domains', href: '/domains', icon: Boxes, terms: ['areas'] },
  { id: 'nav-tags', label: 'Tags', href: '/tags', icon: Hash, terms: [] },
  {
    id: 'nav-devices',
    label: 'Devices',
    href: '/devices',
    icon: MonitorSmartphone,
    terms: ['phone', 'watch', 'tablet'],
  },
  { id: 'nav-ask', label: 'Ask', href: '/ask', icon: Sparkles, terms: ['chat', 'assistant'] },
];

const INSTALL_TERMS = ['Install Taskify on this device', 'download', 'app', 'device'];
const REVIEW_TERMS = ['Review today', 'daily', 'review', 'roll forward'];
const CONTEXT_TERMS = ['switch', 'context'];

export function CommandPalette() {
  const open = useAppStore((s) => s.paletteOpen);
  const close = useAppStore((s) => s.closePalette);
  const openEdit = useAppStore((s) => s.openEdit);
  const openReview = useAppStore((s) => s.openReview);
  const ctx = useOrgStore((s) => s.ctx);
  const setCtx = useOrgStore((s) => s.setCtx);
  const orgs = useActiveOrgs();
  const router = useRouter();
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [query, setQuery] = useState('');
  const [adding, startAdd] = useTransition();
  const [addError, setAddError] = useState<string | null>(null);
  const today = todayIso();
  const { canPrompt: canInstall, prompt: promptInstall } = useInstallPrompt();

  useBodyScrollLock(open);
  const isTopLayer = useModalLayer(open);

  // The palette autofocuses its search input, and the global `escape` hotkey is
  // deliberately skipped while a text field has focus, so nothing was left to
  // dismiss the palette from the keyboard. Every other overlay in the app owns
  // its own Escape listener for the same reason.
  //
  // Tab is handled here too: the palette sets `aria-modal="true"`, but without
  // a trap Tab walked straight out of it into the page behind, which is still
  // fully tabbable. cmdk only binds the arrow keys, so nothing else contained
  // it.
  // Closing the palette must also hand focus back where it came from. cmdk
  // autofocuses the search input on open, so without this the control the user
  // was on is never restored and focus falls to `<body>`: the next Tab starts
  // over at the top of the page. The app's seven other modal overlays all
  // restore focus on close; the palette was the one that did not.
  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    function onKeyDown(event: KeyboardEvent) {
      if (isComposingKeyEvent(event) || !isTopLayer(event)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }
      wrapTabFocus(event, dialogRef.current);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus();
      // Every way out (Escape, the close button, the backdrop, a chosen
      // entry, the shortcut toggle) starts the next open fresh. Clearing only
      // in some of them left the close button reopening on the old query and
      // Escape reopening on a stale "Could not add" alert.
      setQuery('');
      setAddError(null);
    };
  }, [close, isTopLayer, open]);

  const lanes: { ctx: OrgContext; label: string; color: string }[] = [
    { ctx: 'all', label: 'All work', color: 'var(--primary)' },
    ...(orgs ?? []).map((o) => ({ ctx: o.id as OrgContext, label: o.name, color: o.color })),
    { ctx: 'personal', label: 'Personal', color: PERSONAL_COLOR },
  ];

  const tasks = useLiveQuery(async () => {
    const db = getDb();
    const all = await db.tasks.toArray();
    return all.filter((t) => !t.deletedAt);
  });

  const fuse = useMemo(() => {
    if (!tasks) return null;
    return new Fuse(tasks, {
      keys: [
        { name: 'title', weight: 0.7 },
        { name: 'notes', weight: 0.2 },
        { name: 'tags', weight: 0.1 },
      ],
      threshold: 0.4,
      ignoreLocation: true,
      includeScore: true,
    });
  }, [tasks]);

  const showInstall = canInstall && matchesPaletteEntry(query, INSTALL_TERMS);
  const showReview = matchesPaletteEntry(query, REVIEW_TERMS);
  const visibleLanes = lanes.filter((lane) =>
    matchesPaletteEntry(query, [`Switch to ${lane.label}`, ...CONTEXT_TERMS]),
  );
  const visibleNav = [
    ...NAV.filter((n) => matchesPaletteEntry(query, [n.label])),
    ...(query.trim()
      ? MORE_PAGES.filter((n) => matchesPaletteEntry(query, [n.label, ...n.terms]))
      : []),
  ];

  const results = query && fuse ? orderTaskMatches(fuse.search(query)).slice(0, 8) : [];

  // Where a created task goes. The chip on the Create row used to name the
  // current lane instead, so under All work it said "All work" while the task
  // was saved to Personal.
  const destination = resolveWorkDestination(
    ctx,
    null,
    (orgs ?? []).map((organization) => organization.id),
  );
  const destinationLabel =
    destination === 'personal'
      ? 'Personal'
      : (orgs?.find((organization) => organization.id === destination)?.name ?? 'Personal');
  // Under an organization lane, the destination is only known once the orgs
  // have loaded: before that the lane is not in the (empty) list, so the
  // destination fell back to Personal and Enter saved an org task there.
  const destinationPending = orgs === undefined && ctx !== 'all' && ctx !== 'personal';

  function handleCreateTask() {
    const text = query.trim();
    if (!text || destinationPending) return;
    startAdd(async () => {
      const orgId = destinationOrgId(destination);
      setAddError(null);
      // A title over 500 characters is rejected. Thrown from a transition, that
      // reached the error boundary and replaced the whole page.
      try {
        await addTask(text, orgId ? { orgId } : {});
      } catch (err) {
        setAddError(saveErrorMessage('Could not add this task. Your text is still here.', err));
        return;
      }
      close();
    });
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-3 pt-3 backdrop-blur-sm sm:px-4 sm:pt-[12vh]"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="command-surface w-full max-w-2xl overflow-hidden rounded-xl"
      >
        <Command label="Command palette" shouldFilter={false} className="flex flex-col">
          <div className="border-hairline border-b px-4 py-3">
            <div className="mb-2 flex items-center justify-between gap-3">
              <span className="text-subtle-foreground font-mono text-[10px] uppercase">
                Search and capture
              </span>
              <button
                type="button"
                onClick={close}
                aria-label="Close command palette"
                title="Close"
                className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex size-9 items-center justify-center rounded-md"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
            <div className="bg-bg-sunken flex min-h-12 items-center gap-2 rounded-lg border px-3 py-2">
              <Search className="text-primary size-4" aria-hidden />
              <Command.Input
                value={query}
                onValueChange={setQuery}
                placeholder="Find tasks, switch workspace, or add a task..."
                className="text-foreground placeholder:text-subtle-foreground flex-1 bg-transparent text-sm outline-none"
                autoFocus
              />
            </div>
            {addError ? (
              <p role="alert" className="text-destructive mt-2 text-xs">
                {addError}
              </p>
            ) : null}
          </div>
          <Command.List className="max-h-[calc(100dvh-6rem)] scrollbar-thin overflow-y-auto p-2 sm:max-h-[60vh]">
            <Command.Empty className="text-muted-foreground px-3 py-6 text-center text-xs">
              {query.trim()
                ? 'No existing tasks match. Create this as a new task above.'
                : 'Start typing to find a task, change workspace, or capture work.'}
            </Command.Empty>

            {/* Prominent task action, always visible when there is text. */}
            {query.trim() ? (
              <Command.Group
                heading="Create"
                className="text-subtle-foreground text-[10px] uppercase"
              >
                <Command.Item
                  value="create-task"
                  keywords={[query]}
                  onSelect={handleCreateTask}
                  disabled={adding || destinationPending}
                  className="group text-foreground data-[selected=true]:bg-primary-soft data-[selected=true]:text-foreground flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-sm"
                >
                  <span className="bg-primary text-primary-foreground flex size-5 shrink-0 items-center justify-center rounded-md">
                    <Plus className="size-3" aria-hidden />
                  </span>
                  <span className="flex-1 truncate">
                    {adding ? (
                      'Adding task...'
                    ) : (
                      <>
                        <span className="text-muted-foreground">Create task </span>
                        <span className="font-medium">&ldquo;{query}&rdquo;</span>
                      </>
                    )}
                  </span>
                  <span className="bg-bg-sunken text-subtle-foreground hidden max-w-24 truncate rounded-md px-1.5 py-1 text-[10px] sm:inline">
                    {destinationPending ? 'Loading...' : destinationLabel}
                  </span>
                  <span className="text-subtle-foreground font-mono text-[10px]">Enter</span>
                </Command.Item>
              </Command.Group>
            ) : null}

            {results.length > 0 ? (
              <Command.Group
                heading="Tasks"
                className="text-subtle-foreground mt-2 text-[10px] uppercase"
              >
                {results.map((t) => {
                  const tags = safeTaskTags(t.tags);
                  const dateValue = taskDueOrScheduledDay(t);
                  const status = taskSearchStatus(t.status);
                  const dateLabel = dateValue
                    ? taskDateLabel(dateValue, today, status.closed)
                    : null;
                  return (
                    <Command.Item
                      key={t.id}
                      value={`task-${t.id}`}
                      onSelect={() => {
                        openEdit(t.id);
                        close();
                      }}
                      className="group text-foreground data-[selected=true]:bg-accent flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm"
                    >
                      <span
                        className={
                          t.status === 'done'
                            ? 'bg-success size-1.5 rounded-full'
                            : t.status === 'archived'
                              ? 'bg-subtle-foreground size-1.5 rounded-full'
                              : 'bg-primary size-1.5 rounded-full'
                        }
                        aria-hidden
                      />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate">{t.title}</span>
                        <span className="text-subtle-foreground text-[10px] normal-case">
                          {status.label}
                          {dateLabel ? ` · ${dateLabel}` : ''}
                        </span>
                      </span>
                      {tags.length ? (
                        <span className="text-subtle-foreground max-w-24 truncate font-mono text-[10px]">
                          #{tags[0]}
                        </span>
                      ) : null}
                    </Command.Item>
                  );
                })}
              </Command.Group>
            ) : null}

            {showInstall || showReview ? (
              <Command.Group
                heading="Actions"
                className="text-subtle-foreground mt-2 text-[10px] uppercase"
              >
                {showInstall ? (
                  <Command.Item
                    value="install-taskify"
                    onSelect={() => {
                      void promptInstall();
                      close();
                    }}
                    className="group text-muted-foreground data-[selected=true]:bg-accent data-[selected=true]:text-foreground flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm"
                  >
                    <Download className="size-4" aria-hidden />
                    <span>Install Taskify on this device</span>
                  </Command.Item>
                ) : null}
                {showReview ? (
                  <Command.Item
                    value="review-today"
                    onSelect={() => {
                      close();
                      openReview();
                    }}
                    className="group text-muted-foreground data-[selected=true]:bg-accent data-[selected=true]:text-foreground flex min-h-10 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm"
                  >
                    <MoonStar className="size-4" aria-hidden />
                    <span>Review today</span>
                  </Command.Item>
                ) : null}
              </Command.Group>
            ) : null}

            {visibleLanes.length > 0 ? (
              <Command.Group
                heading="Context"
                className="text-subtle-foreground mt-2 text-[10px] uppercase"
              >
                {visibleLanes.map((lane) => (
                  <Command.Item
                    key={`ctx-${lane.ctx}`}
                    value={`ctx-${lane.ctx}`}
                    onSelect={() => {
                      setCtx(lane.ctx);
                      close();
                    }}
                    className="group text-muted-foreground data-[selected=true]:bg-accent data-[selected=true]:text-foreground flex min-h-10 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm"
                  >
                    <span
                      className="size-2.5 rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.15)]"
                      style={{ background: lane.color }}
                      aria-hidden
                    />
                    <span>Switch to {lane.label}</span>
                    {ctx === lane.ctx ? (
                      <span className="text-primary ml-auto inline-flex items-center gap-1 text-[10px] font-medium">
                        Current
                        <Check className="size-3.5" aria-hidden />
                      </span>
                    ) : null}
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            {visibleNav.length > 0 ? (
              <Command.Group
                heading="Jump"
                className="text-subtle-foreground mt-2 text-[10px] uppercase"
              >
                {visibleNav.map((n) => {
                  const Icon = n.icon;
                  return (
                    <Command.Item
                      key={n.id}
                      value={n.id}
                      onSelect={() => {
                        router.push(n.href);
                        close();
                      }}
                      className="group text-muted-foreground data-[selected=true]:bg-accent data-[selected=true]:text-foreground flex min-h-10 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm"
                    >
                      <Icon className="size-4" aria-hidden />
                      <span>{n.label}</span>
                      {'hint' in n && n.hint ? (
                        <span className="text-subtle-foreground ml-auto font-mono text-[10px]">
                          {n.hint}
                        </span>
                      ) : null}
                    </Command.Item>
                  );
                })}
              </Command.Group>
            ) : null}
          </Command.List>
        </Command>
      </div>
    </div>
  );
}
