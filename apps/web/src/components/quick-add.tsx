'use client';

import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowUp, FolderKanban, Loader2, Mic, MicOff, X } from 'lucide-react';
import { getDb } from '@ops-dashboard/core';
import type { Project } from '@ops-dashboard/core';
import { cn } from '@ops-dashboard/ui';
import { addTask, addTaskToProject } from '@/lib/tasks';
import { hapticSuccess, hapticTap } from '@/lib/haptics';
import { appendTranscript, useVoiceInput } from '@/lib/use-voice-input';
import { useOrgStore } from '@/lib/org-store';
import { LAST_TASK_DESTINATION_KEY } from '@/lib/task-capture';
import { isActiveProject, matchesProjectName } from '@/lib/project-query';
import { readLocalStorage, writeLocalStorage } from '@/lib/browser-storage';
import {
  destinationOrgId,
  projectsForDestination,
  resolveWorkDestination,
  type WorkDestination,
} from '@/lib/work-logger';
import { compareOrganizations } from '@/lib/org-lanes';
import { saveErrorMessage } from '@/lib/save-error';

const emptySubscribe = () => () => {};

export function QuickAdd() {
  const [value, setValue] = useState('');
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The voice hook keeps its last error until the mic is used again.
  const [voiceErrorDismissed, setVoiceErrorDismissed] = useState(false);

  // Optional project target: captures file straight into it (skips AI triage)
  // and inherit its domain + org lane. Cleared manually, not per capture, so
  // rapid multi-add into one project works.
  const [chosenProject, setProject] = useState<Project | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [projectFilter, setProjectFilter] = useState('');
  const [destinationOverride, setDestinationOverride] = useState<{
    ctx: string;
    value: WorkDestination;
  } | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const pickerTriggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const ctx = useOrgStore((state) => state.ctx);
  const storedDestination = useSyncExternalStore(
    emptySubscribe,
    () => readLocalStorage(LAST_TASK_DESTINATION_KEY),
    () => null,
  );

  const data = useLiveQuery(async () => {
    const db = getDb();
    const [projects, organizations] = await Promise.all([
      db.projects.toArray(),
      db.organizations.toArray(),
    ]);
    return {
      projects: projects.filter((p) => !p.deletedAt && !p.archivedAt),
      organizations: organizations
        .filter((organization) => !organization.deletedAt && !organization.archivedAt)
        .sort(compareOrganizations),
    };
  });

  // The choice stays for the whole visit, so read the project as it is now. The
  // copy taken when it was picked kept filing tasks under a project that had
  // since been finished or deleted, or in the workspace it had moved out of.
  const project =
    chosenProject && data
      ? (data.projects.find((p) => p.id === chosenProject.id && isActiveProject(p)) ?? null)
      : chosenProject;

  const defaultDestination = resolveWorkDestination(
    ctx,
    storedDestination,
    (data?.organizations ?? []).map((organization) => organization.id),
  );
  const destination =
    destinationOverride?.ctx === ctx ? destinationOverride.value : defaultDestination;
  const projects = projectsForDestination(data?.projects ?? [], destination);
  const destinationName =
    destination === 'personal'
      ? 'Personal'
      : (data?.organizations.find((organization) => organization.id === destination)?.name ??
        'Workspace');
  const filteredProjects = projects.filter((candidate) =>
    matchesProjectName(candidate, projectFilter),
  );

  useEffect(() => {
    if (!pickerOpen) return;
    function onDown(e: MouseEvent) {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) setPickerOpen(false);
    }
    // Escape closed nothing, so a keyboard user who opened the picker had to
    // tab through every project to get back out.
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      setPickerOpen(false);
      pickerTriggerRef.current?.focus();
    }
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [pickerOpen]);

  // Choosing a row unmounts the focused button, which dropped focus to the
  // page. Send it to the task field, where the next keystroke belongs.
  function choosePickerProject(next: Project | null) {
    setProject(next);
    setPickerOpen(false);
    inputRef.current?.focus();
  }

  // The input is disabled while a task saves, and disabling the focused element
  // drops its focus, so every Enter left the user clicking back into the field
  // before typing the next task. Hand focus back once the save settles.
  const refocusAfterSave = useRef(false);
  useEffect(() => {
    if (pending || !refocusAfterSave.current) return;
    refocusAfterSave.current = false;
    inputRef.current?.focus();
  }, [pending]);

  useEffect(() => {
    if (notice !== 'Task added') return;
    const timeout = window.setTimeout(() => setNotice(null), 2_000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  function captureText(text: string) {
    refocusAfterSave.current = document.activeElement === inputRef.current;
    hapticTap();
    setError(null);
    setNotice(null);
    startTransition(async () => {
      try {
        if (project) await addTaskToProject(text, project);
        else {
          const orgId = destinationOrgId(destination);
          await addTask(text, orgId ? { orgId } : {});
        }
        hapticSuccess();
        setValue('');
        setNotice('Task added');
      } catch (err) {
        setError(saveErrorMessage('Could not add task. Your text is still available.', err));
      }
    });
  }

  const {
    available: micAvailable,
    listening,
    transcribing,
    error: voiceError,
    toggle: toggleMic,
  } = useVoiceInput({
    onTranscript: (text) => {
      setValue((current) => appendTranscript(current, text));
      setNotice('Voice draft ready');
      window.requestAnimationFrame(() => inputRef.current?.focus());
    },
  });

  const problem = error ?? (voiceErrorDismissed ? null : voiceError);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = value.trim();
    if (!text) return;
    captureText(text);
  }

  return (
    <form onSubmit={submit} className="relative flex min-w-0 flex-1 items-center gap-1.5 md:gap-2">
      <input
        ref={inputRef}
        data-quick-task-input
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setNotice(null);
          setError(null);
          setVoiceErrorDismissed(true);
        }}
        placeholder={
          project
            ? `Add a task to ${project.name}...`
            : 'Add a task. Try: ship spec tomorrow 3pm !!'
        }
        className="text-foreground placeholder:text-subtle-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
        aria-label="Quick add task"
        aria-invalid={Boolean(problem) || undefined}
        aria-errormessage={problem ? 'quick-add-error' : undefined}
        disabled={pending || listening || transcribing}
        autoComplete="off"
        spellCheck={false}
      />
      <span className="bg-card/70 text-subtle-foreground hidden max-w-40 shrink-0 truncate rounded-full border px-2 py-1 text-[10px] xl:inline-flex">
        {pending
          ? 'Adding task'
          : project
            ? `Saving to ${project.name}`
            : `Saving to ${destinationName}`}
      </span>
      {!project ? (
        <select
          value={destination}
          onChange={(event) => {
            const nextDestination = event.target.value;
            writeLocalStorage(LAST_TASK_DESTINATION_KEY, nextDestination);
            setDestinationOverride({ ctx, value: nextDestination });
            setProject(null);
          }}
          aria-label="Task workspace"
          title="Choose where this task will be saved"
          className="bg-card text-foreground hidden h-8 max-w-32 shrink-0 rounded-md border px-2 text-[11px] outline-none md:block"
        >
          {(data?.organizations ?? []).map((organization) => (
            <option key={organization.id} value={organization.id}>
              {organization.name}
            </option>
          ))}
          <option value="personal">Personal</option>
        </select>
      ) : null}
      <div
        ref={pickerRef}
        className="relative flex shrink-0 items-center"
        onBlur={(event) => {
          // Tabbing past the last project left the picker open over the page.
          // A null target (a click on its own heading) is left to the
          // outside-mousedown handler.
          const next = event.relatedTarget as Node | null;
          if (pickerOpen && next && !pickerRef.current?.contains(next)) setPickerOpen(false);
        }}
      >
        <button
          ref={pickerTriggerRef}
          type="button"
          onClick={() => {
            setPickerOpen((v) => !v);
            setProjectFilter('');
          }}
          aria-haspopup="dialog"
          aria-expanded={pickerOpen}
          aria-label={project ? `Adding to ${project.name}` : 'Choose a project'}
          className={cn(
            'flex min-h-10 min-w-10 items-center justify-center gap-1.5 rounded-md px-1.5 text-[11px] transition-colors md:h-8 md:min-h-8 md:min-w-8',
            project ? 'bg-accent text-foreground' : 'text-subtle-foreground hover:text-foreground',
          )}
        >
          {project ? (
            <>
              <span
                aria-hidden
                className="size-2 rounded-full"
                style={{ background: project.color }}
              />
              <span className="hidden max-w-24 truncate md:inline">{project.name}</span>
              <X
                aria-hidden
                className="text-muted-foreground hover:text-foreground size-3 transition-colors"
                onClick={(e) => {
                  e.stopPropagation();
                  setProject(null);
                  setPickerOpen(false);
                }}
              />
            </>
          ) : (
            <FolderKanban className="size-4" aria-hidden />
          )}
        </button>
        {pickerOpen ? (
          // A filter field plus a list of buttons, not a listbox: role="listbox"
          // promised option rows with arrow-key selection that this never had,
          // and screen readers announced an empty list.
          <div
            role="dialog"
            aria-label="Choose project"
            className="surface absolute top-full right-0 z-50 mt-3 w-72 overflow-hidden"
          >
            <div className="hairline flex items-center justify-between border-b px-3 py-2">
              <span className="text-subtle-foreground font-mono text-[10px] tracking-[0.16em] uppercase">
                Choose project
              </span>
              <span className="bg-primary/10 text-primary rounded-full px-2 py-0.5 font-mono text-[9px] tracking-[0.1em] uppercase">
                {project ? 'locked' : 'auto'}
              </span>
            </div>
            <div className="hairline relative border-b">
              <input
                value={projectFilter}
                onChange={(e) => setProjectFilter(e.target.value)}
                placeholder="Filter projects"
                aria-label="Filter projects"
                autoFocus
                className="text-foreground placeholder:text-subtle-foreground w-full bg-transparent px-3 py-2 pr-10 text-xs outline-none"
              />
              {projectFilter ? (
                <button
                  type="button"
                  onClick={() => setProjectFilter('')}
                  aria-label="Clear project search"
                  className="text-subtle-foreground hover:text-foreground absolute inset-y-0 right-1 inline-flex w-9 items-center justify-center"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              ) : null}
            </div>
            <div
              className="max-h-56 scrollbar-thin overflow-y-auto py-1"
              role="group"
              aria-label="Projects"
            >
              <button
                type="button"
                onClick={() => choosePickerProject(null)}
                className="text-muted-foreground hover:bg-accent hover:text-foreground flex min-h-10 w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors"
              >
                <span aria-hidden className="bg-bg-sunken size-2 rounded-full" />
                <span>{project ? 'Add without project' : 'No project'}</span>
              </button>
              {filteredProjects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => choosePickerProject(p)}
                  className="text-muted-foreground hover:bg-accent hover:text-foreground flex min-h-10 w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors"
                >
                  <span
                    aria-hidden
                    className="size-2 rounded-full"
                    style={{ background: p.color }}
                  />
                  <span className="truncate">{p.name}</span>
                </button>
              ))}
              {filteredProjects.length === 0 ? (
                <p className="text-subtle-foreground px-3 py-4 text-center text-xs">
                  {projects.length === 0 ? 'No projects yet' : 'No matching projects'}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      {value.trim() ? (
        <>
          <button
            type="button"
            onClick={() => {
              setValue('');
              setError(null);
              inputRef.current?.focus();
            }}
            aria-label="Clear task draft"
            title="Clear draft"
            className="text-subtle-foreground hover:bg-accent hover:text-foreground inline-flex size-8 shrink-0 items-center justify-center rounded-md transition-colors"
          >
            <X className="size-3.5" aria-hidden />
          </button>
          <button
            type="submit"
            disabled={pending || listening || transcribing}
            aria-label="Add task"
            title="Add task"
            className="bg-primary text-primary-foreground inline-flex size-8 shrink-0 items-center justify-center rounded-md transition-transform active:scale-95 disabled:opacity-50"
          >
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <ArrowUp className="size-4" aria-hidden />
            )}
          </button>
        </>
      ) : null}
      {micAvailable ? (
        <button
          type="button"
          onClick={() => {
            setVoiceErrorDismissed(false);
            toggleMic();
          }}
          disabled={pending || transcribing}
          aria-label={
            transcribing ? 'Transcribing' : listening ? 'Stop recording' : 'Start voice capture'
          }
          className={cn(
            'flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-md p-1 transition-colors md:min-h-8 md:min-w-8',
            listening
              ? 'text-destructive animate-pulse'
              : 'text-subtle-foreground hover:text-foreground',
          )}
        >
          {transcribing ? (
            <Loader2 className="size-4 animate-spin" />
          ) : listening ? (
            <MicOff className="size-4" />
          ) : (
            <Mic className="size-4" />
          )}
        </button>
      ) : null}
      {problem ? (
        // On screen too: this was for screen readers only, so a refused task
        // or a blocked microphone looked like nothing had happened.
        <span
          id="quick-add-error"
          role="alert"
          className="surface text-destructive absolute top-full left-0 z-40 mt-3 max-w-full px-3 py-2 text-xs"
        >
          {problem}
        </span>
      ) : null}
      <span role="status" aria-live="polite" className="sr-only">
        {listening ? 'Recording' : transcribing ? 'Transcribing' : notice}
      </span>
    </form>
  );
}
