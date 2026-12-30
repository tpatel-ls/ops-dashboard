'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useId, useState } from 'react';
import { Calendar, Plus, Search, User, Users, X } from 'lucide-react';
import { getDb } from '@ops-dashboard/core';
import type { Domain, Person } from '@ops-dashboard/core';
import {
  createPerson,
  comparePeopleByName,
  latestInteraction,
  matchesPersonSearch,
  personInitials,
  safePersonFacts,
} from '@/lib/people';
import { relativeTimeLabel } from '@/lib/relative-time';
import { useReturnFocus } from '@/lib/use-return-focus';
import { useNow } from '@/lib/use-now';
import { PersonDetail } from '@/components/person-detail';
import { cn } from '@ops-dashboard/ui';
import { isComposingKeyEvent } from '@/lib/hotkeys';
import { availableRecord } from '@/lib/records';
import { saveErrorMessage } from '@/lib/save-error';

// ─── Create person form ───────────────────────────────────────────────────────

interface CreatePersonFormProps {
  onCreated: (person: Person) => void;
  onCancel: () => void;
}

export function CreatePersonForm({ onCreated, onCancel }: CreatePersonFormProps) {
  const titleId = useId();
  const [name, setName] = useState('');
  const [relationship, setRelationship] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const person = await createPerson({
        name: name.trim(),
        relationship: relationship.trim() || undefined,
      });
      onCreated(person);
    } catch (err) {
      setError(saveErrorMessage('Could not create this person. Your details are still here.', err));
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
        New person
      </div>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Full name"
        aria-label="Person name"
        className="input"
        autoFocus
        onKeyDown={(e) => {
          if (isComposingKeyEvent(e)) return;
          if (e.key === 'Escape') onCancel();
        }}
      />
      <input
        value={relationship}
        onChange={(e) => setRelationship(e.target.value)}
        placeholder="Relationship (e.g. colleague, mentor, friend)"
        aria-label="Relationship"
        className="input"
      />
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
          Create
        </button>
      </div>
    </form>
  );
}

// ─── Person card ──────────────────────────────────────────────────────────────

interface PersonCardProps {
  person: Person;
  domain?: Domain;
  now: Date;
  onClick: () => void;
}

function PersonCard({ person, domain, now, onClick }: PersonCardProps) {
  const factCount = safePersonFacts(person.facts).length;
  const lastInteraction = latestInteraction(person.interactions);

  const initials = personInitials(person.name);

  return (
    <button
      type="button"
      onClick={onClick}
      className="surface-flat group hover:border-border-strong w-full cursor-pointer px-4 py-3 text-left transition-all hover:shadow-[0_4px_18px_-12px_rgba(0,0,0,0.45)]"
    >
      <div className="flex items-start gap-3">
        {/* Avatar. Decorative: the name is printed right beside it, and an alt
            or initials of their own made the card read "Ada Ada" or "AL Ada". */}
        <div className="bg-primary-soft text-primary flex size-9 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold">
          {person.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={person.avatarUrl}
              alt=""
              referrerPolicy="no-referrer"
              loading="lazy"
              decoding="async"
              className="size-9 rounded-full object-cover"
            />
          ) : (
            <span aria-hidden>{initials}</span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-[14px] leading-5 font-medium">{person.name}</span>
            {person.relationship ? (
              <span className="text-subtle-foreground font-mono text-[10px] tracking-[0.14em] uppercase">
                {person.relationship}
              </span>
            ) : null}
          </div>

          {/* Domain chip */}
          {domain ? (
            <div className="bg-bg-sunken mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5">
              <span
                className="size-1.5 rounded-full"
                style={{ background: domain.color }}
                aria-hidden
              />
              <span className="text-subtle-foreground font-mono text-[10px]">{domain.name}</span>
            </div>
          ) : null}
        </div>
      </div>

      {/* Footer row */}
      <div className="text-subtle-foreground mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
        {factCount > 0 ? (
          <span className="inline-flex items-center gap-1">
            <User className="size-3" aria-hidden />
            {factCount} {factCount === 1 ? 'fact' : 'facts'}
          </span>
        ) : null}

        {lastInteraction ? (
          <span className="inline-flex items-center gap-1">
            <Calendar className="size-3" aria-hidden />
            {relativeTimeLabel(lastInteraction.date, now) ?? 'Date unavailable'}
          </span>
        ) : (
          <span className="text-subtle-foreground text-[11px]">No interactions yet</span>
        )}
      </div>
    </button>
  );
}

// ─── Main export ──────────────────────────────────────────────────────────────

export function PeopleView() {
  const [creating, setCreating] = useState(false);
  // Cancel and Escape remove the form with the focus in it.
  const newButtonRef = useReturnFocus<HTMLButtonElement>(creating);
  const [selectedPerson, setSelectedPerson] = useState<Person | null>(null);
  const [query, setQuery] = useState('');
  // Measured during render alone, a card whose last interaction was today
  // still read "today" after midnight on a page left open.
  const now = useNow();

  const data = useLiveQuery(async () => {
    const db = getDb();
    const [people, domains] = await Promise.all([
      db.people.toArray().then((all) => all.filter((p) => !p.deletedAt)),
      db.domains.toArray().then((all) => all.filter((d) => !d.deletedAt)),
    ]);
    const domainMap = new Map(domains.map((d) => [d.id, d]));
    const peopleWithDomains = people.map((person) => ({
      person,
      domain: person.domainId ? domainMap.get(person.domainId) : undefined,
    }));
    // Sort alphabetically by name
    peopleWithDomains.sort((a, b) => comparePeopleByName(a.person, b.person));
    return { peopleWithDomains, domains };
  });

  // Keep selected person live
  const liveSelectedPerson = useLiveQuery(async () => {
    if (!selectedPerson) return null;
    return availableRecord(await getDb().people.get(selectedPerson.id));
  }, [selectedPerson?.id]);

  const displayPerson = liveSelectedPerson !== undefined ? liveSelectedPerson : selectedPerson;
  const visiblePeople =
    data?.peopleWithDomains.filter(({ person }) => matchesPersonSearch(person, query)) ?? [];

  return (
    <>
      <div className="flex flex-col gap-5">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1 sm:max-w-sm">
            <Search
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
              aria-hidden
            />
            <span className="sr-only">Search people</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search people"
              aria-label="Search people"
              className="input h-10 w-full pl-9"
            />
          </label>
          <span className="text-muted-foreground text-xs">
            {data ? `${visiblePeople.length} of ${data.peopleWithDomains.length}` : '-'}
          </span>
          <button
            ref={newButtonRef}
            type="button"
            aria-expanded={creating}
            onClick={() => setCreating((v) => !v)}
            className={cn(
              'ml-auto inline-flex h-10 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors',
              creating
                ? 'bg-bg-sunken text-muted-foreground'
                : 'bg-primary text-primary-foreground hover:opacity-90',
            )}
          >
            {creating ? <X className="size-3.5" /> : <Plus className="size-3.5" />}
            {creating ? 'Cancel' : 'New person'}
          </button>
        </div>

        {creating ? (
          <CreatePersonForm
            onCreated={(person) => {
              setCreating(false);
              setSelectedPerson(person);
            }}
            onCancel={() => setCreating(false)}
          />
        ) : null}

        {/* Loading skeleton */}
        {data === undefined ? (
          <div className="grid gap-1.5 lg:grid-cols-2" role="status" aria-busy="true">
            <span className="sr-only">Loading people</span>
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                aria-hidden
                className="surface-flat h-24 animate-pulse"
                style={{ animationDelay: `${i * 70}ms` }}
              />
            ))}
          </div>
        ) : data.peopleWithDomains.length === 0 ? (
          // With the form open there is nothing to add here. This fell through
          // to the search message, which read: No people match "".
          creating ? null : (
            /* Empty state */
            <div className="surface flex h-72 flex-col items-center justify-center gap-3 text-center">
              <div className="bg-primary-soft flex size-12 items-center justify-center rounded-full">
                <Users className="text-primary size-5" aria-hidden />
              </div>
              <div>
                <div className="text-subtle-foreground font-mono text-[10px] tracking-[0.22em] uppercase">
                  People
                </div>
                <h2 className="mt-1 text-xl font-semibold tracking-tight">A clean slate.</h2>
                <p className="text-muted-foreground mt-1 max-w-xs text-sm">
                  Add the people who matter - store facts and log interactions so nothing slips
                  through the cracks.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-md px-4 py-2 text-xs font-medium hover:opacity-90"
              >
                <Plus className="size-3.5" /> Add your first person
              </button>
            </div>
          )
        ) : visiblePeople.length === 0 ? (
          <div className="text-muted-foreground flex min-h-36 items-center justify-center rounded-lg border border-dashed px-4 text-center text-sm">
            No people match &quot;{query.trim()}&quot;.
          </div>
        ) : (
          <div className="grid gap-1.5 lg:grid-cols-2">
            {visiblePeople.map(({ person, domain }) => (
              <PersonCard
                key={person.id}
                person={person}
                domain={domain}
                now={now}
                onClick={() => setSelectedPerson(person)}
              />
            ))}
          </div>
        )}
      </div>

      {displayPerson ? (
        <PersonDetail
          person={displayPerson}
          domains={data?.domains ?? []}
          onClose={() => setSelectedPerson(null)}
          onDeleted={() => setSelectedPerson(null)}
        />
      ) : null}
    </>
  );
}
