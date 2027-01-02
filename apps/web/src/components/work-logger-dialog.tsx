'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { addDays } from 'date-fns';
import {
  Check,
  ChevronDown,
  FolderKanban,
  Loader2,
  Mic,
  MicOff,
  Plus,
  SlidersHorizontal,
  Timer,
  X,
} from 'lucide-react';
import { getDb, isoDay, PERSONAL_COLOR } from '@ops-dashboard/core';
import type { Organization, Priority, Project, ProjectKind } from '@ops-dashboard/core';
import { cn } from '@ops-dashboard/ui';
import { useAppStore, type WorkLoggerMode } from '@/lib/app-store';
import { wrapTabFocus } from '@/lib/focus-trap';
import { useModalLayer } from '@/lib/modal-layer';
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock';
import { useOrgStore } from '@/lib/org-store';
import { useSyncStatus } from '@/lib/sync/status';
import { appendTranscript, useVoiceInput } from '@/lib/use-voice-input';
import { addTask } from '@/lib/tasks';
import { createProject } from '@/lib/projects';
import { createOrganization, nextOrgColor } from '@/lib/organizations';
import { logWork } from '@/lib/worklogs';
import {
  LAST_TASK_DESTINATION_KEY,
  LAST_TASK_PROJECT_KEY,
  resolveRecentProject,
  taskScheduleLabel,
  type TaskSchedule,
} from '@/lib/task-capture';
import {
  destinationOrgId,
  destinationForProject,
  projectsForDestination,
  resolveWorkDestination,
  syncSaveMessage,
  validWorkMinutes,
  type WorkDestination,
} from '@/lib/work-logger';
import { compareOrganizations } from '@/lib/org-lanes';
import { readLocalStorage, removeLocalStorage, writeLocalStorage } from '@/lib/browser-storage';
import { isComposingKeyEvent } from '@/lib/hotkeys';
import { PRIORITY_LABELS } from '@/lib/priority-label';
import { saveErrorMessage } from '@/lib/save-error';
import { LoadingStatus } from './loading-status';

const MODE_META: Array<{
  id: WorkLoggerMode;
  label: string;
  icon: typeof Check;
}> = [
  { id: 'task', label: 'Task', icon: Check },
  { id: 'project', label: 'Project', icon: FolderKanban },
  { id: 'progress', label: 'Progress', icon: Timer },
];

function readLastDestination(): WorkDestination | null {
  return readLocalStorage(LAST_TASK_DESTINATION_KEY);
}

function readLastProjectId(): string | null {
  return readLocalStorage(LAST_TASK_PROJECT_KEY);
}

function rememberDestination(destination: WorkDestination): void {
  writeLocalStorage(LAST_TASK_DESTINATION_KEY, destination);
}

function localDate(offsetDays = 0): string {
  return isoDay(addDays(new Date(), offsetDays));
}

function destinationName(destination: WorkDestination, orgs: Organization[]): string {
  if (destination === 'personal') return 'Personal';
  return orgs.find((org) => org.id === destination)?.name ?? 'Personal';
}

export function WorkLoggerDialog() {
  const open = useAppStore((state) => state.workLoggerOpen);
  const launchMode = useAppStore((state) => state.workLoggerMode);
  const launchProjectId = useAppStore((state) => state.workLoggerProjectId);
  const close = useAppStore((state) => state.closeWorkLogger);
  const ctx = useOrgStore((state) => state.ctx);

  const data = useLiveQuery(async () => {
    const db = getDb();
    const [organizations, projects] = await Promise.all([
      db.organizations.toArray(),
      db.projects.toArray(),
    ]);
    return {
      organizations: organizations
        .filter((org) => !org.deletedAt && !org.archivedAt)
        .sort(compareOrganizations),
      projects: projects.filter(
        (project) =>
          !project.deletedAt &&
          !project.archivedAt &&
          project.status !== 'done' &&
          project.status !== 'archived',
      ),
    };
  });

  if (!open) return null;

  if (!data) {
    return (
      <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/55 sm:items-center sm:p-4">
        <div
          className="surface work-logger-panel flex h-40 w-full items-center justify-center"
          style={{ maxWidth: 680 }}
        >
          <LoadingStatus label="Loading logger">
            <Loader2 className="text-primary size-5 animate-spin" />
          </LoadingStatus>
        </div>
      </div>
    );
  }

  const launchProject = launchProjectId
    ? data.projects.find((project) => project.id === launchProjectId)
    : undefined;
  const initialDestination = launchProject
    ? destinationForProject(launchProject)
    : resolveWorkDestination(
        ctx,
        readLastDestination(),
        data.organizations.map((org) => org.id),
      );
  const initialProject =
    launchProject ?? resolveRecentProject(data.projects, initialDestination, readLastProjectId());

  return (
    <WorkLoggerPanel
      // Key on what opened the logger, not on the preselected project. That is
      // recomputed from the last-used destination on every live-query update, so
      // adding an organization (or a sync, after switching destination) changed
      // the key and remounted the panel, discarding everything typed so far.
      key={`${launchMode}:${launchProjectId ?? 'none'}`}
      launchMode={launchMode}
      launchProjectId={initialProject?.id ?? null}
      initialDestination={initialDestination}
      organizations={data.organizations}
      projects={data.projects}
      onClose={close}
    />
  );
}

function WorkLoggerPanel({
  launchMode,
  launchProjectId,
  initialDestination,
  organizations,
  projects,
  onClose,
}: {
  launchMode: WorkLoggerMode;
  launchProjectId: string | null;
  initialDestination: WorkDestination;
  organizations: Organization[];
  projects: Project[];
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [mode, setMode] = useState<WorkLoggerMode>(launchMode);
  const [destination, setDestination] = useState<WorkDestination>(initialDestination);
  const [projectId, setProjectId] = useState(launchProjectId ?? '');
  const [taskTitle, setTaskTitle] = useState('');
  const [schedule, setSchedule] = useState<TaskSchedule>('inbox');
  const [scheduledDate, setScheduledDate] = useState(localDate());
  const [priority, setPriority] = useState<Priority>(0);
  const [taskDetailsOpen, setTaskDetailsOpen] = useState(false);
  const [projectName, setProjectName] = useState('');
  const [projectKind, setProjectKind] = useState<ProjectKind>('project');
  const [projectDueDate, setProjectDueDate] = useState('');
  const [projectDescription, setProjectDescription] = useState('');
  const [minutes, setMinutes] = useState(30);
  const [progressNote, setProgressNote] = useState('');
  const [creatingOrg, setCreatingOrg] = useState(false);
  const addOrgToggleRef = useRef<HTMLButtonElement>(null);
  const [newOrgName, setNewOrgName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const syncState = useSyncStatus((state) => state.state);
  const syncPending = useSyncStatus((state) => state.pending);

  const filteredProjects = useMemo(
    () => projectsForDestination(projects, destination),
    [projects, destination],
  );
  const selectedProject = filteredProjects.find((project) => project.id === projectId);
  const selectedDestinationName = destinationName(destination, organizations);

  useBodyScrollLock();
  const isTopLayer = useModalLayer();

  // The close button and the backdrop wait for a running save, but Escape
  // closed the dialog under it, so a save that then failed took the entry with
  // it and its error was never seen.
  const savingRef = useRef(false);
  useEffect(() => {
    savingRef.current = saving;
  }, [saving]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const initialFocus = panel.querySelector<HTMLElement>('[data-autofocus]');
    initialFocus?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (isComposingKeyEvent(event) || !isTopLayer(event)) return;
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        panelRef.current?.querySelector<HTMLFormElement>('#work-logger-form')?.requestSubmit();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!savingRef.current) onClose();
        return;
      }
      wrapTabFocus(event, panel);
    }

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
      previousFocusRef.current?.focus();
    };
  }, [isTopLayer, onClose]);

  function chooseDestination(next: WorkDestination) {
    setDestination(next);
    setProjectId('');
    setError(null);
    rememberDestination(next);
  }

  async function addOrganization() {
    const name = newOrgName.trim();
    // The Create button is disabled while saving, but Enter in the name field
    // is not. createOrganization checks for a duplicate name before it writes,
    // outside a transaction, so a second Enter during the first save created
    // the same organization twice.
    if (!name || saving) return;
    setSaving(true);
    setError(null);
    try {
      const organization = await createOrganization({
        name,
        color: nextOrgColor(organizations.length),
      });
      chooseDestination(organization.id);
      setNewOrgName('');
      setCreatingOrg(false);
    } catch (err) {
      setError(
        saveErrorMessage(
          'Could not create the organization. Your other entries are unchanged.',
          err,
        ),
      );
    } finally {
      setSaving(false);
    }
  }

  function scheduledFor(): string | undefined {
    if (schedule === 'today') return localDate();
    if (schedule === 'tomorrow') return localDate(1);
    if (schedule === 'date') return scheduledDate || undefined;
    return undefined;
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving || savedMessage) return;
    setError(null);

    if (mode === 'task' && !taskTitle.trim()) {
      setError('Enter a task before saving.');
      return;
    }
    if (mode === 'project' && !projectName.trim()) {
      setError('Enter a project name before saving.');
      return;
    }
    if (mode === 'progress' && !selectedProject) {
      setError('Choose a project before logging progress.');
      return;
    }
    if (mode === 'progress' && !validWorkMinutes(minutes)) {
      setError('Enter whole minutes between 1 and 1440.');
      return;
    }

    setSaving(true);
    try {
      const orgId = destinationOrgId(destination);
      if (mode === 'task') {
        await addTask(taskTitle.trim(), {
          // "Normal" is the picker's default, so sending it replaced the
          // priority marks typed in the title: "Fix bug !!" saved as normal
          // with its marks removed. Only a picked priority overrides them.
          ...(priority > 0 ? { priority } : {}),
          ...(scheduledFor() ? { scheduledFor: scheduledFor() } : {}),
          ...(selectedProject
            ? {
                projectId: selectedProject.id,
                ...(selectedProject.domainId ? { domainId: selectedProject.domainId } : {}),
                ...(selectedProject.orgId ? { orgId: selectedProject.orgId } : {}),
              }
            : orgId
              ? { orgId }
              : {}),
        });
        rememberDestination(destination);
        if (selectedProject) {
          writeLocalStorage(LAST_TASK_PROJECT_KEY, selectedProject.id);
        } else {
          removeLocalStorage(LAST_TASK_PROJECT_KEY);
        }
      } else if (mode === 'project') {
        await createProject(projectName.trim(), {
          kind: projectKind,
          ...(orgId ? { orgId } : {}),
          ...(projectDueDate ? { dueDate: projectDueDate } : {}),
          ...(projectDescription.trim() ? { description: projectDescription.trim() } : {}),
        });
      } else if (selectedProject) {
        await logWork(selectedProject.id, minutes, progressNote.trim() || undefined);
      }

      const message = syncSaveMessage(syncState, syncPending + 1);
      setSavedMessage(message);
      closeTimerRef.current = window.setTimeout(onClose, 950);
    } catch (err) {
      setError(saveErrorMessage(`Could not save this ${mode}. Your entry is still here.`, err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/65 backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="work-logger-title"
        className="surface work-logger-panel flex max-h-[calc(100dvh-0.25rem)] w-full flex-col overflow-hidden sm:max-h-[calc(100dvh-2rem)]"
        style={{ maxWidth: 680 }}
      >
        <div
          className="bg-border-strong mx-auto mt-2 h-1 w-10 rounded-full sm:hidden"
          aria-hidden
        />
        <header className="hairline flex items-center justify-between gap-3 border-b px-4 pt-2 pb-3 sm:px-5 sm:pt-3">
          <div className="min-w-0">
            <p className="text-primary font-mono text-[10px] uppercase">
              {selectedDestinationName}
            </p>
            <h2 id="work-logger-title" className="truncate text-base font-semibold">
              {mode === 'task'
                ? 'Add a task'
                : mode === 'project'
                  ? 'Create a project'
                  : 'Log progress'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close logger"
            title="Close"
            className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex size-11 shrink-0 items-center justify-center rounded-md transition-colors sm:size-9"
          >
            <X className="size-4" aria-hidden />
          </button>
        </header>

        <div className="min-h-0 flex-1 scrollbar-thin overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
          {launchMode !== 'task' ? (
            <div className="bg-bg-sunken grid grid-cols-3 gap-1 rounded-lg border p-1">
              {MODE_META.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={mode === id}
                  onClick={() => {
                    setMode(id);
                    setTaskDetailsOpen(false);
                    setError(null);
                  }}
                  className={cn(
                    'flex min-h-11 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors',
                    mode === id
                      ? 'bg-card text-foreground ring-primary/20 shadow-sm ring-1'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className={cn('size-3.5', mode === id && 'text-primary')} aria-hidden />
                  {label}
                </button>
              ))}
            </div>
          ) : null}

          {mode === 'task' ? (
            <TaskTitleField
              title={taskTitle}
              onTitleChange={setTaskTitle}
              invalid={Boolean(error)}
            />
          ) : null}

          {mode === 'task' ? (
            <div className="mt-3 flex flex-col gap-2">
              <div
                className="bg-bg-sunken grid grid-cols-3 gap-1 rounded-lg border p-1"
                role="group"
                aria-label="Quick schedule"
              >
                {(
                  [
                    ['inbox', 'Inbox'],
                    ['today', 'Today'],
                    ['tomorrow', 'Tomorrow'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={schedule === value}
                    onClick={() => setSchedule(value)}
                    className={cn(
                      'min-h-10 rounded-md px-2 text-xs font-medium transition-colors',
                      schedule === value
                        ? 'bg-card text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                aria-expanded={taskDetailsOpen}
                aria-controls="work-task-details"
                onClick={() => setTaskDetailsOpen((open) => !open)}
                className="bg-bg-sunken text-muted-foreground hover:text-foreground flex min-h-11 w-full items-center gap-2 rounded-lg border px-3 text-left text-xs"
              >
                <SlidersHorizontal className="size-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate">
                  {selectedProject?.name ?? selectedDestinationName} ·{' '}
                  {taskScheduleLabel(schedule, scheduledDate, localDate())}
                  {priority >= 2 ? ` · ${PRIORITY_LABELS[priority]}` : ''}
                </span>
                <span className="text-primary shrink-0 text-[11px] font-semibold">Change</span>
                <ChevronDown
                  className={cn(
                    'size-3.5 shrink-0 transition-transform',
                    taskDetailsOpen && 'rotate-180',
                  )}
                  aria-hidden
                />
              </button>
            </div>
          ) : null}

          {mode !== 'task' || taskDetailsOpen ? (
            <section
              id={mode === 'task' ? 'work-task-details' : undefined}
              className="mt-5"
              aria-labelledby="work-destination-label"
            >
              <div className="mb-2 flex items-center justify-between gap-3">
                <div>
                  <p id="work-destination-label" className="text-foreground text-xs font-medium">
                    Organization
                  </p>
                  <p className="text-subtle-foreground text-[11px]">
                    Selected: {selectedDestinationName}
                  </p>
                </div>
                <button
                  ref={addOrgToggleRef}
                  type="button"
                  onClick={() => setCreatingOrg((value) => !value)}
                  aria-expanded={creatingOrg}
                  aria-controls={creatingOrg ? 'work-new-org' : undefined}
                  className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-xs sm:min-h-8"
                >
                  <Plus className="size-3.5" aria-hidden />
                  Add org
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                {organizations.map((org) => (
                  <DestinationButton
                    key={org.id}
                    label={org.name}
                    color={org.color}
                    active={destination === org.id}
                    onClick={() => chooseDestination(org.id)}
                  />
                ))}
                <DestinationButton
                  label="Personal"
                  color={PERSONAL_COLOR}
                  active={destination === 'personal'}
                  onClick={() => chooseDestination('personal')}
                />
              </div>

              {creatingOrg ? (
                <div
                  id="work-new-org"
                  className="bg-bg-sunken mt-2 flex flex-col gap-2 rounded-lg border p-3 sm:flex-row"
                >
                  <label className="sr-only" htmlFor="new-org-name">
                    Organization name
                  </label>
                  <input
                    id="new-org-name"
                    value={newOrgName}
                    onChange={(event) => setNewOrgName(event.target.value)}
                    placeholder="Organization name"
                    // The field renders after every organization button, so
                    // without this, Add org left the keyboard user tabbing
                    // through the whole list to reach it.
                    autoFocus
                    aria-invalid={Boolean(error) || undefined}
                    aria-errormessage={error ? 'work-logger-error' : undefined}
                    className="input min-h-11 flex-1"
                    onKeyDown={(event) => {
                      if (isComposingKeyEvent(event)) return;
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void addOrganization();
                      } else if (event.key === 'Escape') {
                        // Close just this form and return to its toggle. The
                        // dialog closes on any Escape that reaches document,
                        // which dropped the task being logged as well.
                        event.stopPropagation();
                        setCreatingOrg(false);
                        addOrgToggleRef.current?.focus();
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => void addOrganization()}
                    disabled={saving || !newOrgName.trim()}
                    className="bg-foreground text-background min-h-11 rounded-md px-4 text-xs font-medium disabled:opacity-50"
                  >
                    Create org
                  </button>
                </div>
              ) : null}
            </section>
          ) : null}

          <form id="work-logger-form" onSubmit={save} className="mt-5 flex flex-col gap-4">
            {mode === 'task' && taskDetailsOpen ? (
              <TaskDetailsFields
                projectId={projectId}
                onProjectChange={setProjectId}
                projects={filteredProjects}
                schedule={schedule}
                onScheduleChange={setSchedule}
                scheduledDate={scheduledDate}
                onScheduledDateChange={setScheduledDate}
                priority={priority}
                onPriorityChange={setPriority}
              />
            ) : null}
            {mode === 'project' ? (
              <ProjectFields
                name={projectName}
                onNameChange={setProjectName}
                kind={projectKind}
                onKindChange={setProjectKind}
                dueDate={projectDueDate}
                onDueDateChange={setProjectDueDate}
                description={projectDescription}
                onDescriptionChange={setProjectDescription}
                invalid={Boolean(error)}
              />
            ) : null}
            {mode === 'progress' ? (
              <ProgressFields
                projectId={projectId}
                onProjectChange={setProjectId}
                projects={filteredProjects}
                minutes={minutes}
                onMinutesChange={setMinutes}
                note={progressNote}
                onNoteChange={setProgressNote}
                invalid={Boolean(error)}
              />
            ) : null}
          </form>
        </div>

        <footer className="hairline bg-card/92 border-t px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur sm:px-5 sm:pb-3">
          {error ? (
            <p id="work-logger-error" role="alert" className="text-destructive mb-2 text-xs">
              {error}
            </p>
          ) : null}
          {/* Mounted before any save, so the confirmation is announced: the
              visible message below only replaces the button once there is one,
              and a status region inserted with its text is often missed. */}
          <p role="status" className="sr-only">
            {savedMessage ?? ''}
          </p>
          {savedMessage ? (
            <div
              aria-hidden
              className="text-success flex min-h-11 items-center justify-center gap-2 text-sm font-medium"
            >
              <Check className="size-4" aria-hidden />
              {savedMessage}
            </div>
          ) : (
            <button
              type="submit"
              form="work-logger-form"
              disabled={saving}
              className="bg-primary text-primary-foreground flex min-h-12 w-full items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-opacity disabled:opacity-60"
            >
              {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              {mode === 'task'
                ? 'Add task'
                : mode === 'project'
                  ? 'Create project'
                  : 'Log progress'}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}

function DestinationButton({
  label,
  color,
  active,
  onClick,
}: {
  label: string;
  color: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'flex min-h-11 min-w-0 items-center gap-2 rounded-lg border px-3 text-left text-xs font-medium transition-colors sm:max-w-48',
        active
          ? 'border-primary/55 bg-primary/10 text-foreground'
          : 'bg-card text-muted-foreground hover:border-border-strong hover:text-foreground',
      )}
    >
      <span
        className="size-2.5 shrink-0 rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.18)]"
        style={{ background: color }}
        aria-hidden
      />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {active ? <Check className="text-primary size-3.5 shrink-0" aria-hidden /> : null}
    </button>
  );
}

function FieldLabel({ children, htmlFor }: { children: React.ReactNode; htmlFor: string }) {
  return (
    <label htmlFor={htmlFor} className="text-foreground text-xs font-medium">
      {children}
    </label>
  );
}

function TaskTitleField({
  title,
  onTitleChange,
  invalid,
}: {
  title: string;
  onTitleChange: (value: string) => void;
  invalid: boolean;
}) {
  const { available, listening, transcribing, error, toggle } = useVoiceInput({
    onTranscript: (text) => onTitleChange(appendTranscript(title, text)),
  });

  return (
    <div className="mt-5 flex flex-col gap-1.5">
      <FieldLabel htmlFor="work-task-title">Task</FieldLabel>
      <div className="relative">
        <input
          id="work-task-title"
          form="work-logger-form"
          data-autofocus
          value={title}
          onChange={(event) => onTitleChange(event.target.value)}
          placeholder="What needs to happen?"
          aria-invalid={invalid || undefined}
          aria-errormessage={invalid ? 'work-logger-error' : undefined}
          aria-describedby="work-task-shortcut"
          className={cn('input min-h-12 text-base', available && 'pr-14')}
          autoComplete="off"
        />
        {available ? (
          <button
            type="button"
            onClick={toggle}
            disabled={transcribing}
            aria-label={
              transcribing
                ? 'Transcribing voice task'
                : listening
                  ? 'Stop recording'
                  : 'Start voice task'
            }
            className={cn(
              'absolute top-1 right-1 inline-flex size-10 items-center justify-center rounded-lg transition-colors',
              listening
                ? 'bg-destructive text-destructive-foreground'
                : 'text-muted-foreground hover:bg-primary/10 hover:text-primary',
            )}
          >
            {transcribing ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : listening ? (
              <MicOff className="size-4" aria-hidden />
            ) : (
              <Mic className="size-4" aria-hidden />
            )}
          </button>
        ) : null}
      </div>
      <p id="work-task-shortcut" className="text-subtle-foreground text-[11px]">
        Type the task, or use the microphone. Press Enter to add.
      </p>
      {/* One region, mounted while idle, so starting to listen and moving on
          to the transcript are announced rather than inserted with the text. */}
      <p
        role="status"
        className={cn(
          'text-xs font-medium empty:sr-only',
          listening ? 'text-destructive' : 'text-primary',
        )}
      >
        {listening
          ? 'Listening... tap the microphone to stop.'
          : transcribing
            ? 'Transcribing...'
            : ''}
      </p>
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function TaskDetailsFields({
  projectId,
  onProjectChange,
  projects,
  schedule,
  onScheduleChange,
  scheduledDate,
  onScheduledDateChange,
  priority,
  onPriorityChange,
}: {
  projectId: string;
  onProjectChange: (value: string) => void;
  projects: Project[];
  schedule: TaskSchedule;
  onScheduleChange: (value: TaskSchedule) => void;
  scheduledDate: string;
  onScheduledDateChange: (value: string) => void;
  priority: Priority;
  onPriorityChange: (value: Priority) => void;
}) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="work-task-project">Project</FieldLabel>
          <select
            id="work-task-project"
            value={projectId}
            onChange={(event) => onProjectChange(event.target.value)}
            className="input min-h-11"
          >
            <option value="">No project</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="work-task-date">Schedule</FieldLabel>
          <select
            id="work-task-date"
            value={schedule}
            onChange={(event) => onScheduleChange(event.target.value as typeof schedule)}
            className="input min-h-11"
          >
            <option value="inbox">Inbox</option>
            <option value="today">Today</option>
            <option value="tomorrow">Tomorrow</option>
            <option value="date">Pick date</option>
          </select>
        </div>
      </div>
      {schedule === 'date' ? (
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="work-task-custom-date">Date</FieldLabel>
          <input
            id="work-task-custom-date"
            type="date"
            value={scheduledDate}
            onChange={(event) => onScheduledDateChange(event.target.value)}
            className="input min-h-11"
          />
        </div>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <span className="text-foreground text-xs font-medium">Priority</span>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              [0, 'Normal'],
              [2, PRIORITY_LABELS[2]],
              [3, PRIORITY_LABELS[3]],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={priority === value}
              onClick={() => onPriorityChange(value)}
              className={cn(
                'min-h-11 rounded-md border px-2 text-xs transition-colors',
                priority === value
                  ? 'border-primary/55 bg-primary/10 text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

function ProjectFields({
  name,
  onNameChange,
  kind,
  onKindChange,
  dueDate,
  onDueDateChange,
  description,
  onDescriptionChange,
  invalid,
}: {
  name: string;
  onNameChange: (value: string) => void;
  kind: ProjectKind;
  onKindChange: (value: ProjectKind) => void;
  dueDate: string;
  onDueDateChange: (value: string) => void;
  description: string;
  onDescriptionChange: (value: string) => void;
  invalid: boolean;
}) {
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor="work-project-name">Project name</FieldLabel>
        <input
          id="work-project-name"
          data-autofocus
          value={name}
          onChange={(event) => onNameChange(event.target.value)}
          placeholder="Name the outcome"
          aria-invalid={invalid || undefined}
          aria-errormessage={invalid ? 'work-logger-error' : undefined}
          className="input min-h-12 text-base"
          autoComplete="off"
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="work-project-kind">Type</FieldLabel>
          <select
            id="work-project-kind"
            value={kind}
            onChange={(event) => onKindChange(event.target.value as ProjectKind)}
            className="input min-h-11"
          >
            <option value="project">Project</option>
            <option value="area">Area</option>
            <option value="retainer">Retainer</option>
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="work-project-due">Due date</FieldLabel>
          <input
            id="work-project-due"
            type="date"
            value={dueDate}
            onChange={(event) => onDueDateChange(event.target.value)}
            className="input min-h-11"
          />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor="work-project-description">Description</FieldLabel>
        <textarea
          id="work-project-description"
          value={description}
          onChange={(event) => onDescriptionChange(event.target.value)}
          placeholder="Optional context or definition of done"
          rows={3}
          className="input resize-none"
        />
      </div>
    </>
  );
}

function ProgressFields({
  projectId,
  onProjectChange,
  projects,
  minutes,
  onMinutesChange,
  note,
  onNoteChange,
  invalid,
}: {
  projectId: string;
  onProjectChange: (value: string) => void;
  projects: Project[];
  minutes: number;
  onMinutesChange: (value: number) => void;
  note: string;
  onNoteChange: (value: string) => void;
  invalid: boolean;
}) {
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor="work-progress-project">Project</FieldLabel>
        <select
          id="work-progress-project"
          data-autofocus
          value={projectId}
          onChange={(event) => onProjectChange(event.target.value)}
          aria-invalid={invalid || undefined}
          aria-errormessage={invalid ? 'work-logger-error' : undefined}
          className="input min-h-12 text-base"
        >
          <option value="">Choose a project</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
        {projects.length === 0 ? (
          <p className="text-subtle-foreground text-[11px]">
            Create a project in this organization before logging progress.
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor="work-progress-minutes">Minutes</FieldLabel>
        <div className="grid grid-cols-4 gap-2">
          {[15, 30, 60].map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={minutes === value}
              onClick={() => onMinutesChange(value)}
              className={cn(
                'min-h-11 rounded-md border text-xs transition-colors',
                minutes === value
                  ? 'border-primary/55 bg-primary/10 text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {value}
            </button>
          ))}
          <input
            id="work-progress-minutes"
            type="number"
            min={1}
            max={1440}
            inputMode="numeric"
            value={Number.isNaN(minutes) ? '' : minutes}
            // A cleared field is NaN, not Number('') === 0, so it stays empty
            // while the user types and still fails validWorkMinutes on submit.
            onChange={(event) =>
              onMinutesChange(event.target.value === '' ? Number.NaN : Number(event.target.value))
            }
            aria-label="Custom minutes"
            aria-invalid={invalid || undefined}
            aria-errormessage={invalid ? 'work-logger-error' : undefined}
            className="input min-h-11 min-w-0 px-2 text-center"
          />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor="work-progress-note">Progress note</FieldLabel>
        <textarea
          id="work-progress-note"
          value={note}
          onChange={(event) => onNoteChange(event.target.value)}
          placeholder="What moved forward?"
          rows={3}
          className="input resize-none"
        />
      </div>
    </>
  );
}
