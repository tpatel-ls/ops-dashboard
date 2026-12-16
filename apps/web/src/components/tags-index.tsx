'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { getDb } from '@ops-dashboard/core';
import type { Task } from '@ops-dashboard/core';
import { cn } from '@ops-dashboard/ui';
import { LoadingStatus } from '@/components/loading-status';
import { useAppStore } from '@/lib/app-store';
import { compareTasksByCommitment } from '@/lib/task-dates';
import { matchesTaskTag, safeTaskTags, selectedTagChip, taskTagCounts } from '@/lib/task-query';

const MAX_LISTED_TASKS = 200;

/**
 * The tag list includes finished and archived tasks, but listed them exactly
 * like open work, so a tag looked like it still had everything left to do.
 */
function closedRank(status: Task['status']): number {
  return status === 'archived' ? 2 : status === 'done' ? 1 : 0;
}

function closedLabel(status: Task['status']): string | undefined {
  if (status === 'done') return 'done';
  if (status === 'archived') return 'archived';
  return undefined;
}

export function TagsIndex() {
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const tasks = useLiveQuery(async () => {
    const all = await getDb().tasks.toArray();
    return all.filter((t) => !t.deletedAt);
  });
  const openEdit = useAppStore((s) => s.openEdit);

  const counts = useMemo(() => taskTagCounts(tasks ?? []), [tasks]);
  // A selection outlives its tag when the last task carrying it is edited or
  // deleted. Its chip then disappears, so nothing showed as pressed and the
  // list stayed on "No tasks use #tag" with no chip to tap it off. Treat a tag
  // that no longer exists as no selection.
  const activeTag = selectedTagChip(counts, selectedTag);
  // Open work first, most pressing first, then done, then archived. In database
  // order the oldest tasks came first, so once a tag gathered more than
  // MAX_LISTED_TASKS rows its finished history filled the list and pushed the
  // open tasks into "And N more".
  const visibleTasks = (tasks ?? [])
    .filter((task) => safeTaskTags(task.tags).length > 0 && matchesTaskTag(task, activeTag))
    .sort((a, b) => closedRank(a.status) - closedRank(b.status) || compareTasksByCommitment(a, b));

  // Before the first read, the empty task list made every tag count zero and
  // the page said "No tags yet" to someone who had plenty.
  if (tasks === undefined) {
    return (
      <LoadingStatus label="Loading tags">
        <div className="surface h-40 animate-pulse" />
      </LoadingStatus>
    );
  }

  if (counts.length === 0) {
    return (
      <div className="surface text-muted-foreground flex h-40 items-center justify-center text-sm">
        No tags yet. Add one with #word in any task.
      </div>
    );
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-1.5">
        {counts.map(([tag, count]) => (
          <button
            key={tag}
            type="button"
            onClick={() => setSelectedTag(activeTag === tag ? null : tag)}
            aria-pressed={activeTag === tag}
            // The bare count read as "#urgent 3", with nothing saying what it counts.
            aria-label={`#${tag}, ${count} ${count === 1 ? 'task' : 'tasks'}`}
            className="bg-card hover:bg-accent aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs transition-colors"
          >
            <span className="text-foreground">#{tag}</span>
            <span className="text-subtle-foreground font-mono text-[10px]">{count}</span>
          </button>
        ))}
      </div>
      <div className="surface max-h-[60vh] scrollbar-thin overflow-y-auto p-2">
        <ul className="flex flex-col gap-1">
          {visibleTasks.slice(0, MAX_LISTED_TASKS).map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => openEdit(t.id)}
                className={cn(
                  'hover:bg-accent flex min-h-10 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm',
                  closedLabel(t.status) && 'text-muted-foreground',
                )}
              >
                <span className={cn('truncate', t.status === 'done' && 'line-through')}>
                  {t.title}
                </span>
                {closedLabel(t.status) ? (
                  <span className="text-subtle-foreground shrink-0 text-[10px]">
                    {closedLabel(t.status)}
                  </span>
                ) : null}
                <span className="ml-auto flex max-w-[55%] flex-wrap justify-end gap-1">
                  {safeTaskTags(t.tags).map((tag) => (
                    <span
                      key={tag}
                      className="bg-accent text-accent-foreground rounded px-1.5 py-0.5 font-mono text-[10px]"
                    >
                      #{tag}
                    </span>
                  ))}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {visibleTasks.length > MAX_LISTED_TASKS ? (
          <div className="text-muted-foreground px-2 pt-2 text-xs">
            And {visibleTasks.length - MAX_LISTED_TASKS} more.
            {activeTag ? null : ' Select a tag to narrow the list.'}
          </div>
        ) : null}
        {visibleTasks.length === 0 ? (
          <div className="text-muted-foreground flex min-h-28 items-center justify-center px-4 text-center text-sm">
            No tasks use #{activeTag}.
          </div>
        ) : null}
      </div>
    </div>
  );
}
