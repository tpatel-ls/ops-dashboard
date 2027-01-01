'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useState, useRef, useEffect } from 'react';
import { useReturnFocus } from '@/lib/use-return-focus';
import { Calendar, Lightbulb, MessageSquare, Pencil, Plus, Trash2, X } from 'lucide-react';
import { getDb, localDay } from '@ops-dashboard/core';
import type { Domain, Interaction, Person, PersonFact } from '@ops-dashboard/core';
import { relativeTimeLabel } from '@/lib/relative-time';
import { useNow } from '@/lib/use-now';
import { InlineEditForm } from '@/components/inline-edit-form';
import { wrapTabFocus } from '@/lib/focus-trap';
import { useModalLayer } from '@/lib/modal-layer';
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock';
import {
  compareInteractionRecency,
  deletePerson,
  makeFact,
  makeInteraction,
  personInitials,
  safePersonFacts,
  safePersonInteractions,
  updatePerson,
} from '@/lib/people';
import { isComposingKeyEvent } from '@/lib/hotkeys';
import { excerpt } from '@/lib/excerpt';
import { saveErrorMessage } from '@/lib/save-error';
import { useRemovalFocus } from '@/lib/use-removal-focus';
import { linkOptions } from '@/lib/link-options';
import { cn } from '@ops-dashboard/ui';

// ─── Facts section ────────────────────────────────────────────────────────────

function FactsSection({ person }: { person: Person }) {
  const [adding, setAdding] = useState(false);
  const addButtonRef = useReturnFocus<HTMLButtonElement>(adding);
  const [label, setLabel] = useState('');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const facts = safePersonFacts(person.facts);
  // A removed fact takes its focused Remove button with it, and focus fell
  // to the page body, outside the panel's focus trap.
  const { containerRef, remember, forget } = useRemovalFocus<HTMLElement>(person.facts);

  // Enter calls this directly, so a second press while the first save was in
  // flight added the fact twice.
  const savingFact = useRef(false);

  async function addFact() {
    const l = label.trim();
    const v = value.trim();
    if (!l || !v || savingFact.current) return;
    savingFact.current = true;
    setError(null);
    try {
      await updatePerson(person.id, { facts: [...facts, makeFact(l, v)] });
    } catch (err) {
      setError(saveErrorMessage('Could not save this fact. Your draft is still here.', err));
      return;
    } finally {
      savingFact.current = false;
    }
    setLabel('');
    setValue('');
    setAdding(false);
  }

  // Removal failures were unhandled rejections: the row stayed and nothing
  // said why. The add form's error only shows while the form is open.
  const [removeError, setRemoveError] = useState<string | null>(null);

  async function removeFact(id: string, trigger: HTMLElement) {
    setRemoveError(null);
    remember(trigger);
    try {
      await updatePerson(person.id, { facts: facts.filter((f) => f.id !== id) });
    } catch (err) {
      forget();
      setRemoveError(saveErrorMessage('Could not remove this fact.', err));
    }
  }

  return (
    <section ref={containerRef} tabIndex={-1} className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Lightbulb className="text-muted-foreground size-3.5" aria-hidden />
          <h3 className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
            Facts
          </h3>
          {facts.length > 0 ? (
            <span className="text-subtle-foreground font-mono text-[10px]">({facts.length})</span>
          ) : null}
        </div>
        <button
          ref={addButtonRef}
          aria-expanded={adding}
          type="button"
          onClick={() => setAdding(true)}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px]"
        >
          <Plus className="size-3" /> Add
        </button>
      </div>

      {adding ? (
        <div className="surface-flat flex flex-col gap-2 p-3">
          <input
            className="input"
            placeholder="Label (e.g. Birthday)"
            aria-label="Fact label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            autoFocus
            onKeyDown={(e) => {
              if (isComposingKeyEvent(e)) return;
              if (e.key === 'Escape') {
                // Close just this form: the panel closes on any Escape
                // that reaches window.
                e.stopPropagation();
                setAdding(false);
              }
            }}
          />
          <input
            className="input"
            placeholder="Value (e.g. March 15)"
            aria-label="Fact value"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (isComposingKeyEvent(e)) return;
              if (e.key === 'Enter') addFact();
              if (e.key === 'Escape') {
                // Close just this form: the panel closes on any Escape
                // that reaches window.
                e.stopPropagation();
                setAdding(false);
              }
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
              onClick={addFact}
              disabled={!label.trim() || !value.trim()}
              className="bg-primary text-primary-foreground rounded-md px-3 py-1 text-xs font-medium disabled:opacity-50"
            >
              Add fact
            </button>
          </div>
        </div>
      ) : null}

      {facts.length === 0 && !adding ? (
        <p className="text-subtle-foreground text-xs">No facts recorded yet.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {facts.map((fact) => (
            <FactRow
              key={fact.id}
              fact={fact}
              onSave={(next) =>
                updatePerson(person.id, {
                  facts: facts.map((other) => (other.id === fact.id ? next : other)),
                })
              }
              onRemove={(trigger) => void removeFact(fact.id, trigger)}
            />
          ))}
        </ul>
      )}
      {removeError ? (
        <p role="alert" className="text-destructive text-xs">
          {removeError}
        </p>
      ) : null}
    </section>
  );
}

function FactRow({
  fact,
  onSave,
  onRemove,
}: {
  fact: PersonFact;
  onSave: (next: PersonFact) => Promise<unknown>;
  onRemove: (trigger: HTMLElement) => void;
}) {
  // Removing takes a second activation, as deleting a journal entry or a
  // note does: nothing restores a removed fact.
  const [confirming, setConfirming] = useState(false);

  function handleRemove(event: React.MouseEvent<HTMLButtonElement>) {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    onRemove(event.currentTarget);
  }

  // A fact could be added and removed but not corrected. Holds the fact as it
  // was when the form opened, or null while it is closed.
  const [opened, setOpened] = useState<PersonFact | null>(null);
  const editButtonRef = useReturnFocus<HTMLButtonElement>(opened !== null);
  const [label, setLabel] = useState('');
  const [value, setValue] = useState('');

  if (opened) {
    return (
      <li className="surface-flat flex p-3">
        <InlineEditForm
          label={`Edit fact: ${opened.label}`}
          canSave={Boolean(label.trim() && value.trim())}
          failure="Could not save this fact. Your changes are still here."
          // Only what was edited here, so an untouched field keeps a change
          // that synced in while the form was open. makeFact names the field
          // that is too long.
          onSave={async () => {
            if (label === opened.label && value === opened.value) return;
            const edited = makeFact(
              label !== opened.label ? label : fact.label,
              value !== opened.value ? value : fact.value,
            );
            await onSave({ ...fact, label: edited.label, value: edited.value });
          }}
          onDone={() => setOpened(null)}
        >
          <input
            className="input"
            aria-label="Fact label"
            required
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <input
            className="input"
            aria-label="Fact value"
            autoFocus
            required
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </InlineEditForm>
      </li>
    );
  }

  return (
    <li className="group surface-flat flex items-center gap-2 px-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-subtle-foreground font-mono text-[10px] tracking-[0.14em] uppercase">
            {fact.label}
          </span>
          <span className="text-foreground text-sm">{fact.value}</span>
        </div>
      </div>
      <button
        ref={editButtonRef}
        type="button"
        onClick={() => {
          setLabel(fact.label);
          setValue(fact.value);
          setOpened(fact);
        }}
        aria-label={`Edit fact: ${fact.label}`}
        title="Edit"
        className="text-muted-foreground hover:text-foreground inline-flex size-6 items-center justify-center rounded opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100"
      >
        <Pencil className="size-3.5" aria-hidden />
      </button>
      <button
        type="button"
        onClick={handleRemove}
        onBlur={() => setConfirming(false)}
        data-removal-focus
        className={cn(
          'inline-flex size-6 items-center justify-center rounded transition-opacity',
          confirming
            ? 'bg-destructive text-destructive-foreground opacity-100'
            : 'text-muted-foreground hover:text-destructive opacity-100 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100',
        )}
        aria-label={`${confirming ? 'Confirm remove' : 'Remove'} fact: ${fact.label}`}
        title={confirming ? 'Click again to confirm' : 'Remove'}
      >
        <X className="size-3.5" />
      </button>
    </li>
  );
}

// ─── Interactions section ─────────────────────────────────────────────────────

function InteractionsSection({ person }: { person: Person }) {
  const [adding, setAdding] = useState(false);
  const addButtonRef = useReturnFocus<HTMLButtonElement>(adding);
  const [note, setNote] = useState('');
  const [date, setDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const interactions = safePersonInteractions(person.interactions);
  const { containerRef, remember, forget } = useRemovalFocus<HTMLElement>(person.interactions);
  // Measured during render alone, an interaction logged for today still read
  // "today" after midnight on a panel left open.
  const now = useNow();

  const sorted = [...interactions].sort(compareInteractionRecency);

  // As for a fact, a second click must not log the interaction twice.
  const savingInteraction = useRef(false);

  async function addInteraction() {
    const n = note.trim();
    if (!n || savingInteraction.current) return;
    savingInteraction.current = true;
    setError(null);
    try {
      await updatePerson(person.id, {
        interactions: [...interactions, makeInteraction(n, date || undefined)],
      });
    } catch (err) {
      setError(saveErrorMessage('Could not log this interaction. Your draft is still here.', err));
      return;
    } finally {
      savingInteraction.current = false;
    }
    setNote('');
    setDate('');
    setAdding(false);
  }

  const [removeError, setRemoveError] = useState<string | null>(null);

  async function removeInteraction(id: string, trigger: HTMLElement) {
    setRemoveError(null);
    remember(trigger);
    try {
      await updatePerson(person.id, {
        interactions: interactions.filter((i) => i.id !== id),
      });
    } catch (err) {
      forget();
      setRemoveError(saveErrorMessage('Could not remove this interaction.', err));
    }
  }

  return (
    <section ref={containerRef} tabIndex={-1} className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <MessageSquare className="text-muted-foreground size-3.5" aria-hidden />
          <h3 className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
            Interactions
          </h3>
          {interactions.length > 0 ? (
            <span className="text-subtle-foreground font-mono text-[10px]">
              ({interactions.length})
            </span>
          ) : null}
        </div>
        <button
          ref={addButtonRef}
          aria-expanded={adding}
          type="button"
          onClick={() => setAdding(true)}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px]"
        >
          <Plus className="size-3" /> Log
        </button>
      </div>

      {adding ? (
        // Escape closes just this form, as it does the fact form. It used to
        // reach the panel's window listener and close the whole panel, which
        // threw away the note being typed; closing the form keeps the draft
        // for the next Log.
        <div
          className="surface-flat flex flex-col gap-2 p-3"
          onKeyDown={(e) => {
            if (isComposingKeyEvent(e) || e.key !== 'Escape') return;
            e.stopPropagation();
            setAdding(false);
          }}
        >
          <textarea
            className="input resize-none"
            placeholder="What happened or was discussed?"
            aria-label="Interaction notes"
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            autoFocus
          />
          <input
            type="date"
            className="input"
            placeholder="Date (defaults to today)"
            aria-label="Interaction date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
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
              onClick={addInteraction}
              disabled={!note.trim()}
              className="bg-primary text-primary-foreground rounded-md px-3 py-1 text-xs font-medium disabled:opacity-50"
            >
              Log interaction
            </button>
          </div>
        </div>
      ) : null}

      {sorted.length === 0 && !adding ? (
        <p className="text-subtle-foreground text-xs">No interactions logged yet.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {sorted.map((interaction) => (
            <InteractionRow
              key={interaction.id}
              interaction={interaction}
              now={now}
              onSave={(next) =>
                updatePerson(person.id, {
                  interactions: interactions.map((other) =>
                    other.id === interaction.id ? next : other,
                  ),
                })
              }
              onRemove={(trigger) => void removeInteraction(interaction.id, trigger)}
            />
          ))}
        </ul>
      )}
      {removeError ? (
        <p role="alert" className="text-destructive text-xs">
          {removeError}
        </p>
      ) : null}
    </section>
  );
}

function InteractionRow({
  interaction,
  now,
  onSave,
  onRemove,
}: {
  interaction: Interaction;
  now: Date;
  onSave: (next: Interaction) => Promise<unknown>;
  onRemove: (trigger: HTMLElement) => void;
}) {
  const relative = relativeTimeLabel(interaction.date, now);
  // An interaction note is the user's own writing and nothing restores it,
  // so removing one takes a second activation.
  const [confirming, setConfirming] = useState(false);

  function handleRemove(event: React.MouseEvent<HTMLButtonElement>) {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    onRemove(event.currentTarget);
  }

  // A call logged on the wrong day, or a typo in the note, could only be
  // removed. Holds the fields as they were when the form opened, or null.
  const [opened, setOpened] = useState<{ note: string; day: string } | null>(null);
  const editButtonRef = useReturnFocus<HTMLButtonElement>(opened !== null);
  const [note, setNote] = useState('');
  const [day, setDay] = useState('');

  if (opened) {
    return (
      <li className="surface-flat flex p-3">
        <InlineEditForm
          label={`Edit interaction: ${excerpt(opened.note, 60)}`}
          canSave={Boolean(note.trim() && day)}
          failure="Could not save this interaction. Your changes are still here."
          // Only what was edited here. An untouched day keeps the time the
          // interaction was logged with, which the date field cannot show.
          onSave={async () => {
            if (note === opened.note && day === opened.day) return;
            const edited = makeInteraction(
              note !== opened.note ? note : interaction.note,
              day !== opened.day ? day : interaction.date,
            );
            await onSave({ ...edited, id: interaction.id });
          }}
          onDone={() => setOpened(null)}
        >
          <textarea
            className="input resize-y"
            aria-label="Interaction notes"
            rows={3}
            autoFocus
            required
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <input
            type="date"
            className="input"
            aria-label="Interaction date"
            required
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />
        </InlineEditForm>
      </li>
    );
  }

  return (
    <li className="group surface-flat flex gap-2.5 px-3 py-2.5">
      <div className="mt-0.5 flex-shrink-0">
        <Calendar className="text-muted-foreground size-3.5" aria-hidden />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-foreground text-sm wrap-anywhere whitespace-pre-wrap">
          {interaction.note}
        </p>
        {relative ? (
          <span className="text-subtle-foreground font-mono text-[10px]">{relative}</span>
        ) : null}
      </div>
      <button
        ref={editButtonRef}
        type="button"
        onClick={() => {
          const fields = { note: interaction.note, day: localDay(interaction.date) ?? '' };
          setNote(fields.note);
          setDay(fields.day);
          setOpened(fields);
        }}
        aria-label={`Edit interaction: ${excerpt(interaction.note, 60)}`}
        title="Edit"
        className="text-muted-foreground hover:text-foreground inline-flex size-6 shrink-0 items-center justify-center rounded opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100"
      >
        <Pencil className="size-3.5" aria-hidden />
      </button>
      <button
        type="button"
        onClick={handleRemove}
        onBlur={() => setConfirming(false)}
        data-removal-focus
        className={cn(
          'inline-flex size-6 shrink-0 items-center justify-center rounded transition-opacity',
          confirming
            ? 'bg-destructive text-destructive-foreground opacity-100'
            : 'text-muted-foreground hover:text-destructive opacity-100 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100',
        )}
        aria-label={`${confirming ? 'Confirm remove' : 'Remove'} interaction: ${excerpt(interaction.note, 60)}`}
        title={confirming ? 'Click again to confirm' : 'Remove'}
      >
        <X className="size-3.5" />
      </button>
    </li>
  );
}

// ─── Meta / editable fields ───────────────────────────────────────────────────

function MetaSection({ person, domains }: { person: Person; domains: Domain[] }) {
  // People pass archived domains too, so a card can still name its domain.
  // Offer only the one this person still belongs to: archiving a domain is
  // meant to take it out of the pickers, as the task drawer already does.
  const domainOptions = linkOptions(domains, person.domainId);
  const [name, setName] = useState(person.name);
  const [relationship, setRelationship] = useState(person.relationship ?? '');
  const [error, setError] = useState<string | null>(null);
  // Both fields save on blur, but Escape closes the panel without blurring
  // the focused field, so an edit in progress was dropped. Track the latest
  // text and what was last saved, and save any difference on unmount.
  const latestFields = useRef({ name: person.name, relationship: person.relationship ?? '' });
  const savedFields = useRef({ name: person.name, relationship: person.relationship ?? '' });
  useEffect(() => {
    latestFields.current = { name, relationship };
  }, [name, relationship]);
  // Follow a change that arrives while the panel is open (from another device,
  // say) unless the field holds an edit of its own. The old text stayed on
  // screen, and leaving the field, even untouched, saved it over the newer one.
  const savedName = person.name;
  const savedRelationship = person.relationship ?? '';
  useEffect(() => {
    if (latestFields.current.name.trim() !== savedFields.current.name.trim()) return;
    savedFields.current = { ...savedFields.current, name: savedName };
    setName(savedName);
  }, [savedName]);
  useEffect(() => {
    if (latestFields.current.relationship.trim() !== savedFields.current.relationship.trim())
      return;
    savedFields.current = { ...savedFields.current, relationship: savedRelationship };
    setRelationship(savedRelationship);
  }, [savedRelationship]);
  const personId = person.id;
  useEffect(
    () => () => {
      const latest = latestFields.current;
      const saved = savedFields.current;
      const patch: Partial<Person> = {};
      const n = latest.name.trim();
      if (n && n !== saved.name.trim()) patch.name = n;
      const r = latest.relationship.trim();
      if (r !== saved.relationship.trim()) patch.relationship = r || undefined;
      // The panel is gone, so there is nowhere to show a rejection.
      if (Object.keys(patch).length > 0) void updatePerson(personId, patch).catch(() => undefined);
    },
    [personId],
  );

  // These fields save on blur, so a rejected value (a relationship over 200
  // characters, say) would otherwise stay on screen looking saved.
  async function save(patch: Partial<Person>, failure: string) {
    setError(null);
    try {
      await updatePerson(person.id, patch);
    } catch (err) {
      setError(saveErrorMessage(failure, err));
    }
  }

  async function saveName() {
    const n = name.trim();
    // A person needs a name, so a cleared field goes back to the saved one
    // instead of reading blank while nothing was stored.
    if (!n) {
      setName(person.name);
      return;
    }
    if (n === person.name) return;
    savedFields.current = { ...savedFields.current, name: n };
    await save({ name: n }, 'Could not save the name. It is still in the field.');
  }

  async function saveRelationship() {
    const r = relationship.trim();
    if (r === (person.relationship ?? '')) return;
    savedFields.current = { ...savedFields.current, relationship: r };
    await save(
      { relationship: r || undefined },
      'Could not save the relationship. It is still in the field.',
    );
  }

  async function setDomain(domainId: string) {
    await save({ domainId: domainId || undefined }, 'Could not change the domain.');
  }

  return (
    <section className="flex flex-col gap-2">
      <div className="grid gap-2 text-sm">
        {/* Name */}
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground w-24 shrink-0 text-xs">Name</span>
          <input
            className="input flex-1"
            aria-label="Person name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => {
              if (isComposingKeyEvent(e)) return;
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
          />
        </div>
        {/* Relationship */}
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground w-24 shrink-0 text-xs">Relationship</span>
          <input
            className="input flex-1"
            aria-label="Relationship"
            placeholder="e.g. colleague, mentor, friend"
            value={relationship}
            onChange={(e) => setRelationship(e.target.value)}
            onBlur={saveRelationship}
            onKeyDown={(e) => {
              if (isComposingKeyEvent(e)) return;
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
          />
        </div>
        {/* Domain */}
        {domainOptions.length > 0 ? (
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground w-24 shrink-0 text-xs">Domain</span>
            <select
              aria-label="Person domain"
              value={person.domainId ?? ''}
              onChange={(e) => setDomain(e.target.value)}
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
        ) : null}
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

interface PersonDetailProps {
  person: Person;
  domains: Domain[];
  onClose: () => void;
  onDeleted: () => void;
}

export function PersonDetail({ person, domains, onClose, onDeleted }: PersonDetailProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useBodyScrollLock();
  const isTopLayer = useModalLayer();

  // Move focus into the panel, keep Tab inside it while it is open, and hand
  // focus back to the trigger on close. Matches the project detail panel and
  // the work logger dialog.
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

  // A rejected delete escaped as an unhandled rejection and left the panel
  // open on its confirm buttons with nothing said.
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // The delete button and its confirmation replace each other, so the pressed
  // one left with keyboard focus on it. Move focus to Cancel, the safe choice,
  // and back to the delete button afterwards.
  const deleteButtonRef = useReturnFocus<HTMLButtonElement>(confirmDelete);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirmDelete) cancelDeleteRef.current?.focus();
  }, [confirmDelete]);

  async function handleDelete() {
    setDeleteError(null);
    try {
      await deletePerson(person.id);
    } catch (err) {
      setConfirmDelete(false);
      setDeleteError(saveErrorMessage('Could not delete this person.', err));
      return;
    }
    onDeleted();
  }

  // Domain chip for header
  const domain = useLiveQuery(async () => {
    if (!person.domainId) return null;
    return (await getDb().domains.get(person.domainId)) ?? null;
  }, [person.domainId]);

  const initials = personInitials(person.name);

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
        aria-labelledby="person-detail-title"
        className="bg-background relative z-10 flex h-full w-full max-w-lg flex-col shadow-2xl"
      >
        {/* Header */}
        <div className="hairline flex items-start justify-between border-b px-5 py-4">
          <div className="flex items-center gap-3">
            {/* Avatar. Decorative: the name heading sits right beside it. */}
            <div className="bg-primary-soft text-primary flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold">
              {person.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={person.avatarUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  decoding="async"
                  className="size-10 rounded-full object-cover"
                />
              ) : (
                <span aria-hidden>{initials}</span>
              )}
            </div>
            <div>
              <h2 id="person-detail-title" className="text-[15px] leading-tight font-semibold">
                {person.name}
              </h2>
              <div className="mt-0.5 flex flex-wrap items-center gap-2">
                {person.relationship ? (
                  <span className="text-subtle-foreground font-mono text-[10px] tracking-[0.14em] uppercase">
                    {person.relationship}
                  </span>
                ) : null}
                {domain ? (
                  <span className="bg-bg-sunken inline-flex items-center gap-1 rounded-full px-2 py-0.5">
                    <span
                      className="size-1.5 rounded-full"
                      style={{ background: domain.color }}
                      aria-hidden
                    />
                    <span className="text-subtle-foreground font-mono text-[10px]">
                      {domain.name}
                    </span>
                  </span>
                ) : null}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1">
            {/* Delete */}
            {confirmDelete ? (
              <div className="flex items-center gap-1">
                <button
                  ref={cancelDeleteRef}
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="text-muted-foreground hover:text-foreground rounded-md px-2 py-1 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  className="bg-destructive text-destructive-foreground rounded-md px-2 py-1 text-xs font-medium"
                >
                  Delete
                </button>
              </div>
            ) : (
              <button
                ref={deleteButtonRef}
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="text-muted-foreground hover:text-destructive inline-flex size-7 items-center justify-center rounded-md"
                aria-label="Delete person"
              >
                <Trash2 className="size-4" />
              </button>
            )}
            <button
              ref={closeButtonRef}
              type="button"
              onClick={onClose}
              className="text-muted-foreground hover:text-foreground inline-flex size-7 items-center justify-center rounded-md"
              aria-label="Close"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {deleteError ? (
          <p role="alert" className="text-destructive px-5 pt-3 text-xs">
            {deleteError}
          </p>
        ) : null}

        {/* Body */}
        <div className="flex-1 scrollbar-thin overflow-y-auto p-5">
          <div className="flex flex-col gap-6">
            <MetaSection person={person} domains={domains} />

            <div className="hairline border-t" />
            <FactsSection person={person} />

            <div className="hairline border-t" />
            <InteractionsSection person={person} />
          </div>
        </div>
      </div>
    </div>
  );
}
