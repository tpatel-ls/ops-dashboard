'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useId, useState } from 'react';
import { useReturnFocus } from '@/lib/use-return-focus';
import { Archive, Boxes, ChevronRight, ListTodo, Pencil, Plus, X } from 'lucide-react';
import { getDb } from '@ops-dashboard/core';
import type { Domain } from '@ops-dashboard/core';
import {
  archiveDomain,
  restoreDomain,
  compareDomains,
  countDomainWork,
  type DomainWorkCounts,
  createDomain,
  updateDomain,
} from '@/lib/domains';
import { cn } from '@ops-dashboard/ui';
import { saveErrorMessage } from '@/lib/save-error';
import { LoadingStatus } from '@/components/loading-status';
import { useRemovalFocus, type RemovalFocus } from '@/lib/use-removal-focus';
import { countLabel } from '@/lib/count-label';

const PRESET_COLORS = [
  { label: 'Amber', value: 'oklch(0.65 0.18 38)' },
  { label: 'Sage', value: 'oklch(0.65 0.16 150)' },
  { label: 'Sky', value: 'oklch(0.62 0.16 200)' },
  { label: 'Violet', value: 'oklch(0.65 0.18 280)' },
  { label: 'Rose', value: 'oklch(0.68 0.18 350)' },
  { label: 'Sand', value: 'oklch(0.72 0.08 80)' },
  { label: 'Slate', value: 'oklch(0.55 0.03 260)' },
  { label: 'Teal', value: 'oklch(0.7 0.18 175)' },
];

function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    // The selected swatch was marked only by a ring, so a screen reader heard
    // eight identical "Select ..." buttons with no hint which one was chosen.
    <div role="group" aria-label="Domain color" className="flex flex-wrap gap-2">
      {PRESET_COLORS.map((c) => (
        <button
          key={c.value}
          type="button"
          title={c.label}
          aria-label={`Select ${c.label}`}
          aria-pressed={value === c.value}
          onClick={() => onChange(c.value)}
          className={cn(
            'ring-offset-background size-8 rounded-full ring-2 ring-offset-2 transition-all',
            value === c.value ? 'ring-foreground scale-110' : 'ring-transparent hover:scale-105',
          )}
          style={{ background: c.value }}
        />
      ))}
    </div>
  );
}

interface DomainFormProps {
  initial?: Domain;
  onSave: (name: string, color: string, description: string) => Promise<void>;
  onCancel: () => void;
}

export function DomainForm({ initial, onSave, onCancel }: DomainFormProps) {
  const titleId = useId();
  const [name, setName] = useState(initial?.name ?? '');
  const [color, setColor] = useState(initial?.color ?? PRESET_COLORS[0]!.value);
  const [description, setDescription] = useState(initial?.description ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(name.trim(), color, description.trim());
    } catch (err) {
      setError(saveErrorMessage('Could not save this domain. Your changes are still here.', err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      aria-labelledby={titleId}
      className="surface flex flex-col gap-3 p-4"
    >
      <div
        id={titleId}
        className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase"
      >
        {initial ? 'Edit domain' : 'New domain'}
      </div>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Domain name"
        aria-label="Domain name"
        className="input"
        autoFocus
      />
      <textarea
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Description (optional)"
        aria-label="Domain description"
        rows={2}
        className="input resize-none"
      />
      <div>
        <div className="text-muted-foreground mb-2 text-xs">Color</div>
        <ColorPicker value={color} onChange={setColor} />
      </div>
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="text-muted-foreground hover:bg-accent hover:text-foreground h-10 rounded-md px-3 text-xs"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving || !name.trim()}
          className="bg-primary text-primary-foreground h-10 rounded-md px-3 text-xs font-medium disabled:opacity-50"
        >
          {initial ? 'Save' : 'Create'}
        </button>
      </div>
    </form>
  );
}

function DomainCard({
  domain,
  counts,
  removalFocus,
}: {
  domain: Domain;
  counts: DomainWorkCounts;
  removalFocus?: RemovalFocus;
}) {
  // The domain as it was when the form opened, or null while it is closed.
  const [opened, setOpened] = useState<Domain | null>(null);
  const editButtonRef = useReturnFocus<HTMLButtonElement>(opened !== null);

  // Archiving takes the domain out of every picker, so ask for a second
  // activation like a delete does.
  const [confirmingArchive, setConfirmingArchive] = useState(false);

  // The archive used to be fired and forgotten, so a rejected write was an
  // unhandled rejection and the domain simply stayed with nothing said.
  const [archiveError, setArchiveError] = useState<string | null>(null);

  async function handleArchive(trigger: HTMLButtonElement) {
    if (!confirmingArchive) {
      setConfirmingArchive(true);
      return;
    }
    setConfirmingArchive(false);
    setArchiveError(null);
    // An archived domain leaves the active list and takes the focused button
    // with it.
    removalFocus?.remember(trigger);
    try {
      await archiveDomain(domain.id);
    } catch (err) {
      removalFocus?.forget();
      setArchiveError(saveErrorMessage('Could not archive this domain.', err));
    }
  }

  async function handleRestore(trigger: HTMLButtonElement) {
    setArchiveError(null);
    // A restored domain leaves the archived list the same way.
    removalFocus?.remember(trigger);
    try {
      await restoreDomain(domain.id);
    } catch (err) {
      removalFocus?.forget();
      setArchiveError(saveErrorMessage('Could not restore this domain.', err));
    }
  }

  if (opened) {
    return (
      <DomainForm
        initial={opened}
        onSave={async (name, color, description) => {
          // Save only what was edited here. Sending every field put the values
          // the form opened with back over a change that had synced in since,
          // so recoloring a domain could undo a rename from another device.
          await updateDomain(domain.id, {
            ...(name !== opened.name ? { name } : {}),
            ...(color !== opened.color ? { color } : {}),
            ...(description !== (opened.description ?? '')
              ? { description: description || undefined }
              : {}),
          });
          setOpened(null);
        }}
        onCancel={() => setOpened(null)}
      />
    );
  }

  return (
    <div
      className={cn(
        'surface-flat group flex items-start gap-3 px-4 py-3',
        domain.archivedAt && 'opacity-60',
      )}
    >
      <span
        aria-hidden
        className="mt-0.5 size-4 shrink-0 rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.12)]"
        style={{ background: domain.color }}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-[14px] leading-5 font-medium">{domain.name}</span>
          {domain.archivedAt ? (
            <span className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
              archived
            </span>
          ) : null}
        </div>
        {domain.description ? (
          <p className="text-muted-foreground mt-0.5 text-xs whitespace-pre-wrap">
            {domain.description}
          </p>
        ) : null}
        <div className="text-subtle-foreground mt-2 flex flex-wrap items-center gap-3 text-[11px]">
          <span className="inline-flex items-center gap-1">
            <Boxes className="size-3" aria-hidden />
            {countLabel(counts.projects, 'project')}
          </span>
          <span className="inline-flex items-center gap-1">
            <ListTodo className="size-3" aria-hidden />
            {countLabel(counts.tasks, 'open task')}
          </span>
        </div>
        {archiveError ? (
          <p role="alert" className="text-destructive mt-2 text-xs">
            {archiveError}
          </p>
        ) : null}
      </div>
      {!domain.archivedAt ? (
        <div className="flex items-center gap-1 sm:opacity-0 sm:transition-opacity sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
          <button
            ref={editButtonRef}
            type="button"
            onClick={() => setOpened(domain)}
            className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex size-9 items-center justify-center rounded-md"
            aria-label={`Edit ${domain.name}`}
          >
            <Pencil className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={(event) => void handleArchive(event.currentTarget)}
            onBlur={() => setConfirmingArchive(false)}
            data-removal-focus
            className={cn(
              'inline-flex size-9 items-center justify-center rounded-md',
              confirmingArchive
                ? 'bg-destructive text-destructive-foreground'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
            aria-label={
              confirmingArchive
                ? `Archive ${domain.name}. Activate again to confirm`
                : `Archive ${domain.name}`
            }
            title={confirmingArchive ? 'Click again to confirm' : 'Archive'}
          >
            <Archive className="size-3.5" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={(event) => void handleRestore(event.currentTarget)}
          data-removal-focus="restore"
          aria-label={`Restore ${domain.name}`}
          className="text-muted-foreground hover:bg-accent hover:text-foreground h-9 shrink-0 rounded-md px-3 text-xs"
        >
          Restore
        </button>
      )}
    </div>
  );
}

export function DomainsView() {
  const [creating, setCreating] = useState(false);
  // Cancel and Escape remove the form with the focus in it.
  const newButtonRef = useReturnFocus<HTMLButtonElement>(creating);
  const [showArchived, setShowArchived] = useState(false);

  // Each card used to run its own live query over every project and task, so
  // one task edit re-read both tables once per domain, and until those reads
  // resolved every card said "0 projects" and "0 open tasks". Read them once
  // with the domains instead.
  const data = useLiveQuery(async () => {
    const db = getDb();
    const [all, projects, tasks] = await Promise.all([
      db.domains.toArray(),
      db.projects.toArray(),
      db.tasks.toArray(),
    ]);
    const domains = all.filter((d) => !d.deletedAt).sort(compareDomains);
    const counts = new Map(domains.map((d) => [d.id, countDomainWork(d.id, projects, tasks)]));
    return { domains, counts };
  });
  const domains = data?.domains;
  const countsOf = (id: string) => data?.counts.get(id) ?? { projects: 0, tasks: 0 };

  const active = domains?.filter((d) => !d.archivedAt) ?? [];
  const archived = domains?.filter((d) => d.archivedAt) ?? [];
  const { containerRef, remember, forget } = useRemovalFocus<HTMLDivElement>(domains);

  return (
    <div ref={containerRef} tabIndex={-1} className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <span className="text-muted-foreground text-sm">
          {active.length} active domain{active.length !== 1 ? 's' : ''}
        </span>
        <button
          ref={newButtonRef}
          type="button"
          aria-expanded={creating}
          onClick={() => setCreating((v) => !v)}
          className={cn(
            'inline-flex h-10 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors',
            creating
              ? 'bg-bg-sunken text-muted-foreground'
              : 'bg-primary text-primary-foreground hover:opacity-90',
          )}
        >
          {creating ? <X className="size-3.5" /> : <Plus className="size-3.5" />}
          {creating ? 'Cancel' : 'New domain'}
        </button>
      </div>

      {creating ? (
        <DomainForm
          onSave={async (name, color, description) => {
            await createDomain({
              name,
              color,
              description: description || undefined,
              order: Date.now(),
            });
            setCreating(false);
          }}
          onCancel={() => setCreating(false)}
        />
      ) : null}

      {domains === undefined ? (
        <LoadingStatus label="Loading domains">
          <ul className="flex flex-col gap-1.5">
            {Array.from({ length: 3 }).map((_, i) => (
              <li
                key={i}
                className="surface-flat h-16 animate-pulse"
                style={{ animationDelay: `${i * 80}ms` }}
              />
            ))}
          </ul>
        </LoadingStatus>
      ) : active.length === 0 && !creating ? (
        <div className="surface flex h-60 flex-col items-center justify-center gap-2 text-center">
          <div className="text-subtle-foreground font-mono text-[10px] tracking-[0.22em] uppercase">
            domains
          </div>
          <h2 className="text-xl font-semibold tracking-tight">A clean slate.</h2>
          <p className="text-muted-foreground max-w-md text-sm">
            Create a work area to group related projects and tasks.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {active.map((d) => (
            <li key={d.id}>
              <DomainCard domain={d} counts={countsOf(d.id)} removalFocus={{ remember, forget }} />
            </li>
          ))}
        </ul>
      )}

      {archived.length > 0 ? (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            aria-expanded={showArchived}
            className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-10 items-center gap-1.5 rounded-md px-2 text-[11px]"
          >
            <ChevronRight
              className={cn('size-3.5 transition-transform', showArchived && 'rotate-90')}
              aria-hidden
            />
            {archived.length} archived
          </button>
          {showArchived ? (
            <ul className="mt-2 flex flex-col gap-1.5">
              {archived.map((d) => (
                <li key={d.id}>
                  <DomainCard
                    domain={d}
                    counts={countsOf(d.id)}
                    removalFocus={{ remember, forget }}
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
