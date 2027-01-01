'use client';

import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Bell,
  CalendarClock,
  Check,
  Hash,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { addDays } from 'date-fns';
import { getDb, isoDay, localDay, newId, todayIso } from '@ops-dashboard/core';
import type { ChecklistItem, Priority, RecurrenceRule, Task } from '@ops-dashboard/core';
import { InlineEditForm } from '@/components/inline-edit-form';
import { LoadingStatus } from '@/components/loading-status';
import { useAppStore } from '@/lib/app-store';
import { wrapTabFocus } from '@/lib/focus-trap';
import { useModalLayer } from '@/lib/modal-layer';
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock';
import { useMediaQuery } from '@/lib/use-media-query';
import { useRemovalFocus } from '@/lib/use-removal-focus';
import { useReturnFocus } from '@/lib/use-return-focus';
import {
  availableTask,
  safeChecklistItems,
  safeTaskReminders,
  setTaskStatus,
  softDeleteTask,
  updateTask,
} from '@/lib/tasks';
import { cancelReminder, notificationPermission, scheduleReminder } from '@/lib/notifications';
import { routedTag } from '@/lib/brain-dump-result';
import { timeBlockOnDay } from '@/lib/task-dates';
import {
  taskClockDay,
  taskClockTime,
  taskEndClockDay,
  taskFocusedLabel,
  taskReminderLabel,
  taskRepeatDetail,
  taskRepeatRule,
  taskStartTimePatch,
} from '@/lib/task-presentation';
import { safeTaskTags } from '@/lib/task-query';
import { linkOptions } from '@/lib/link-options';
import { saveErrorMessage } from '@/lib/save-error';
import { useNow } from '@/lib/use-now';
import { useToday } from '@/lib/use-today';
import { cn } from '@ops-dashboard/ui';
import { isComposingKeyEvent } from '@/lib/hotkeys';

const STATUSES: Task['status'][] = ['backlog', 'todo', 'doing', 'blocked', 'done'];
const PRIORITY_LABEL: Record<Priority, string> = { 0: 'None', 1: 'Low', 2: 'Med', 3: 'Urgent' };
const RECURRENCE_OPTIONS = [
  { value: 'none', label: 'No repeat' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  // The recurrence engine, the task validator, and backup import all accept a
  // yearly rule. Without this option a yearly task read "No repeat" here, and
  // choosing "No repeat" fired no change, so its rule could not be cleared.
  { value: 'yearly', label: 'Yearly' },
] as const;

export function TaskEditDrawer() {
  const id = useAppStore((s) => s.editTaskId);
  const close = useAppStore((s) => s.closeEdit);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Below `lg` the drawer is a modal sheet over a dimming backdrop. At `lg`
  // and wider it is a docked master-detail pane: the backdrop becomes a
  // transparent click-through spacer and the list beside it stays usable.
  // Claiming `aria-modal` there told assistive technology that list was
  // inert, so it was skipped while it was plainly still interactive.
  const docked = useMediaQuery('(min-width: 64rem)');
  const task = useLiveQuery(
    async () => (id ? availableTask(await getDb().tasks.get(id)) : null),
    [id],
  );

  // The header's Complete button sits outside the body and its save errors,
  // and it used to fire setTaskStatus and drop the promise. Keyed by task so
  // a failure is not shown again on the next task the drawer opens.
  const [completeError, setCompleteError] = useState<{ id: string; message: string } | null>(null);

  async function complete(taskId: string) {
    setCompleteError(null);
    try {
      await setTaskStatus(taskId, 'done');
    } catch (err) {
      setCompleteError({
        id: taskId,
        message: saveErrorMessage('Could not complete this task.', err),
      });
    }
  }

  // Same condition as `aria-modal` and the Tab trap: hold the page still only
  // while the drawer is actually a modal sheet. Docked, the list beside it is
  // meant to stay scrollable.
  useBodyScrollLock(Boolean(id) && !docked);
  const isTopLayer = useModalLayer(id);

  useEffect(() => {
    if (!id) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const focusFrame = window.requestAnimationFrame(() => closeButtonRef.current?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      if (isComposingKeyEvent(event) || !isTopLayer(event)) return;
      if (event.key === 'Escape') {
        close();
        return;
      }
      // Only while it is actually modal: trapping Tab in the docked pane
      // would strand the keyboard there with the list still on screen.
      if (!docked) wrapTabFocus(event, panelRef.current);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [close, docked, id, isTopLayer]);

  if (!id) return null;

  return (
    <div className="fixed inset-0 z-40 flex lg:pointer-events-none" onClick={close}>
      {/* On phone: a dimming modal backdrop. On tablet (lg+): a transparent,
          click-through spacer so the list stays visible + interactive beside the
          docked detail pane (master-detail). */}
      <div className="flex-1 bg-black/40 backdrop-blur-sm lg:bg-transparent lg:backdrop-blur-none" />
      <div
        ref={panelRef}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal={docked ? undefined : true}
        aria-label="Edit task"
        className="surface pointer-events-auto relative h-full w-full max-w-md scrollbar-thin overflow-y-auto rounded-none border-y-0 border-r-0 lg:border-l lg:shadow-2xl"
      >
        <header className="border-hairline bg-card/95 sticky top-0 z-10 flex min-h-14 items-center justify-between gap-2 border-b px-4 backdrop-blur sm:px-5">
          <h2 className="text-subtle-foreground text-xs font-semibold uppercase">Edit task</h2>
          <div className="flex items-center gap-1">
            {task && task.status !== 'done' ? (
              <button
                type="button"
                onClick={() => void complete(task.id)}
                className="text-success hover:bg-success/10 inline-flex min-h-11 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium sm:min-h-9"
              >
                <Check className="size-3.5" aria-hidden />
                Complete
              </button>
            ) : null}
            <button
              ref={closeButtonRef}
              type="button"
              onClick={close}
              className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex size-11 items-center justify-center rounded-md sm:size-9"
              aria-label="Close"
            >
              <X className="size-4" />
            </button>
          </div>
        </header>
        {completeError && completeError.id === id ? (
          <p role="alert" className="text-destructive px-4 pt-4 text-xs sm:px-5">
            {completeError.message}
          </p>
        ) : null}
        {task === undefined ? (
          <LoadingStatus label="Loading task">
            <div className="text-muted-foreground p-6 text-sm">Loading...</div>
          </LoadingStatus>
        ) : task ? (
          <DrawerBody key={task.id} task={task} onClose={close} />
        ) : (
          <div className="text-muted-foreground p-6 text-sm">Task not found.</div>
        )}
      </div>
    </div>
  );
}

/**
 * Title and notes edits not yet saved by a blur. A blank title is skipped, as
 * on blur, because `updateTask` rejects it.
 */
function pendingDraftPatch(
  latest: { title: string; notes: string },
  saved: { title: string; notes: string },
): Partial<Pick<Task, 'title' | 'notes'>> | null {
  const patch: Partial<Pick<Task, 'title' | 'notes'>> = {};
  if (latest.title !== saved.title && latest.title.trim()) patch.title = latest.title;
  if (latest.notes !== saved.notes) patch.notes = latest.notes;
  return Object.keys(patch).length > 0 ? patch : null;
}

function DrawerBody({ task, onClose }: { task: Task; onClose: () => void }) {
  const allProjects = useLiveQuery(async () => getDb().projects.toArray());
  const allDomains = useLiveQuery(async () => getDb().domains.toArray());
  const projects = allProjects && linkOptions(allProjects, task.projectId);
  const domains = allDomains && linkOptions(allDomains, task.domainId);
  const contentItems = useLiveQuery(async () =>
    getDb()
      .content.filter((c) => !c.deletedAt)
      .toArray(),
  );

  const [draftTitle, setDraftTitle] = useState(task.title);
  const [draftNotes, setDraftNotes] = useState(task.notes ?? '');
  // Title and notes save on blur, but Escape closes the drawer without
  // blurring the field, so the typing in progress was dropped. Keep the latest
  // drafts and what was last saved, and save any difference on unmount.
  const latestDrafts = useRef({ title: task.title, notes: task.notes ?? '' });
  const savedDrafts = useRef({ title: task.title, notes: task.notes ?? '' });
  useEffect(() => {
    latestDrafts.current = { title: draftTitle, notes: draftNotes };
  }, [draftTitle, draftNotes]);
  // Follow a title or notes change that arrives while the drawer is open (from
  // another device, say) unless the field holds an edit of its own. The old
  // text stayed on screen, and leaving the field, even untouched, saved it back
  // over the newer one.
  const savedTitle = task.title;
  const savedNotes = task.notes ?? '';
  useEffect(() => {
    if (latestDrafts.current.title !== savedDrafts.current.title) return;
    savedDrafts.current = { ...savedDrafts.current, title: savedTitle };
    setDraftTitle(savedTitle);
  }, [savedTitle]);
  useEffect(() => {
    if (latestDrafts.current.notes !== savedDrafts.current.notes) return;
    savedDrafts.current = { ...savedDrafts.current, notes: savedNotes };
    setDraftNotes(savedNotes);
  }, [savedNotes]);
  const taskId = task.id;
  useEffect(
    () => () => {
      const pending = pendingDraftPatch(latestDrafts.current, savedDrafts.current);
      // The drawer is gone, so there is nowhere to show a rejection.
      if (pending) void updateTask(taskId, pending).catch(() => undefined);
    },
    [taskId],
  );
  const [tagDraft, setTagDraft] = useState('');
  const [reminderDraft, setReminderDraft] = useState('');
  const [checklistDraft, setChecklistDraft] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  // The quick dates follow the clock: computed at render, a drawer left open
  // past midnight filed "Today" under yesterday and marked the wrong button.
  const today = useToday();
  // A reminder that has gone off stays in the task's list (the ticker marks
  // only its own scheduled copy delivered), so tell it apart from one to come.
  const now = useNow();
  // The ticker fires nothing without notification permission, so a reminder
  // added here would silently never go off. Read once per open drawer: the
  // drawer is only rendered in the browser, after a task was picked.
  const [permission] = useState(notificationPermission);

  // Removing a tag, reminder, or step takes the focused button with it, and
  // focus fell to the page body, outside the drawer's focus trap.
  const { containerRef, remember, forget } = useRemovalFocus<HTMLDivElement>(task);

  async function saveRemoval(trigger: HTMLElement, patch: Partial<Task>): Promise<boolean> {
    remember(trigger);
    const saved = await save(patch);
    if (!saved) forget();
    return saved;
  }

  // Every field saves as it changes, and `updateTask` throws on input it
  // rejects (an end time before the start, text past its length limit).
  // Unhandled, the edit silently did not stick.
  async function save(patch: Partial<Task>): Promise<boolean> {
    setSaveError(null);
    try {
      await updateTask(task.id, patch);
      return true;
    } catch (err) {
      setSaveError(saveErrorMessage('Could not save that change.', err));
      return false;
    }
  }

  async function saveStatus(status: Task['status']): Promise<void> {
    setSaveError(null);
    try {
      await setTaskStatus(task.id, status);
    } catch (err) {
      setSaveError(saveErrorMessage('Could not change the status.', err));
    }
  }

  /** A new day carries the task's time block with it (see `timeBlockOnDay`). */
  function saveDay(day: string | undefined): Promise<boolean> {
    return save({ scheduledFor: day, ...timeBlockOnDay(task, day) });
  }

  // A time on an unscheduled task is placed on today, as quick add would
  // place it. Record that day too: with only the time saved, the calendar
  // showed the block today while the date field, the task lists, and the
  // Today view still treated the task as unscheduled.
  function withClockDay(patch: Partial<Task>, day: string): Partial<Task> {
    return task.scheduledFor ? patch : { ...patch, scheduledFor: day };
  }

  // A synced scheduledFor can be a full timestamp, which a date input cannot
  // show and which never equals a quick date, so read it as its local day.
  const scheduledDay = localDay(task.scheduledFor);
  const currentRecurrence = task.recurrence?.freq ?? 'none';
  const repeatDetail = taskRepeatDetail(task.recurrence, today);
  const focusedLabel = taskFocusedLabel(task.actualMinutes);
  const tags = safeTaskTags(task.tags);
  const reminders = safeTaskReminders(task.reminders);
  const checklist = safeChecklistItems(task.checklist);

  return (
    <>
      {
        <div
          ref={containerRef}
          tabIndex={-1}
          className="space-y-5 p-4 outline-none sm:space-y-6 sm:p-5"
        >
          {saveError ? (
            <p role="alert" className="text-destructive text-xs">
              {saveError}
            </p>
          ) : null}
          {/* Title + notes */}
          <div>
            <div className="flex items-start gap-2">
              <input
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                onBlur={() => {
                  // `updateTask` rejects a blank title. Without the revert the
                  // cleared field kept reading blank while the task silently
                  // kept its old title.
                  if (!draftTitle.trim()) {
                    setDraftTitle(task.title);
                    return;
                  }
                  if (draftTitle !== task.title) {
                    savedDrafts.current = { ...savedDrafts.current, title: draftTitle };
                    void save({ title: draftTitle });
                  }
                }}
                aria-label="Task title"
                className="w-full bg-transparent text-xl font-semibold tracking-tight outline-none"
                placeholder="Untitled"
              />
              {/* Star toggle */}
              <button
                type="button"
                onClick={() => save({ starred: !task.starred })}
                aria-label={task.starred ? 'Unstar task' : 'Star task'}
                className={cn(
                  'mt-1 shrink-0 rounded-md p-1 transition-colors',
                  task.starred
                    ? 'text-warning hover:text-warning/70'
                    : 'text-subtle-foreground hover:text-foreground',
                )}
              >
                <Star className="size-4" fill={task.starred ? 'currentColor' : 'none'} />
              </button>
            </div>
            <textarea
              value={draftNotes}
              onChange={(e) => setDraftNotes(e.target.value)}
              onBlur={() => {
                if (draftNotes === (task.notes ?? '')) return;
                savedDrafts.current = { ...savedDrafts.current, notes: draftNotes };
                void save({ notes: draftNotes });
              }}
              className="text-muted-foreground mt-2 w-full resize-none bg-transparent text-sm outline-none"
              rows={3}
              aria-label="Task notes"
              placeholder="Notes (markdown)"
            />
          </div>

          <Section title="Status">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Task status">
              {STATUSES.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={task.status === s}
                  onClick={() => void saveStatus(s)}
                  className={cn(
                    'rounded-md border px-2.5 py-1 text-xs capitalize',
                    task.status === s
                      ? 'border-primary bg-primary/10 text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {s}
                </button>
              ))}
            </div>
          </Section>

          <Section title="Priority">
            <div className="flex gap-1.5" role="group" aria-label="Task priority">
              {([0, 1, 2, 3] as Priority[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={task.priority === p}
                  onClick={() => save({ priority: p })}
                  className={cn(
                    'rounded-md border px-3 py-1 text-xs',
                    task.priority === p
                      ? 'border-primary bg-primary/10 text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {PRIORITY_LABEL[p]}
                </button>
              ))}
            </div>
          </Section>

          <Section title="Schedule" icon={<CalendarClock className="size-3.5" />}>
            <div
              className="mb-2 flex flex-wrap gap-1.5"
              role="group"
              aria-label="Quick schedule task"
            >
              {[
                { label: 'Today', value: today },
                { label: 'Tomorrow', value: isoDay(addDays(new Date(`${today}T00:00:00`), 1)) },
                { label: 'Clear date', value: undefined },
              ].map((option) => (
                <button
                  key={option.label}
                  type="button"
                  aria-pressed={scheduledDay === option.value}
                  onClick={() => saveDay(option.value)}
                  className={cn(
                    'min-h-9 rounded-md border px-2.5 text-xs font-medium transition-colors',
                    scheduledDay === option.value
                      ? 'border-primary bg-primary/10 text-foreground'
                      : 'bg-card text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Date">
                <input
                  type="date"
                  aria-label="Task scheduled date"
                  value={scheduledDay ?? ''}
                  onChange={(e) => saveDay(e.target.value || undefined)}
                  className="input"
                />
              </Field>
              <Field label="Estimate (m)">
                <input
                  type="number"
                  min={0}
                  step={1}
                  inputMode="numeric"
                  value={task.estimateMinutes ?? ''}
                  onChange={(e) =>
                    save({
                      estimateMinutes: e.target.value ? Number(e.target.value) : undefined,
                    })
                  }
                  className="input"
                />
              </Field>
              <Field label="Start">
                <input
                  type="time"
                  value={taskClockTime(task.startAt)}
                  onChange={(e) => {
                    const day = taskClockDay(task, todayIso());
                    const patch = taskStartTimePatch(task, day, e.target.value);
                    void save(e.target.value ? withClockDay(patch, day) : patch);
                  }}
                  className="input"
                />
              </Field>
              <Field label="End">
                <input
                  type="time"
                  value={taskClockTime(task.endAt)}
                  onChange={(e) => {
                    const day = taskEndClockDay(task, todayIso());
                    if (!e.target.value) {
                      void save({ endAt: undefined });
                      return;
                    }
                    const endAt = new Date(`${day}T${e.target.value}:00`).toISOString();
                    void save(withClockDay({ endAt }, day));
                  }}
                  className="input"
                />
              </Field>
            </div>
            {focusedLabel ? (
              <p className="text-subtle-foreground mt-2 text-[11px]">{focusedLabel}</p>
            ) : null}
          </Section>

          {/* Recurrence */}
          <Section title="Repeat" icon={<RefreshCw className="size-3.5" />}>
            <select
              aria-label="Repeat"
              aria-describedby={repeatDetail ? 'task-repeat-detail' : undefined}
              value={currentRecurrence}
              onChange={(e) => {
                const val = e.target.value;
                if (val === 'none') {
                  save({ recurrence: undefined });
                } else {
                  save({ recurrence: taskRepeatRule(task, val as RecurrenceRule['freq']) });
                }
              }}
              className="input w-full"
            >
              {RECURRENCE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            {repeatDetail ? (
              <p id="task-repeat-detail" className="text-subtle-foreground mt-2 text-[11px]">
                {repeatDetail}
              </p>
            ) : null}
          </Section>

          {/* Domain */}
          <Section title="Domain">
            <select
              aria-label="Domain"
              value={task.domainId ?? ''}
              onChange={(e) => save({ domainId: e.target.value || undefined })}
              className="input w-full"
            >
              <option value="">No domain</option>
              {domains?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.archivedAt ? `${d.name} (archived)` : d.name}
                </option>
              ))}
            </select>
          </Section>

          {/* Project */}
          <Section title="Project">
            <select
              aria-label="Project"
              value={task.projectId ?? ''}
              onChange={(e) => {
                const pid = e.target.value;
                const proj = pid ? projects?.find((p) => p.id === pid) : undefined;
                // The task's org lane follows its project. A cleared link is
                // an explicit undefined, which `toRow` sends as SQL null so it
                // clears on other devices too. A null here was rejected by
                // `updateTask`, so "No project" never saved.
                void save({ projectId: pid || undefined, orgId: proj?.orgId });
              }}
              className="input w-full"
            >
              <option value="">No project</option>
              {projects?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.archivedAt ? `${p.name} (archived)` : p.name}
                </option>
              ))}
            </select>
          </Section>

          {/* Content link */}
          <Section title="Content" icon={<Link2 className="size-3.5" />}>
            <select
              aria-label="Content link"
              value={task.contentId ?? ''}
              onChange={(e) => save({ contentId: e.target.value || undefined })}
              className="input w-full"
            >
              <option value="">No content link</option>
              {contentItems?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </Section>

          <Section title="Tags" icon={<Hash className="size-3.5" />}>
            <div className="flex flex-wrap items-center gap-1.5">
              {tags.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={(event) =>
                    void saveRemoval(event.currentTarget, { tags: tags.filter((x) => x !== t) })
                  }
                  data-removal-focus="tag"
                  aria-label={`Remove tag ${t}`}
                  className="group bg-accent text-accent-foreground hover:bg-destructive/10 hover:text-destructive inline-flex min-h-8 items-center gap-1 rounded-full px-2 py-0.5 text-[11px]"
                >
                  #{t}
                  <X
                    className="size-2.5 opacity-100 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100"
                    aria-hidden
                  />
                </button>
              ))}
              <input
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (isComposingKeyEvent(e)) return;
                  if (e.key === 'Enter' && tagDraft.trim()) {
                    e.preventDefault();
                    const t = routedTag(tagDraft.trim().replace(/^#/, ''));
                    // Clear the field only once the tag is saved, so a
                    // rejected one stays put to be corrected.
                    if (tags.includes(t)) {
                      setTagDraft('');
                    } else {
                      void save({ tags: [...tags, t] }).then((ok) => ok && setTagDraft(''));
                    }
                  }
                }}
                placeholder="add tag"
                aria-label="Add tag"
                className="placeholder:text-subtle-foreground min-h-9 min-w-24 bg-transparent text-xs outline-none"
              />
            </div>
          </Section>

          <Section title="Reminders" icon={<Bell className="size-3.5" />}>
            <div className="flex flex-col gap-1.5">
              {permission === 'granted' ? null : (
                <p className="text-muted-foreground text-xs">
                  {permission === 'unsupported'
                    ? 'This browser cannot show notifications, so reminders will not go off here.'
                    : 'Notifications are off on this device, so reminders will not go off here. Turn them on in Settings.'}
                </p>
              )}
              {reminders.map((r) => (
                <div
                  key={r.id}
                  className="border-hairline bg-input flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs"
                >
                  <span className="font-mono">
                    {taskReminderLabel(r.triggerAt)}
                    {Date.parse(r.triggerAt) <= now.getTime() ? (
                      <span className="text-subtle-foreground font-sans"> (past)</span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    data-removal-focus="reminder"
                    onClick={async (event) => {
                      // Take it off the task first. Deleting the scheduled
                      // reminder first and then failing the save left one
                      // still listed that would never fire, and a failed
                      // delete was an unhandled rejection with nothing said.
                      const remaining = reminders.filter((x) => x.id !== r.id);
                      if (!(await saveRemoval(event.currentTarget, { reminders: remaining }))) {
                        return;
                      }
                      try {
                        await cancelReminder(r.id);
                      } catch (err) {
                        setSaveError(
                          saveErrorMessage(
                            'Removed the reminder, but it may still go off on this device.',
                            err,
                          ),
                        );
                      }
                    }}
                    className="text-subtle-foreground hover:text-destructive"
                    aria-label={`Cancel reminder: ${taskReminderLabel(r.triggerAt)}`}
                  >
                    <X className="size-3" />
                  </button>
                </div>
              ))}
              <div className="flex items-center gap-2">
                <input
                  type="datetime-local"
                  aria-label="Reminder date and time"
                  value={reminderDraft}
                  onChange={(e) => setReminderDraft(e.target.value)}
                  className="input flex-1"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!reminderDraft) return;
                    // `scheduleReminder` rejects a done or archived task and a
                    // time it cannot parse. Unhandled, the click did nothing.
                    setSaveError(null);
                    let reminder;
                    try {
                      reminder = await scheduleReminder(task.id, reminderDraft);
                    } catch (err) {
                      setSaveError(saveErrorMessage('Could not add this reminder.', err));
                      return;
                    }
                    if (!(await save({ reminders: [...reminders, reminder] }))) {
                      // Do not leave a reminder that fires but is not listed.
                      await cancelReminder(reminder.id);
                      return;
                    }
                    setReminderDraft('');
                  }}
                  className="kbd"
                  aria-label="Add reminder"
                >
                  <Plus className="size-3" />
                </button>
              </div>
            </div>
          </Section>

          <Section title="Checklist">
            <div className="flex flex-col gap-1.5">
              {checklist.map((item) => (
                <ChecklistRow
                  key={item.id}
                  checklist={checklist}
                  item={item}
                  onSave={(next) => void save({ checklist: next })}
                  onRemove={(trigger) =>
                    void saveRemoval(trigger, {
                      checklist: checklist.filter((c) => c.id !== item.id),
                    })
                  }
                  onRename={(text) =>
                    updateTask(task.id, {
                      checklist: checklist.map((c) => (c.id === item.id ? { ...c, text } : c)),
                    })
                  }
                />
              ))}
              <div className="flex items-center gap-2">
                <input
                  value={checklistDraft}
                  onChange={(e) => setChecklistDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (isComposingKeyEvent(e)) return;
                    if (e.key === 'Enter' && checklistDraft.trim()) {
                      e.preventDefault();
                      const next: ChecklistItem[] = [
                        ...checklist,
                        { id: newId(), text: checklistDraft.trim(), done: false },
                      ];
                      // A step past the 500 character limit is rejected;
                      // keep it in the field instead of discarding it.
                      void save({ checklist: next }).then((ok) => ok && setChecklistDraft(''));
                    }
                  }}
                  aria-label="New checklist step"
                  placeholder="New step"
                  className="input flex-1"
                />
              </div>
            </div>
          </Section>

          <DeleteTaskButton id={task.id} onDeleted={onClose} />
        </div>
      }
    </>
  );
}

// A task carries notes, a checklist, and reminders, and nothing in the app
// restores a deleted one, so deleting takes a second activation like notes,
// journal entries, and whiteboards do.
export function DeleteTaskButton({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const [confirming, setConfirming] = useState(false);
  // The delete used to be fired and forgotten while the drawer closed at
  // once, so a rejected write was an unhandled rejection and the task simply
  // came back in its list with nothing said. Close only once it is stored.
  const [error, setError] = useState<string | null>(null);

  async function handleDelete() {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setError(null);
    try {
      await softDeleteTask(id);
    } catch (err) {
      setConfirming(false);
      setError(saveErrorMessage('Could not delete this task.', err));
      return;
    }
    onDeleted();
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={() => void handleDelete()}
        onBlur={() => setConfirming(false)}
        aria-label={confirming ? 'Delete task. Activate again to confirm' : undefined}
        className={cn(
          'inline-flex items-center gap-2 text-xs',
          confirming
            ? 'bg-destructive text-destructive-foreground rounded-md px-2 py-1 font-medium'
            : 'text-destructive hover:underline',
        )}
      >
        <Trash2 className="size-3.5" aria-hidden />
        {confirming ? 'Click again to delete' : 'Delete task'}
      </button>
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div>
      <h3 className="text-subtle-foreground mb-1.5 flex items-center gap-2 font-mono text-[10px] tracking-[0.18em] uppercase">
        {icon}
        {title}
      </h3>
      {children}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="text-subtle-foreground flex flex-col gap-1 text-[10px]">
      {label}
      {children}
    </label>
  );
}

// The row hands its new checklist to the drawer's `save`, so a failed write
// shows the drawer's save error. It used to call setChecklist and drop the
// promise, which left a refused toggle or removal unreported.
function ChecklistRow({
  checklist,
  item,
  onSave,
  onRemove,
  onRename,
}: {
  checklist: ChecklistItem[];
  item: ChecklistItem;
  onSave: (checklist: ChecklistItem[]) => void;
  onRemove: (trigger: HTMLElement) => void;
  onRename: (text: string) => Promise<unknown>;
}) {
  // A step could not be corrected: fixing a typo meant removing it and adding
  // it again at the end. Holds the text the form opened with, or null.
  const [opened, setOpened] = useState<string | null>(null);
  const editButtonRef = useReturnFocus<HTMLButtonElement>(opened !== null);
  const [text, setText] = useState('');

  if (opened !== null) {
    return (
      <InlineEditForm
        label={`Edit step: ${opened}`}
        canSave={Boolean(text.trim())}
        failure="Could not save this step. Your text is still here."
        onSave={async () => {
          if (text !== opened) await onRename(text.trim());
        }}
        onDone={() => setOpened(null)}
      >
        <input
          className="input"
          aria-label="Checklist step"
          autoFocus
          required
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </InlineEditForm>
    );
  }

  return (
    <div className="flex min-h-10 items-center gap-2">
      <button
        type="button"
        onClick={() => {
          onSave(checklist.map((c) => (c.id === item.id ? { ...c, done: !c.done } : c)));
        }}
        className={cn(
          'inline-flex size-9 shrink-0 items-center justify-center rounded-md border',
          item.done ? 'border-primary bg-primary' : 'border-border-strong',
        )}
        aria-label={`${item.done ? 'Mark incomplete' : 'Complete'} ${item.text}`}
      >
        {item.done ? <Check className="size-3.5" aria-hidden /> : null}
      </button>
      <span className={cn('flex-1 text-sm', item.done && 'text-muted-foreground line-through')}>
        {item.text}
      </span>
      <button
        ref={editButtonRef}
        type="button"
        onClick={() => {
          setText(item.text);
          setOpened(item.text);
        }}
        className="text-subtle-foreground hover:bg-accent hover:text-foreground inline-flex size-9 shrink-0 items-center justify-center rounded-md"
        aria-label={`Edit step: ${item.text}`}
      >
        <Pencil className="size-3" aria-hidden />
      </button>
      <button
        type="button"
        onClick={(event) => onRemove(event.currentTarget)}
        data-removal-focus="step"
        className="text-subtle-foreground hover:bg-destructive/10 hover:text-destructive inline-flex size-9 shrink-0 items-center justify-center rounded-md"
        aria-label={`Remove ${item.text}`}
      >
        <X className="size-3" />
      </button>
    </div>
  );
}
