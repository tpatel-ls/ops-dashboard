'use client';

import { useState } from 'react';
import { useReturnFocus } from '@/lib/use-return-focus';
import { useLiveQuery } from 'dexie-react-hooks';
import { Archive, Building2, ChevronRight, Pencil, Plus } from 'lucide-react';
import { getDb } from '@ops-dashboard/core';
import type { Organization } from '@ops-dashboard/core';
import { cn } from '@ops-dashboard/ui';
import {
  archiveOrganization,
  createOrganization,
  nextOrgColor,
  restoreOrganization,
  updateOrganization,
} from '@/lib/organizations';
import { compareOrganizations } from '@/lib/org-lanes';
import { saveErrorMessage } from '@/lib/save-error';
import { useRemovalFocus, type RemovalFocus } from '@/lib/use-removal-focus';

// Named like the domain swatches. "Select organization color 3" told a
// screen reader user nothing about the color, and there was no hover title.
const PRESET_COLORS = [
  { label: 'Indigo', value: 'oklch(0.6 0.13 265)' },
  { label: 'Sage', value: 'oklch(0.7 0.16 150)' },
  { label: 'Amber', value: 'oklch(0.72 0.16 60)' },
  { label: 'Violet', value: 'oklch(0.65 0.18 280)' },
  { label: 'Coral', value: 'oklch(0.7 0.18 30)' },
  { label: 'Rose', value: 'oklch(0.68 0.18 350)' },
  { label: 'Sky', value: 'oklch(0.62 0.16 200)' },
];

function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div
      role="group"
      aria-label="Organization color"
      className="flex flex-wrap items-center gap-1.5"
    >
      {PRESET_COLORS.map((c) => (
        <button
          key={c.value}
          type="button"
          onClick={() => onChange(c.value)}
          title={c.label}
          aria-label={`Select ${c.label}`}
          aria-pressed={value === c.value}
          className={cn(
            'size-8 rounded-full transition-transform hover:scale-105',
            value === c.value && 'ring-primary ring-offset-card ring-2 ring-offset-2',
          )}
          style={{ background: c.value }}
        />
      ))}
    </div>
  );
}

export function OrgForm({
  initial,
  defaultColor,
  onSave,
  onCancel,
}: {
  initial?: Organization;
  /** Preselected color for a new organization. */
  defaultColor?: string;
  onSave: (name: string, color: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [color, setColor] = useState(initial?.color ?? defaultColor ?? PRESET_COLORS[0]!.value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(trimmed, color);
    } catch (err) {
      setError(
        saveErrorMessage('Could not save this organization. Your changes are still here.', err),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="surface-flat flex flex-col gap-3 p-3">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Organization name"
        aria-label="Organization name"
        className="input"
        autoFocus
      />
      <ColorPicker value={color} onChange={setColor} />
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

export function OrgRow({
  org,
  projectCount,
  removalFocus,
}: {
  org: Organization;
  projectCount: number;
  removalFocus?: RemovalFocus;
}) {
  // The organization as it was when the form opened, or null while it is closed.
  const [opened, setOpened] = useState<Organization | null>(null);
  const renameButtonRef = useReturnFocus<HTMLButtonElement>(opened !== null);
  // Archiving takes the lane out of every switcher, so ask for a second
  // activation like a delete does.
  const [confirmingArchive, setConfirmingArchive] = useState(false);

  // The archive used to be fired and forgotten, so a rejected write was an
  // unhandled rejection and the lane simply stayed with nothing said.
  const [archiveError, setArchiveError] = useState<string | null>(null);

  async function handleArchive(trigger: HTMLButtonElement) {
    if (!confirmingArchive) {
      setConfirmingArchive(true);
      return;
    }
    setConfirmingArchive(false);
    setArchiveError(null);
    // An archived lane leaves the list and takes the focused button with it.
    removalFocus?.remember(trigger);
    try {
      await archiveOrganization(org.id);
    } catch (err) {
      removalFocus?.forget();
      setArchiveError(saveErrorMessage('Could not archive this organization.', err));
    }
  }

  if (opened) {
    return (
      <OrgForm
        initial={opened}
        onSave={async (name, color) => {
          // Save only what was edited here. Sending both put the name the form
          // opened with back over a rename that had synced in since, and it ran
          // the duplicate-name check on a recolor, so two devices that each
          // added the same organization offline could not recolor either one.
          await updateOrganization(org.id, {
            ...(name !== opened.name ? { name } : {}),
            ...(color !== opened.color ? { color } : {}),
          });
          setOpened(null);
        }}
        onCancel={() => setOpened(null)}
      />
    );
  }

  return (
    <div className="surface-flat group flex min-w-0 flex-wrap items-center gap-2 px-3 py-2">
      <span
        aria-hidden
        className="size-3 shrink-0 rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.15)]"
        style={{ background: org.color }}
      />
      <span className="min-w-0 flex-1 truncate text-sm">{org.name}</span>
      <span className="text-subtle-foreground hidden font-mono text-[10px] sm:inline">
        {projectCount} project{projectCount === 1 ? '' : 's'}
      </span>
      <button
        ref={renameButtonRef}
        type="button"
        onClick={() => setOpened(org)}
        aria-label={`Rename ${org.name}`}
        className="text-subtle-foreground hover:bg-accent hover:text-foreground inline-flex size-9 shrink-0 items-center justify-center rounded-md transition-colors sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100"
      >
        <Pencil className="size-3.5" aria-hidden />
      </button>
      <button
        type="button"
        onClick={(event) => void handleArchive(event.currentTarget)}
        onBlur={() => setConfirmingArchive(false)}
        data-removal-focus
        aria-label={
          confirmingArchive
            ? `Archive ${org.name}. Activate again to confirm`
            : `Archive ${org.name}`
        }
        title={confirmingArchive ? 'Click again to confirm' : 'Archive'}
        className={cn(
          'inline-flex size-9 shrink-0 items-center justify-center rounded-md transition-colors sm:group-focus-within:opacity-100 sm:group-hover:opacity-100',
          confirmingArchive
            ? 'bg-destructive text-destructive-foreground sm:opacity-100'
            : 'text-subtle-foreground hover:bg-destructive/10 hover:text-destructive sm:opacity-0',
        )}
      >
        <Archive className="size-3.5" aria-hidden />
      </button>
      {archiveError ? (
        <p role="alert" className="text-destructive basis-full text-xs">
          {archiveError}
        </p>
      ) : null}
    </div>
  );
}

function ArchivedOrgRow({ org, removalFocus }: { org: Organization; removalFocus: RemovalFocus }) {
  const [error, setError] = useState<string | null>(null);

  async function handleRestore(trigger: HTMLButtonElement) {
    setError(null);
    // A restored lane leaves this list and takes the focused button with it.
    removalFocus.remember(trigger);
    try {
      await restoreOrganization(org.id);
    } catch (err) {
      removalFocus.forget();
      setError(saveErrorMessage('Could not restore this organization.', err));
    }
  }

  return (
    <div className="surface-flat flex min-w-0 flex-wrap items-center gap-2 px-3 py-2">
      <span
        aria-hidden
        className="size-3 shrink-0 rounded-full opacity-60"
        style={{ background: org.color }}
      />
      <span className="text-muted-foreground min-w-0 flex-1 truncate text-sm">{org.name}</span>
      <button
        type="button"
        onClick={(event) => void handleRestore(event.currentTarget)}
        data-removal-focus="restore"
        aria-label={`Restore ${org.name}`}
        className="text-muted-foreground hover:bg-accent hover:text-foreground h-9 shrink-0 rounded-md px-3 text-xs"
      >
        Restore
      </button>
      {error ? (
        <p role="alert" className="text-destructive basis-full text-xs">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Manage org lanes from Settings: add the second org, rename, recolor,
 * archive, restore. Projects/tasks keep their lane when an org is archived;
 * the lane just leaves the switcher.
 */
export function OrganizationsManager() {
  const [creating, setCreating] = useState(false);
  const addButtonRef = useReturnFocus<HTMLButtonElement>(creating);
  const [showArchived, setShowArchived] = useState(false);

  const data = useLiveQuery(async () => {
    const db = getDb();
    const [orgs, projects] = await Promise.all([db.organizations.toArray(), db.projects.toArray()]);
    const active = orgs.filter((o) => !o.deletedAt && !o.archivedAt).sort(compareOrganizations);
    const archived = orgs.filter((o) => !o.deletedAt && o.archivedAt).sort(compareOrganizations);
    const counts = new Map<string, number>();
    for (const p of projects) {
      if (p.deletedAt || p.archivedAt || !p.orgId) continue;
      counts.set(p.orgId, (counts.get(p.orgId) ?? 0) + 1);
    }
    return { active, archived, counts };
  });
  const { containerRef, remember, forget } = useRemovalFocus<HTMLDivElement>(data);

  return (
    <div ref={containerRef} tabIndex={-1} className="flex flex-col gap-2">
      {(data?.active ?? []).map((org) => (
        <OrgRow
          key={org.id}
          org={org}
          projectCount={data?.counts.get(org.id) ?? 0}
          removalFocus={{ remember, forget }}
        />
      ))}
      {data && data.active.length === 0 && !creating ? (
        <p className="text-subtle-foreground flex items-center gap-2 text-xs">
          <Building2 className="size-3.5" aria-hidden />
          No organizations yet. Add the ones you work for; everything else stays Personal.
        </p>
      ) : null}
      {creating ? (
        <OrgForm
          // Preselect the next color in the rotation. The form used to start on
          // the first preset, so every new organization was the same blue as
          // the first one and their lanes could not be told apart.
          defaultColor={nextOrgColor(data?.active.length ?? 0)}
          onSave={async (name, color) => {
            await createOrganization({ name, color });
            setCreating(false);
          }}
          onCancel={() => setCreating(false)}
        />
      ) : (
        <button
          ref={addButtonRef}
          type="button"
          onClick={() => setCreating(true)}
          className="hairline bg-card text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-10 w-fit items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors"
        >
          <Plus className="size-3.5" aria-hidden />
          Add organization
        </button>
      )}
      {data && data.archived.length > 0 ? (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            aria-expanded={showArchived}
            className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-10 w-fit items-center gap-1.5 rounded-md px-2 text-[11px]"
          >
            <ChevronRight
              className={cn('size-3.5 transition-transform', showArchived && 'rotate-90')}
              aria-hidden
            />
            {data.archived.length} archived
          </button>
          {showArchived
            ? data.archived.map((org) => (
                <ArchivedOrgRow key={org.id} org={org} removalFocus={{ remember, forget }} />
              ))
            : null}
        </div>
      ) : null}
    </div>
  );
}
