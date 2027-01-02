'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useState, useRef, useEffect } from 'react';
import { useReturnFocus } from '@/lib/use-return-focus';
import {
  Check,
  CheckSquare,
  ChevronRight,
  Layers,
  ListChecks,
  Pencil,
  Plus,
  Timer,
  X,
} from 'lucide-react';
import { InlineEditForm } from '@/components/inline-edit-form';
import { useRemovalFocus } from '@/lib/use-removal-focus';
import { getDb, localDay, newId } from '@ops-dashboard/core';
import type {
  ChecklistItem,
  Domain,
  Milestone,
  NamedChecklist,
  Project,
  ProjectKind,
  ProjectStatus,
  Task,
} from '@ops-dashboard/core';
import {
  isProjectStatus,
  projectBoardKind,
  safeProjectChecklists,
  safeProjectMilestones,
  updateProject,
} from '@/lib/projects';
import { wrapTabFocus } from '@/lib/focus-trap';
import { useModalLayer } from '@/lib/modal-layer';
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock';
import { deleteWorkLog, logWork, workLoggedHours, workLogMinutes } from '@/lib/worklogs';
import { shortDayLabel } from '@/lib/calendar-label';
import { newestFirstBy } from '@/lib/recency';
import { validWorkMinutes } from '@/lib/work-logger';
import { addTaskToProject, setTaskStatus, updateTask } from '@/lib/tasks';
import { compareProjectTasks } from '@/lib/task-query';
import { compareOrganizations } from '@/lib/org-lanes';
import { linkOptions } from '@/lib/link-options';
import { useAppStore } from '@/lib/app-store';
import { cn } from '@ops-dashboard/ui';
import { isComposingKeyEvent } from '@/lib/hotkeys';
import { isActiveProject } from '@/lib/project-query';
import { saveErrorMessage } from '@/lib/save-error';
import { taskDueOrScheduledDay, taskIsOverdue } from '@/lib/task-dates';
import { taskDateLabel } from '@/lib/task-presentation';
import { useToday } from '@/lib/use-today';

// ─── Status + kind labels ────────────────────────────────────────────────────

const STATUS_LABELS: Record<ProjectStatus, string> = {
  active: 'Active',
  paused: 'Paused',
  done: 'Done',
  archived: 'Archived',
};

const KIND_LABELS: Record<ProjectKind, string> = {
  project: 'Project',
  area: 'Area',
  retainer: 'Retainer',
};

const STATUS_CLASSES: Record<ProjectStatus, string> = {
  active: 'border-success/30 bg-success/10 text-success',
  paused: 'border-warning/30 bg-warning/10 text-warning',
  done: 'border-border bg-bg-sunken text-muted-foreground',
  archived: 'border-border bg-bg-sunken text-subtle-foreground',
};

/**
 * Removes one entry of a list on a second activation, as the person panel
 * does for facts: nothing restores a removed entry.
 */
function RemoveEntryButton({
  kind,
  name,
  onRemove,
}: {
  kind: 'milestone' | 'item' | 'work log';
  name: string;
  onRemove: (trigger: HTMLElement) => void;
}) {
  const [confirming, setConfirming] = useState(false);

  function handleClick(event: React.MouseEvent<HTMLButtonElement>) {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    onRemove(event.currentTarget);
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      onBlur={() => setConfirming(false)}
      data-removal-focus={kind}
      aria-label={`${confirming ? 'Confirm remove' : 'Remove'} ${kind}: ${name}`}
      title={confirming ? 'Click again to confirm' : 'Remove'}
      className={cn(
        'inline-flex size-6 shrink-0 items-center justify-center rounded transition-opacity',
        confirming
          ? 'bg-destructive text-destructive-foreground opacity-100'
          : 'text-muted-foreground hover:text-destructive opacity-100 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100',
      )}
    >
      <X className="size-3.5" aria-hidden />
    </button>
  );
}

/** Opens the form that corrects one entry of a list. */
function EditEntryButton({
  kind,
  name,
  onEdit,
  ref,
}: {
  kind: 'milestone' | 'item';
  name: string;
  onEdit: () => void;
  ref: React.Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      onClick={onEdit}
      aria-label={`Edit ${kind}: ${name}`}
      title="Edit"
      className="text-muted-foreground hover:text-foreground inline-flex size-6 shrink-0 items-center justify-center rounded opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100"
    >
      <Pencil className="size-3.5" aria-hidden />
    </button>
  );
}

// ─── Name and outcome ────────────────────────────────────────────────────────

export function ProjectSummarySection({ project }: { project: Project }) {
  // The project as it was when the form opened, or null while it is closed.
  const [opened, setOpened] = useState<Project | null>(null);
  const editButtonRef = useReturnFocus<HTMLButtonElement>(opened !== null);

  if (opened) {
    return <ProjectSummaryForm opened={opened} onDone={() => setOpened(null)} />;
  }

  return (
    <section className="flex flex-col items-start gap-1">
      {project.description ? (
        <p className="text-muted-foreground text-sm whitespace-pre-wrap">{project.description}</p>
      ) : null}
      <button
        ref={editButtonRef}
        type="button"
        onClick={() => setOpened(project)}
        className="text-muted-foreground hover:text-foreground inline-flex min-h-9 items-center gap-1 text-[11px]"
      >
        <Pencil className="size-3" aria-hidden /> Edit name and outcome
      </button>
    </section>
  );
}

function ProjectSummaryForm({ opened, onDone }: { opened: Project; onDone: () => void }) {
  const openedDescription = opened.description ?? '';
  const [name, setName] = useState(opened.name);
  const [description, setDescription] = useState(openedDescription);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      // Save only what was edited here, so an untouched field cannot undo a
      // change that synced in while the form was open.
      await updateProject(opened.id, {
        ...(name !== opened.name ? { name } : {}),
        ...(description !== openedDescription
          ? { description: description.trim() || undefined }
          : {}),
      });
    } catch (err) {
      setError(saveErrorMessage('Could not save this project. Your changes are still here.', err));
      setSaving(false);
      return;
    }
    onDone();
  }

  return (
    <form
      onSubmit={handleSubmit}
      aria-label="Edit name and outcome"
      className="surface-flat flex flex-col gap-2 p-3"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || isComposingKeyEvent(e)) return;
        // Close just this form: the panel closes on any Escape that reaches
        // window.
        e.stopPropagation();
        onDone();
      }}
    >
      <input
        className="input"
        aria-label="Project name"
        required
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <textarea
        className="input min-h-20 resize-y"
        placeholder="Outcome (optional)"
        aria-label="Project outcome"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onDone}
          className="text-muted-foreground hover:text-foreground rounded-md px-3 py-1 text-xs"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving || !name.trim()}
          className="bg-primary text-primary-foreground rounded-md px-3 py-1 text-xs font-medium disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}

// ─── Milestone section ───────────────────────────────────────────────────────

export function MilestonesSection({ project }: { project: Project }) {
  const [adding, setAdding] = useState(false);
  const addButtonRef = useReturnFocus<HTMLButtonElement>(adding);
  const [newTitle, setNewTitle] = useState('');
  const [newDue, setNewDue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const today = useToday();

  const milestones = safeProjectMilestones(project.milestones);
  const done = milestones.filter((m) => m.done).length;
  const pct = milestones.length > 0 ? Math.round((done / milestones.length) * 100) : 0;

  // Enter calls this directly, so a second press while the first save was in
  // flight added the milestone twice.
  const addingMilestone = useRef(false);

  async function addMilestone() {
    const title = newTitle.trim();
    if (!title || addingMilestone.current) return;
    addingMilestone.current = true;
    const milestone: Milestone = {
      id: newId(),
      title,
      done: false,
      ...(newDue ? { dueAt: newDue } : {}),
    };
    setError(null);
    try {
      await updateProject(project.id, {
        milestones: [...milestones, milestone],
      });
    } catch (err) {
      setError(saveErrorMessage('Could not add this milestone. Your draft is still here.', err));
      return;
    } finally {
      addingMilestone.current = false;
    }
    setNewTitle('');
    setNewDue('');
    setAdding(false);
  }

  // The toggle had no catch, so a rejected write was an unhandled rejection
  // and the box simply stayed as it was. The add form's error only shows
  // while that form is open, so this one sits under the list.
  const [toggleError, setToggleError] = useState<string | null>(null);

  async function toggleMilestone(id: string) {
    const updated = milestones.map((m) => (m.id === id ? { ...m, done: !m.done } : m));
    setToggleError(null);
    try {
      await updateProject(project.id, { milestones: updated });
    } catch (err) {
      setToggleError(saveErrorMessage('Could not update this milestone.', err));
    }
  }

  // A removed milestone takes its focused button with it, and focus fell to
  // the page body, outside the panel's focus trap.
  const { containerRef, remember, forget } = useRemovalFocus<HTMLElement>(project.milestones);

  async function removeMilestone(id: string, trigger: HTMLElement) {
    setToggleError(null);
    remember(trigger);
    try {
      await updateProject(project.id, { milestones: milestones.filter((m) => m.id !== id) });
    } catch (err) {
      forget();
      setToggleError(saveErrorMessage('Could not remove this milestone.', err));
    }
  }

  return (
    <section ref={containerRef} tabIndex={-1} className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Layers className="text-muted-foreground size-3.5" aria-hidden />
          <h3 className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
            Milestones
          </h3>
        </div>
        <div className="flex items-center gap-2">
          {milestones.length > 0 ? (
            <span className="text-muted-foreground font-mono text-[10px]">
              {done}/{milestones.length} · {pct}%
            </span>
          ) : null}
          <button
            ref={addButtonRef}
            aria-expanded={adding}
            type="button"
            onClick={() => setAdding(true)}
            className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex min-h-9 items-center gap-1 rounded-md px-2 py-1 text-[11px]"
          >
            {/* Named for what it adds: the form it opens has its own "Add". */}
            <Plus className="size-3" aria-hidden /> Add milestone
          </button>
        </div>
      </div>

      {milestones.length > 0 ? (
        <div
          className="bg-bg-sunken mb-1 h-1.5 w-full overflow-hidden rounded-full"
          role="progressbar"
          aria-label="Milestone completion"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <div
            className="bg-primary h-full rounded-full transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
      ) : null}

      {adding ? (
        <div className="surface-flat flex flex-col gap-2 p-3">
          <input
            className="input"
            placeholder="Milestone title"
            aria-label="Milestone title"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            autoFocus
            onKeyDown={(e) => {
              if (isComposingKeyEvent(e)) return;
              if (e.key === 'Enter') addMilestone();
              if (e.key === 'Escape') {
                // Close just this form: the panel closes on any Escape
                // that reaches window.
                e.stopPropagation();
                setAdding(false);
              }
            }}
          />
          <input
            type="date"
            className="input"
            placeholder="Due date (optional)"
            aria-label="Milestone due date"
            value={newDue}
            onChange={(e) => setNewDue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              e.stopPropagation();
              setAdding(false);
            }}
          />
          {error ? (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="text-muted-foreground hover:text-foreground rounded-md px-3 py-1 text-xs"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={addMilestone}
              disabled={!newTitle.trim()}
              className="bg-primary text-primary-foreground rounded-md px-3 py-1 text-xs font-medium disabled:opacity-50"
            >
              Add
            </button>
          </div>
        </div>
      ) : null}

      {milestones.length === 0 && !adding ? (
        <p className="text-subtle-foreground text-xs">No milestones yet.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {milestones.map((m) => (
            <MilestoneRow
              key={m.id}
              milestone={m}
              today={today}
              onToggle={() => void toggleMilestone(m.id)}
              onSave={(next) =>
                updateProject(project.id, {
                  milestones: milestones.map((other) => (other.id === m.id ? next : other)),
                })
              }
              onRemove={(trigger) => void removeMilestone(m.id, trigger)}
            />
          ))}
        </ul>
      )}
      {toggleError ? (
        <p role="alert" className="text-destructive text-xs">
          {toggleError}
        </p>
      ) : null}
    </section>
  );
}

/**
 * A milestone could be removed but not corrected, so moving one to another
 * day meant removing it and adding it again at the end of the list.
 */
function MilestoneRow({
  milestone,
  today,
  onToggle,
  onSave,
  onRemove,
}: {
  milestone: Milestone;
  today: string;
  onToggle: () => void;
  onSave: (next: Milestone) => Promise<unknown>;
  onRemove: (trigger: HTMLElement) => void;
}) {
  // The milestone as it was when the form opened, or null while it is closed.
  const [opened, setOpened] = useState<Milestone | null>(null);
  const editButtonRef = useReturnFocus<HTMLButtonElement>(opened !== null);
  const [title, setTitle] = useState('');
  const [dueDay, setDueDay] = useState('');

  if (opened) {
    return (
      <li className="surface-flat flex p-3">
        <InlineEditForm
          label={`Edit milestone: ${opened.title}`}
          canSave={Boolean(title.trim())}
          failure="Could not save this milestone. Your changes are still here."
          // Only what was edited here, so an untouched field keeps a change
          // that synced in while the form was open.
          onSave={async () => {
            if (title === opened.title && dueDay === (opened.dueAt ?? '')) return;
            const next = { ...milestone };
            if (title !== opened.title) next.title = title.trim();
            if (dueDay !== (opened.dueAt ?? '')) {
              if (dueDay) next.dueAt = dueDay;
              else delete next.dueAt;
            }
            await onSave(next);
          }}
          onDone={() => setOpened(null)}
        >
          <input
            className="input"
            aria-label="Milestone title"
            autoFocus
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <input
            type="date"
            className="input"
            aria-label="Milestone due date"
            value={dueDay}
            onChange={(e) => setDueDay(e.target.value)}
          />
        </InlineEditForm>
      </li>
    );
  }

  return (
    <li className="group flex items-center gap-2">
      <button
        type="button"
        onClick={onToggle}
        className={cn(
          'inline-flex size-9 shrink-0 items-center justify-center rounded-md border transition-all',
          milestone.done
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border-strong hover:border-primary text-transparent',
        )}
        aria-label={`${milestone.done ? 'Mark incomplete' : 'Mark complete'}: ${milestone.title}`}
      >
        <Check className="size-2.5" strokeWidth={3} />
      </button>
      <span
        className={cn('flex-1 text-sm', milestone.done && 'text-muted-foreground line-through')}
      >
        {milestone.title}
      </span>
      {milestone.dueAt ? (
        // Read like a task's day ("Tomorrow", "Overdue · Dec 3"), not
        // the stored "2026-12-03".
        <time
          dateTime={milestone.dueAt}
          className="text-subtle-foreground shrink-0 font-mono text-[10px]"
        >
          {taskDateLabel(milestone.dueAt, today, milestone.done)}
        </time>
      ) : null}
      <EditEntryButton
        ref={editButtonRef}
        kind="milestone"
        name={milestone.title}
        onEdit={() => {
          setTitle(milestone.title);
          setDueDay(milestone.dueAt ?? '');
          setOpened(milestone);
        }}
      />
      <RemoveEntryButton kind="milestone" name={milestone.title} onRemove={onRemove} />
    </li>
  );
}

// ─── Named checklists ────────────────────────────────────────────────────────

export function ChecklistsSection({ project }: { project: Project }) {
  const [addingList, setAddingList] = useState(false);
  const addListButtonRef = useReturnFocus<HTMLButtonElement>(addingList);
  const [newListName, setNewListName] = useState('');
  const [expandedList, setExpandedList] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const checklists = safeProjectChecklists(project.checklists);

  // As for a milestone, a second Enter must not add the checklist twice.
  const savingList = useRef(false);

  async function addList() {
    const name = newListName.trim();
    if (!name || savingList.current) return;
    savingList.current = true;
    const list: NamedChecklist = { id: newId(), name, items: [] };
    setError(null);
    try {
      await updateProject(project.id, { checklists: [...checklists, list] });
    } catch (err) {
      setError(saveErrorMessage('Could not add this checklist. Your draft is still here.', err));
      return;
    } finally {
      savingList.current = false;
    }
    setNewListName('');
    setAddingList(false);
    setExpandedList(list.id);
  }

  async function addItem(listId: string, text: string): Promise<boolean> {
    const item: ChecklistItem = { id: newId(), text, done: false };
    const updated = checklists.map((cl) =>
      cl.id === listId ? { ...cl, items: [...cl.items, item] } : cl,
    );
    setError(null);
    try {
      await updateProject(project.id, { checklists: updated });
      return true;
    } catch (err) {
      setError(saveErrorMessage('Could not add this item. Your draft is still here.', err));
      return false;
    }
  }

  async function toggleItem(listId: string, itemId: string) {
    const updated = checklists.map((cl) =>
      cl.id === listId
        ? {
            ...cl,
            items: cl.items.map((it) => (it.id === itemId ? { ...it, done: !it.done } : it)),
          }
        : cl,
    );
    // This had no catch, so a rejected write was an unhandled rejection and
    // the item simply stayed as it was with nothing said.
    setError(null);
    try {
      await updateProject(project.id, { checklists: updated });
    } catch (err) {
      setError(saveErrorMessage('Could not update this item.', err));
    }
  }

  /** Rejects when the save does, so the item's form can stay open and say why. */
  function renameItem(listId: string, itemId: string, text: string) {
    return updateProject(project.id, {
      checklists: checklists.map((cl) =>
        cl.id === listId
          ? { ...cl, items: cl.items.map((it) => (it.id === itemId ? { ...it, text } : it)) }
          : cl,
      ),
    });
  }

  /** Rejects when the save does, as `renameItem` does. */
  function renameList(listId: string, name: string) {
    return updateProject(project.id, {
      checklists: checklists.map((cl) => (cl.id === listId ? { ...cl, name } : cl)),
    });
  }

  const { containerRef, remember, forget } = useRemovalFocus<HTMLElement>(project.checklists);

  async function saveRemoval(updated: NamedChecklist[], trigger: HTMLElement, failure: string) {
    setError(null);
    remember(trigger);
    try {
      await updateProject(project.id, { checklists: updated });
    } catch (err) {
      forget();
      setError(saveErrorMessage(failure, err));
    }
  }

  function removeItem(listId: string, itemId: string, trigger: HTMLElement) {
    const updated = checklists.map((cl) =>
      cl.id === listId ? { ...cl, items: cl.items.filter((it) => it.id !== itemId) } : cl,
    );
    void saveRemoval(updated, trigger, 'Could not remove this item.');
  }

  function removeList(listId: string, trigger: HTMLElement) {
    const updated = checklists.filter((cl) => cl.id !== listId);
    void saveRemoval(updated, trigger, 'Could not remove this checklist.');
  }

  return (
    <section ref={containerRef} tabIndex={-1} className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ListChecks className="text-muted-foreground size-3.5" aria-hidden />
          <h3 className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
            Checklists
          </h3>
        </div>
        <button
          ref={addListButtonRef}
          aria-expanded={addingList}
          type="button"
          onClick={() => setAddingList(true)}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px]"
        >
          <Plus className="size-3" /> Add checklist
        </button>
      </div>

      {addingList ? (
        <div className="surface-flat flex gap-2 p-2">
          <input
            className="input flex-1"
            placeholder="Checklist name"
            aria-label="Checklist name"
            value={newListName}
            onChange={(e) => setNewListName(e.target.value)}
            autoFocus
            onKeyDown={(e) => {
              if (isComposingKeyEvent(e)) return;
              if (e.key === 'Enter') addList();
              if (e.key === 'Escape') {
                // Close just this form: the panel closes on any Escape
                // that reaches window.
                e.stopPropagation();
                setAddingList(false);
              }
            }}
          />
          <button
            type="button"
            onClick={addList}
            disabled={!newListName.trim()}
            className="bg-primary text-primary-foreground rounded-md px-3 py-1 text-xs font-medium disabled:opacity-50"
          >
            Add
          </button>
          <button
            type="button"
            onClick={() => setAddingList(false)}
            aria-label="Cancel new checklist"
            className="text-muted-foreground rounded-md px-2 py-1 text-xs"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}

      {checklists.length === 0 && !addingList ? (
        <p className="text-subtle-foreground text-xs">No checklists yet.</p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {checklists.map((cl) => (
            <ChecklistGroup
              key={cl.id}
              checklist={cl}
              expanded={expandedList === cl.id}
              onToggleExpand={() => setExpandedList(expandedList === cl.id ? null : cl.id)}
              onToggleItem={(itemId) => void toggleItem(cl.id, itemId)}
              onAddItem={(text) => addItem(cl.id, text)}
              onRenameItem={(itemId, text) => renameItem(cl.id, itemId, text)}
              onRemoveItem={(itemId, trigger) => removeItem(cl.id, itemId, trigger)}
              onRename={(name) => renameList(cl.id, name)}
              onRemove={(trigger) => removeList(cl.id, trigger)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function ChecklistGroup({
  checklist,
  expanded,
  onToggleExpand,
  onToggleItem,
  onAddItem,
  onRenameItem,
  onRemoveItem,
  onRename,
  onRemove,
}: {
  checklist: NamedChecklist;
  expanded: boolean;
  onToggleExpand: () => void;
  onToggleItem: (id: string) => void;
  onAddItem: (text: string) => Promise<boolean>;
  onRenameItem: (id: string, text: string) => Promise<unknown>;
  onRemoveItem: (id: string, trigger: HTMLElement) => void;
  onRename: (name: string) => Promise<unknown>;
  onRemove: (trigger: HTMLElement) => void;
}) {
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [addingItem, setAddingItem] = useState(false);
  const addItemButtonRef = useReturnFocus<HTMLButtonElement>(addingItem);
  const [itemText, setItemText] = useState('');
  // A checklist's name was fixed once added, so a typo meant removing the
  // list with every item in it. Holds the name the form opened with, or null.
  const [openedName, setOpenedName] = useState<string | null>(null);
  const renameButtonRef = useReturnFocus<HTMLButtonElement>(openedName !== null);
  const [name, setName] = useState('');
  const done = checklist.items.filter((it) => it.done).length;

  // Close the field only once the item is saved, so a rejected one (over the
  // 500 character limit) stays put instead of being discarded.
  // A second Enter while that save is in flight must not add the item twice.
  const savingItem = useRef(false);

  async function addItem() {
    if (savingItem.current) return;
    savingItem.current = true;
    const saved = await onAddItem(itemText.trim());
    savingItem.current = false;
    if (!saved) return;
    setItemText('');
    setAddingItem(false);
  }

  return (
    <div className="surface-flat overflow-hidden">
      <button
        type="button"
        onClick={onToggleExpand}
        aria-expanded={expanded}
        aria-controls={`project-checklist-${checklist.id}`}
        className="hover:bg-bg-sunken flex w-full items-center gap-2 px-3 py-2 text-left"
      >
        <ChevronRight
          className={cn(
            'text-muted-foreground size-3.5 transition-transform',
            expanded && 'rotate-90',
          )}
          aria-hidden
        />
        <span className="flex-1 text-sm font-medium">{checklist.name}</span>
        <span className="text-subtle-foreground font-mono text-[10px]">
          {done}/{checklist.items.length}
        </span>
      </button>
      {expanded ? (
        <div
          id={`project-checklist-${checklist.id}`}
          className="border-border border-t px-3 pt-1 pb-2"
        >
          <ul className="flex flex-col gap-1 pb-1">
            {checklist.items.length === 0 ? (
              <li className="text-subtle-foreground py-1 text-xs">Empty checklist.</li>
            ) : (
              checklist.items.map((it) => (
                <ChecklistItemRow
                  key={it.id}
                  item={it}
                  onToggle={() => onToggleItem(it.id)}
                  onRename={(text) => onRenameItem(it.id, text)}
                  onRemove={(trigger) => onRemoveItem(it.id, trigger)}
                />
              ))
            )}
          </ul>
          {addingItem ? (
            <div className="mt-1 flex gap-2">
              <input
                className="input flex-1"
                placeholder="Item text"
                aria-label={`New item for ${checklist.name}`}
                value={itemText}
                onChange={(e) => setItemText(e.target.value)}
                autoFocus
                onKeyDown={(e) => {
                  if (isComposingKeyEvent(e)) return;
                  if (e.key === 'Enter' && itemText.trim()) void addItem();
                  if (e.key === 'Escape') {
                    // Close just this form: the panel closes on any Escape
                    // that reaches window.
                    e.stopPropagation();
                    setAddingItem(false);
                  }
                }}
              />
              <button
                type="button"
                onClick={() => {
                  if (itemText.trim()) void addItem();
                  else setAddingItem(false);
                }}
                className="bg-primary text-primary-foreground rounded-md px-3 py-1 text-xs font-medium"
              >
                Add
              </button>
            </div>
          ) : (
            <button
              ref={addItemButtonRef}
              type="button"
              onClick={() => setAddingItem(true)}
              className="text-muted-foreground hover:text-foreground mt-1 inline-flex items-center gap-1 text-[11px]"
            >
              <Plus className="size-3" /> Add item
            </button>
          )}
          {/* Here rather than on the header, so it is only offered once the
              items it would take with it are on screen. */}
          {openedName !== null ? (
            <div className="mt-2 flex">
              <InlineEditForm
                label={`Rename checklist: ${openedName}`}
                canSave={Boolean(name.trim())}
                failure="Could not rename this checklist. Your name is still here."
                onSave={async () => {
                  if (name !== openedName) await onRename(name.trim());
                }}
                onDone={() => setOpenedName(null)}
              >
                <input
                  className="input"
                  aria-label="New checklist name"
                  autoFocus
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </InlineEditForm>
            </div>
          ) : null}
          <div className="mt-2 flex justify-end gap-1">
            {openedName === null ? (
              <button
                ref={renameButtonRef}
                type="button"
                onClick={() => {
                  setName(checklist.name);
                  setOpenedName(checklist.name);
                }}
                className="text-muted-foreground hover:text-foreground rounded-md px-2 py-1 text-[11px] transition-colors"
              >
                Rename checklist
              </button>
            ) : null}
            <button
              type="button"
              onClick={(event) => {
                if (!confirmingRemove) {
                  setConfirmingRemove(true);
                  return;
                }
                setConfirmingRemove(false);
                onRemove(event.currentTarget);
              }}
              onBlur={() => setConfirmingRemove(false)}
              data-removal-focus="checklist"
              className={cn(
                'rounded-md px-2 py-1 text-[11px] transition-colors',
                confirmingRemove
                  ? 'bg-destructive text-destructive-foreground'
                  : 'text-muted-foreground hover:text-destructive',
              )}
            >
              {confirmingRemove ? 'Confirm remove checklist' : 'Remove checklist'}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** An item's text was fixed once added, so a typo meant adding it again. */
function ChecklistItemRow({
  item,
  onToggle,
  onRename,
  onRemove,
}: {
  item: ChecklistItem;
  onToggle: () => void;
  onRename: (text: string) => Promise<unknown>;
  onRemove: (trigger: HTMLElement) => void;
}) {
  // The text as it was when the form opened, or null while it is closed.
  const [opened, setOpened] = useState<string | null>(null);
  const editButtonRef = useReturnFocus<HTMLButtonElement>(opened !== null);
  const [text, setText] = useState('');

  if (opened !== null) {
    return (
      <li className="flex py-1">
        <InlineEditForm
          label={`Edit item: ${opened}`}
          canSave={Boolean(text.trim())}
          failure="Could not save this item. Your text is still here."
          onSave={async () => {
            if (text !== opened) await onRename(text.trim());
          }}
          onDone={() => setOpened(null)}
        >
          <input
            className="input"
            aria-label="Checklist item"
            autoFocus
            required
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </InlineEditForm>
      </li>
    );
  }

  return (
    <li className="group flex items-center gap-2">
      <button
        type="button"
        onClick={onToggle}
        className={cn(
          'inline-flex size-4 shrink-0 items-center justify-center rounded border transition-all',
          item.done
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border-strong hover:border-primary text-transparent',
        )}
        aria-label={`${item.done ? 'Uncheck' : 'Check'}: ${item.text}`}
      >
        <Check className="size-2.5" strokeWidth={3} />
      </button>
      <span className={cn('flex-1 text-sm', item.done && 'text-muted-foreground line-through')}>
        {item.text}
      </span>
      <EditEntryButton
        ref={editButtonRef}
        kind="item"
        name={item.text}
        onEdit={() => {
          setText(item.text);
          setOpened(item.text);
        }}
      />
      <RemoveEntryButton kind="item" name={item.text} onRemove={onRemove} />
    </li>
  );
}

// ─── Linked tasks ────────────────────────────────────────────────────────────

export function LinkedTasksSection({ project }: { project: Project }) {
  const openEdit = useAppStore((s) => s.openEdit);
  const today = useToday();
  const [adding, setAdding] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // The field is disabled while the task saves, and disabling the focused
  // element drops its focus, so rapid entry meant clicking back in after every
  // Enter. Hand focus back once the save settles.
  const refocusAfterSave = useRef(false);
  useEffect(() => {
    if (saving || !refocusAfterSave.current) return;
    refocusAfterSave.current = false;
    inputRef.current?.focus();
  }, [saving]);

  async function submitAdd(e: React.FormEvent) {
    e.preventDefault();
    const text = adding.trim();
    if (!text || saving) return;
    refocusAfterSave.current = document.activeElement === inputRef.current;
    setSaving(true);
    setError(null);
    try {
      // NL parsing applies (dates, #tags, !!); the task inherits the
      // project's domain + org lane. Input stays put for rapid entry.
      await addTaskToProject(text, project);
      setAdding('');
    } catch (err) {
      setError(saveErrorMessage('Could not add this task. Your text is still here.', err));
    } finally {
      setSaving(false);
    }
  }

  // The checkbox used to fire setTaskStatus and drop the promise, so a failed
  // write was an unhandled rejection and the row kept its old state silently.
  async function toggleTask(task: Task) {
    const done = task.status === 'done';
    setError(null);
    try {
      await setTaskStatus(task.id, done ? 'todo' : 'done');
    } catch (err) {
      setError(
        saveErrorMessage(
          done ? `Could not reopen "${task.title}".` : `Could not complete "${task.title}".`,
          err,
        ),
      );
    }
  }

  const tasks = useLiveQuery(async () => {
    const all = await getDb().tasks.toArray();
    return all
      .filter((t) => !t.deletedAt && t.status !== 'archived' && t.projectId === project.id)
      .sort(compareProjectTasks);
  }, [project.id]);

  if (!tasks) return null;

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <CheckSquare className="text-muted-foreground size-3.5" aria-hidden />
        <h3 className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
          Tasks
        </h3>
        <span className="text-subtle-foreground ml-auto font-mono text-[10px]">
          {tasks.filter((t) => t.status !== 'done').length} open
        </span>
      </div>
      <form
        onSubmit={submitAdd}
        className="hairline bg-bg-sunken focus-within:border-primary/50 flex items-center gap-1.5 rounded-md border px-2 py-1.5"
      >
        <Plus className="text-muted-foreground size-3 shrink-0" aria-hidden />
        <input
          ref={inputRef}
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          placeholder="Add a task... (try: call Bryan tomorrow 2pm !!)"
          aria-label={`Add task to ${project.name}`}
          disabled={saving}
          className="text-foreground placeholder:text-subtle-foreground flex-1 bg-transparent text-xs outline-none"
        />
        <span className="kbd hidden sm:inline">Enter</span>
      </form>
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      {tasks.length === 0 ? (
        <p className="text-subtle-foreground text-xs">No tasks linked to this project.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {tasks.map((t) => (
            <TaskRow
              key={t.id}
              task={t}
              today={today}
              onOpen={() => openEdit(t.id)}
              onToggle={() => void toggleTask(t)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function TaskRow({
  task,
  today,
  onOpen,
  onToggle,
}: {
  task: Task;
  today: string;
  onOpen: () => void;
  onToggle: () => void;
}) {
  const done = task.status === 'done';
  // Every other task list shows the day; here the task had to be opened first.
  const day = taskDueOrScheduledDay(task);
  return (
    <li
      className={cn(
        'group surface-flat hover:border-border-strong flex items-center gap-2.5 px-3 py-2 transition-all',
        done && 'opacity-60',
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        className={cn(
          'inline-flex size-4 shrink-0 items-center justify-center rounded-full border transition-all',
          done
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border-strong hover:border-primary text-transparent',
        )}
        aria-label={`${done ? 'Mark as todo' : 'Mark as done'}: ${task.title}`}
      >
        <Check className="size-2.5" strokeWidth={3} />
      </button>
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Edit task: ${task.title}`}
        className={cn(
          'focus-visible:text-primary min-w-0 flex-1 truncate text-left text-sm outline-none',
          done && 'text-muted-foreground line-through',
        )}
      >
        {task.title}
      </button>
      {day ? (
        <time
          dateTime={day}
          className={cn(
            'shrink-0 font-mono text-[10px]',
            taskIsOverdue(task, today) ? 'text-destructive' : 'text-subtle-foreground',
          )}
        >
          {taskDateLabel(day, today, done)}
        </time>
      ) : null}
    </li>
  );
}

// ─── Log work ─────────────────────────────────────────────────────────────────

/** Entries listed before "Show all". */
const RECENT_WORK_LOGS = 5;

export function LogWorkSection({ project }: { project: Project }) {
  const [minutes, setMinutes] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Only the range check is about the minutes field; a failed save is not.
  const [minutesInvalid, setMinutesInvalid] = useState(false);
  const errorId = `project-${project.id}-log-error`;

  const logs = useLiveQuery(async () => {
    const all = await getDb().workLogs.toArray();
    return all.filter((w) => !w.deletedAt && w.projectId === project.id).sort(newestFirstBy('at'));
  }, [project.id]);
  const totalHours = logs && workLoggedHours(logs).toFixed(1);
  const today = useToday();

  // Logged work only ever showed as a total, so a note could not be read back
  // and an entry logged twice, or with the wrong minutes, stayed in it.
  const [showAll, setShowAll] = useState(false);
  const shownLogs = showAll ? logs : logs?.slice(0, RECENT_WORK_LOGS);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const { containerRef, remember, forget } = useRemovalFocus<HTMLElement>(logs);

  async function removeLog(id: string, trigger: HTMLElement) {
    setRemoveError(null);
    remember(trigger);
    try {
      await deleteWorkLog(id);
    } catch (err) {
      forget();
      setRemoveError(saveErrorMessage('Could not remove this work log.', err));
    }
  }

  async function handleLog() {
    // Enter in the note field calls this directly, past the Log button's
    // `disabled`, so a second Enter while a save was in flight logged twice.
    if (saving || !minutes.trim()) return;
    const mins = Number(minutes);
    // logWork rejects anything outside this range, which used to fail silently.
    if (!validWorkMinutes(mins)) {
      setError('Enter whole minutes between 1 and 1440.');
      setMinutesInvalid(true);
      return;
    }
    setMinutesInvalid(false);
    setSaving(true);
    setError(null);
    try {
      await logWork(project.id, mins, note.trim() || undefined);
      setMinutes('');
      setNote('');
    } catch (err) {
      setError(saveErrorMessage('Could not log this work. Your entry is still here.', err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section ref={containerRef} tabIndex={-1} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Timer className="text-muted-foreground size-3.5" aria-hidden />
        <h3 className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
          Log work
        </h3>
        {totalHours !== undefined ? (
          <span className="text-muted-foreground ml-auto font-mono text-[10px]">
            {totalHours}h total
          </span>
        ) : null}
      </div>
      {/* logWork refuses a finished or archived project, so the form only
          ever ended in "Could not log this work". */}
      {!isActiveProject(project) ? (
        <p className="surface-flat text-muted-foreground p-3 text-xs">
          Reopen this project to log work on it.
        </p>
      ) : (
        <div className="surface-flat flex flex-col gap-2 p-3">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Set work minutes">
            {['15', '30', '60'].map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={minutes === value}
                onClick={() => setMinutes(value)}
                className={cn(
                  'min-h-8 rounded-md border px-2.5 text-[11px] font-medium transition-colors',
                  minutes === value
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'bg-card text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {value}m
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <label htmlFor={`project-${project.id}-minutes`} className="sr-only">
              Minutes worked
            </label>
            <input
              id={`project-${project.id}-minutes`}
              type="number"
              min={1}
              max={1440}
              placeholder="Minutes"
              value={minutes}
              onChange={(e) => {
                setMinutes(e.target.value);
                setMinutesInvalid(false);
              }}
              aria-invalid={minutesInvalid || undefined}
              aria-errormessage={minutesInvalid ? errorId : undefined}
              className="input w-28"
            />
            <label htmlFor={`project-${project.id}-note`} className="sr-only">
              Progress note
            </label>
            <input
              id={`project-${project.id}-note`}
              placeholder="Note (optional)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="input flex-1"
              onKeyDown={(e) => {
                if (isComposingKeyEvent(e)) return;
                if (e.key === 'Enter') handleLog();
              }}
            />
            <button
              type="button"
              onClick={handleLog}
              disabled={saving || !minutes || parseInt(minutes, 10) <= 0}
              className="bg-primary text-primary-foreground min-h-11 rounded-md px-3 py-1.5 text-xs font-medium disabled:opacity-50"
            >
              Log
            </button>
          </div>
          {error ? (
            <p id={errorId} role="alert" className="text-destructive text-xs">
              {error}
            </p>
          ) : null}
        </div>
      )}
      {shownLogs && shownLogs.length > 0 ? (
        <ul aria-label="Logged work" className="flex flex-col gap-1">
          {shownLogs.map((log) => {
            const day = localDay(log.at);
            const dayLabel = day ? shortDayLabel(day, today) : 'Date unavailable';
            const minutes = workLogMinutes(log.minutes);
            return (
              <li key={log.id} className="group flex items-start gap-2 text-xs">
                <span className="text-subtle-foreground w-20 shrink-0 py-1 font-mono text-[10px]">
                  {dayLabel}
                </span>
                <span className="text-muted-foreground w-12 shrink-0 py-1 font-mono text-[10px]">
                  {minutes}m
                </span>
                <span className="min-w-0 flex-1 py-0.5 wrap-anywhere whitespace-pre-wrap">
                  {log.note}
                </span>
                <RemoveEntryButton
                  kind="work log"
                  name={`${minutes} minutes on ${dayLabel}`}
                  onRemove={(trigger) => void removeLog(log.id, trigger)}
                />
              </li>
            );
          })}
        </ul>
      ) : null}
      {logs && logs.length > RECENT_WORK_LOGS ? (
        <button
          type="button"
          onClick={() => setShowAll((open) => !open)}
          aria-expanded={showAll}
          className="text-primary min-h-9 self-start text-xs font-medium hover:underline"
        >
          {showAll ? 'Show recent work only' : `Show all ${logs.length} work logs`}
        </button>
      ) : null}
      {removeError ? (
        <p role="alert" className="text-destructive text-xs">
          {removeError}
        </p>
      ) : null}
    </section>
  );
}

// ─── Meta / editable fields ───────────────────────────────────────────────────

export function MetaSection({ project, domains }: { project: Project; domains: Domain[] }) {
  // All organizations, not just active ones: a project can still belong to an
  // archived organization, and leaving it out made the picker read "Personal".
  const allOrgs = useLiveQuery(async () =>
    (await getDb().organizations.toArray()).sort(compareOrganizations),
  );
  const orgs = allOrgs && linkOptions(allOrgs, project.orgId);
  // The board passes archived domains too, so its cards can still name them.
  // Offer only the one this project still belongs to: archiving a domain is
  // meant to take it out of the pickers, as the task drawer already does.
  const domainOptions = linkOptions(domains, project.domainId);
  const [error, setError] = useState<string | null>(null);

  // A due date before the start date is rejected, and the controlled date
  // input then snapped back to the saved value with nothing said and the
  // rejection unhandled. Show the validator's reason instead.
  async function set<K extends keyof Project>(key: K, value: Project[K]) {
    setError(null);
    try {
      await updateProject(project.id, { [key]: value } as Partial<Project>);
    } catch (err) {
      setError(saveErrorMessage('Could not save this change.', err));
    }
  }

  async function setOrg(orgId: string) {
    // "Personal" clears the lane with an explicit undefined, which `toRow`
    // sends as SQL null so other devices clear it too. A null here was
    // rejected by both validators, and the rejection went unhandled, so a
    // project could never be moved back to Personal.
    const value = orgId || undefined;
    setError(null);
    try {
      await updateProject(project.id, { orgId: value });
      // orgId is denormalized onto tasks; cascade so lists/calendar move too.
      const tasks = await getDb().tasks.where('projectId').equals(project.id).toArray();
      for (const t of tasks) {
        if (t.deletedAt) continue;
        await updateTask(t.id, { orgId: value });
      }
    } catch (err) {
      setError(saveErrorMessage('Could not change the organization.', err));
    }
  }

  return (
    <section className="flex flex-col gap-2">
      <div className="grid gap-2 text-sm">
        {/* Status */}
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground w-20 text-xs">Status</span>
          <select
            aria-label="Project status"
            value={project.status}
            onChange={(e) => set('status', e.target.value as ProjectStatus)}
            className="input flex-1"
          >
            {/* With no option for a synced status this build does not know,
                the picker showed "Active", and choosing Active fired no change,
                so the project could not be set to it. */}
            {typeof project.status === 'string' && !isProjectStatus(project.status) ? (
              <option value={project.status} disabled>
                {project.status}
              </option>
            ) : null}
            {Object.entries(STATUS_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </div>
        {/* Kind */}
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground w-20 text-xs">Kind</span>
          <select
            aria-label="Project kind"
            value={project.kind}
            onChange={(e) => set('kind', e.target.value as ProjectKind)}
            className="input flex-1"
          >
            {/* As for the status above: with no option for it, an unknown kind
                read "Project", and choosing Project fired no change. */}
            {typeof project.kind === 'string' && !Object.hasOwn(KIND_LABELS, project.kind) ? (
              <option value={project.kind} disabled>
                {project.kind}
              </option>
            ) : null}
            {Object.entries(KIND_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </div>
        {/* Organization */}
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground w-20 text-xs">Org</span>
          <select
            aria-label="Project organization"
            value={project.orgId ?? ''}
            onChange={(e) => void setOrg(e.target.value)}
            className="input flex-1"
          >
            <option value="">Personal</option>
            {(orgs ?? []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.archivedAt ? `${o.name} (archived)` : o.name}
              </option>
            ))}
          </select>
        </div>
        {/* Domain */}
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground w-20 text-xs">Domain</span>
          <select
            aria-label="Project domain"
            value={project.domainId ?? ''}
            onChange={(e) => set('domainId', e.target.value || undefined)}
            className="input flex-1"
          >
            <option value="">- none -</option>
            {domainOptions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.archivedAt ? `${d.name} (archived)` : d.name}
              </option>
            ))}
          </select>
        </div>
        {/* Start date. A due date before it is refused, and with no field for it
            that refusal named a date nobody could see or move. */}
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground w-20 text-xs">Start</span>
          <input
            type="date"
            aria-label="Project start date"
            value={localDay(project.startDate) ?? ''}
            onChange={(e) => set('startDate', e.target.value || undefined)}
            className="input flex-1"
          />
        </div>
        {/* Due date */}
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground w-20 text-xs">Due</span>
          <input
            type="date"
            aria-label="Project due date"
            // A synced dueDate can be a full timestamp, which a date input
            // cannot show.
            value={localDay(project.dueDate) ?? ''}
            onChange={(e) => set('dueDate', e.target.value || undefined)}
            className="input flex-1"
          />
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
    </section>
  );
}

// ─── Main export ──────────────────────────────────────────────────────────────

interface ProjectDetailProps {
  project: Project;
  onClose: () => void;
  domains: Domain[];
}

export function ProjectDetail({ project, onClose, domains }: ProjectDetailProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const openWorkLogger = useAppStore((state) => state.openWorkLogger);

  useBodyScrollLock();
  const isTopLayer = useModalLayer();

  // Move focus into the panel, keep Tab inside it while it is open, and hand
  // focus back to the trigger on close. Matches the help overlay and the work
  // logger dialog.
  useEffect(() => {
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const focusFrame = window.requestAnimationFrame(() => closeButtonRef.current?.focus());

    function onKey(e: KeyboardEvent) {
      if (isComposingKeyEvent(e) || !isTopLayer(e)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      wrapTabFocus(e, panelRef.current);
    }

    window.addEventListener('keydown', onKey);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener('keydown', onKey);
      previousFocusRef.current?.focus();
    };
  }, [isTopLayer, onClose]);

  return (
    <div className="fixed inset-0 z-40 flex items-stretch justify-end">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/20 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden
      />
      {/* Panel */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-detail-title"
        className="border-border bg-background relative z-10 flex h-full w-full max-w-xl flex-col border-l shadow-2xl"
      >
        {/* Header */}
        <div className="hairline flex items-start justify-between border-b px-3 py-3 sm:px-5 sm:py-4">
          <div className="flex items-center gap-2.5">
            <span
              className="size-4 shrink-0 rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.12)]"
              style={{ background: project.color }}
            />
            <div>
              <h2 id="project-detail-title" className="text-[15px] leading-tight font-semibold">
                {project.name}
              </h2>
              <div className="mt-0.5 flex items-center gap-2">
                <span className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
                  {/* A synced row with a missing or unknown kind left this blank,
                      though the board files it as a project. */}
                  {KIND_LABELS[projectBoardKind(project.kind)]}
                </span>
                <span
                  className={cn(
                    'rounded-md border px-1.5 py-0.5 text-[10px] font-semibold',
                    isProjectStatus(project.status)
                      ? STATUS_CLASSES[project.status]
                      : 'border-border bg-bg-sunken text-muted-foreground',
                  )}
                >
                  {/* A synced status this build does not know left the chip empty. */}
                  {isProjectStatus(project.status)
                    ? STATUS_LABELS[project.status]
                    : String(project.status ?? 'Unknown')}
                </span>
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {/* The work logger lists active projects only, so from a finished
                or archived project it saved the task with no project at all.
                The Tasks section below still adds tasks to this project. */}
            {isActiveProject(project) ? (
              <button
                type="button"
                onClick={() => openWorkLogger('task', project.id)}
                className="text-primary hover:bg-primary/10 inline-flex min-h-10 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium"
              >
                <Plus className="size-3.5" aria-hidden />
                Add task
              </button>
            ) : null}
            <button
              ref={closeButtonRef}
              type="button"
              onClick={onClose}
              className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex size-10 shrink-0 items-center justify-center rounded-md"
              aria-label="Close"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 scrollbar-thin overflow-y-auto p-3 sm:p-5">
          <div className="flex flex-col gap-5 sm:gap-6">
            <ProjectSummarySection project={project} />

            <MetaSection project={project} domains={domains} />

            <div className="hairline border-t" />
            <MilestonesSection project={project} />

            <div className="hairline border-t" />
            <ChecklistsSection project={project} />

            <div className="hairline border-t" />
            <LinkedTasksSection project={project} />

            <div className="hairline border-t" />
            <LogWorkSection project={project} />
          </div>
        </div>
      </div>
    </div>
  );
}
