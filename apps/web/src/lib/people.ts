'use client';

import { localDay, newId } from '@ops-dashboard/core';
import type { Interaction, Person, PersonFact } from '@ops-dashboard/core';
import { newRecord, patchRecord, putRecord, softDeleteRecord } from './records';
import { compareText } from './compare-text';
import { normalizeStringList } from './string-list';
import { newestFirstBy, recencyTimestamp } from './recency';
import { graphemeClusters } from './graphemes';

const MAX_PERSON_FACTS = 100;
const MAX_PERSON_INTERACTIONS = 500;
// A person is the only record type whose primary field was left unbounded
// while its nested fields were checked. These mirror the limits the sibling
// modules already use: 500 for a title-like field (projects, books, notes),
// 200 for a short label (notes' source), 2048 for a URL (books' cover, notes'
// image), and 128 for a foreign key (notes' bookId, organizations' id).
const MAX_PERSON_NAME_LENGTH = 500;
const MAX_PERSON_RELATIONSHIP_LENGTH = 200;
const MAX_PERSON_AVATAR_URL_LENGTH = 2_048;
const MAX_PERSON_DOMAIN_ID_LENGTH = 128;
const MAX_PERSON_NESTED_ID_LENGTH = 128;
const MAX_PERSON_FACT_LABEL_LENGTH = 200;
const MAX_PERSON_FACT_VALUE_LENGTH = 2_000;
const MAX_PERSON_INTERACTION_NOTE_LENGTH = 4_000;

function withinCharacters(value: string, limit: number): boolean {
  return Array.from(value).length <= limit;
}

function normalizeInteractionDate(value: string): string {
  if (localDay(value) === value) return value;
  const datePart = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || localDay(datePart) !== datePart) {
    throw new Error('Person interactions must be valid.');
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new Error('Person interactions must be valid.');
  return new Date(timestamp).toISOString();
}

function normalizePersonPatch(patch: Partial<Person>): Partial<Person> {
  const normalized = { ...patch };
  if (Object.hasOwn(normalized, 'name')) {
    if (typeof normalized.name !== 'string') throw new Error('Person name is required.');
    normalized.name = normalized.name.trim();
    if (!normalized.name) throw new Error('Person name is required.');
    if (!withinCharacters(normalized.name, MAX_PERSON_NAME_LENGTH)) {
      throw new Error('Person name must contain at most 500 characters.');
    }
  }
  for (const [key, limit, label] of [
    ['relationship', MAX_PERSON_RELATIONSHIP_LENGTH, 'Person relationship'],
    ['avatarUrl', MAX_PERSON_AVATAR_URL_LENGTH, 'Person avatar URL'],
    ['domainId', MAX_PERSON_DOMAIN_ID_LENGTH, 'Person domain link'],
  ] as const) {
    if (normalized[key] === undefined) continue;
    if (typeof normalized[key] !== 'string') throw new Error('Person details must be valid.');
    normalized[key] = normalized[key].trim() || undefined;
    const value = normalized[key];
    if (value && !withinCharacters(value, limit)) {
      throw new Error(`${label} must contain at most ${limit} characters.`);
    }
  }
  if (Object.hasOwn(normalized, 'tags')) {
    normalized.tags = normalizeStringList(normalized.tags, 'Person tags must be valid.', {
      caseInsensitive: true,
    });
  }
  if (Object.hasOwn(normalized, 'facts')) {
    if (!Array.isArray(normalized.facts)) throw new Error('Person facts must be valid.');
    if (normalized.facts.length > MAX_PERSON_FACTS) {
      throw new Error('Person facts must contain at most 100 entries.');
    }
    const seen = new Set<string>();
    normalized.facts = normalized.facts.map((fact) => {
      if (
        !fact ||
        typeof fact !== 'object' ||
        typeof fact.id !== 'string' ||
        typeof fact.label !== 'string' ||
        typeof fact.value !== 'string'
      ) {
        throw new Error('Person facts must be valid.');
      }
      const id = fact.id.trim();
      const label = fact.label.trim();
      const value = fact.value.trim();
      if (
        !id ||
        !label ||
        !value ||
        !withinCharacters(id, MAX_PERSON_NESTED_ID_LENGTH) ||
        !withinCharacters(label, MAX_PERSON_FACT_LABEL_LENGTH) ||
        !withinCharacters(value, MAX_PERSON_FACT_VALUE_LENGTH) ||
        seen.has(id)
      ) {
        throw new Error('Person facts must be valid.');
      }
      seen.add(id);
      return { ...fact, id, label, value };
    });
  }
  if (Object.hasOwn(normalized, 'interactions')) {
    if (!Array.isArray(normalized.interactions)) {
      throw new Error('Person interactions must be valid.');
    }
    if (normalized.interactions.length > MAX_PERSON_INTERACTIONS) {
      throw new Error('Person interactions must contain at most 500 entries.');
    }
    const seen = new Set<string>();
    normalized.interactions = normalized.interactions.map((interaction) => {
      if (
        !interaction ||
        typeof interaction !== 'object' ||
        typeof interaction.id !== 'string' ||
        typeof interaction.note !== 'string' ||
        typeof interaction.date !== 'string'
      ) {
        throw new Error('Person interactions must be valid.');
      }
      const id = interaction.id.trim();
      const note = interaction.note.trim();
      if (
        !id ||
        !note ||
        !withinCharacters(id, MAX_PERSON_NESTED_ID_LENGTH) ||
        !withinCharacters(note, MAX_PERSON_INTERACTION_NOTE_LENGTH) ||
        seen.has(id)
      ) {
        throw new Error('Person interactions must be valid.');
      }
      const date = normalizeInteractionDate(interaction.date);
      seen.add(id);
      return { id, date, note };
    });
  }
  return normalized;
}

function personSearchText(value: unknown): string {
  return typeof value === 'string' ? value.normalize('NFKC').toLocaleLowerCase('en-US') : '';
}

export function safePersonFacts(value: unknown): PersonFact[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.slice(0, MAX_PERSON_FACTS).filter((fact): fact is PersonFact => {
    if (
      !fact ||
      typeof fact !== 'object' ||
      typeof (fact as PersonFact).id !== 'string' ||
      typeof (fact as PersonFact).label !== 'string' ||
      typeof (fact as PersonFact).value !== 'string'
    ) {
      return false;
    }
    const id = (fact as PersonFact).id.trim();
    const label = (fact as PersonFact).label.trim();
    const factValue = (fact as PersonFact).value.trim();
    if (
      !id ||
      !label ||
      !factValue ||
      !withinCharacters(id, MAX_PERSON_NESTED_ID_LENGTH) ||
      !withinCharacters(label, MAX_PERSON_FACT_LABEL_LENGTH) ||
      !withinCharacters(factValue, MAX_PERSON_FACT_VALUE_LENGTH) ||
      seen.has(id)
    )
      return false;
    seen.add(id);
    return true;
  });
}

export function safePersonInteractions(value: unknown): Interaction[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value
    .slice(0, MAX_PERSON_INTERACTIONS)
    .filter((interaction): interaction is Interaction => {
      if (
        !interaction ||
        typeof interaction !== 'object' ||
        typeof (interaction as Interaction).id !== 'string' ||
        typeof (interaction as Interaction).date !== 'string' ||
        typeof (interaction as Interaction).note !== 'string'
      ) {
        return false;
      }
      const id = (interaction as Interaction).id.trim();
      const note = (interaction as Interaction).note.trim();
      if (
        !id ||
        !note ||
        !withinCharacters(id, MAX_PERSON_NESTED_ID_LENGTH) ||
        !withinCharacters(note, MAX_PERSON_INTERACTION_NOTE_LENGTH) ||
        !Number.isFinite(Date.parse((interaction as Interaction).date)) ||
        seen.has(id)
      ) {
        return false;
      }
      seen.add(id);
      return true;
    });
}

export function matchesPersonSearch(person: Person, query: string): boolean {
  const normalized = personSearchText(query.trim());
  if (!normalized) return true;
  const tags = Array.isArray(person.tags)
    ? person.tags.filter((tag): tag is string => typeof tag === 'string')
    : [];
  const facts = Array.isArray(person.facts)
    ? person.facts.flatMap((fact) => {
        if (!fact || typeof fact !== 'object') return [];
        const value = fact as unknown as Record<string, unknown>;
        return [value.label, value.value];
      })
    : [];
  const interactions = Array.isArray(person.interactions)
    ? person.interactions.flatMap((interaction) => {
        if (!interaction || typeof interaction !== 'object') return [];
        return [(interaction as unknown as Record<string, unknown>).note];
      })
    : [];
  return [person.name, person.relationship, ...tags, ...facts, ...interactions].some((value) =>
    personSearchText(value).includes(normalized),
  );
}

/**
 * Up to two initials from a person's name for the avatar fallback. Splits on
 * any run of whitespace, so a doubled space does not yield an empty word, and
 * takes whole grapheme clusters, so a name starting with an astral character
 * does not render a lone surrogate, and one starting with a flag, a joined
 * emoji, or a letter with a combining accent keeps that whole character. Synced names are not validated, so a non-string
 * name yields an empty string rather than throwing during render.
 */
export function personInitials(name: unknown): string {
  if (typeof name !== 'string') return '';
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => graphemeClusters(word)[0]?.toUpperCase() ?? '')
    .join('');
}

export function comparePeopleByName(
  left: Pick<Person, 'id' | 'name'>,
  right: Pick<Person, 'id' | 'name'>,
): number {
  const nameOrder = compareText(left.name, right.name);
  return nameOrder !== 0 ? nameOrder : compareText(left.id, right.id);
}

export function latestInteraction(interactions: unknown): Interaction | null {
  let latest: Interaction | null = null;
  let latestTimestamp = Number.NEGATIVE_INFINITY;
  if (!Array.isArray(interactions)) return null;
  for (const interaction of interactions) {
    if (!interaction || typeof interaction !== 'object') continue;
    const candidate = interaction as Partial<Interaction>;
    if (
      typeof candidate.id !== 'string' ||
      !candidate.id.trim() ||
      typeof candidate.date !== 'string' ||
      typeof candidate.note !== 'string' ||
      !candidate.note.trim()
    ) {
      continue;
    }
    const timestamp = recencyTimestamp(candidate.date);
    if (!Number.isFinite(timestamp)) continue;
    if (
      timestamp > latestTimestamp ||
      (timestamp === latestTimestamp && latest && compareText(candidate.id, latest.id) < 0)
    ) {
      latest = candidate as Interaction;
      latestTimestamp = timestamp;
    }
  }
  return latest;
}

/** Interactions carry their timestamp on `date`, not `createdAt`. */
export const compareInteractionRecency: (left: Interaction, right: Interaction) => number =
  newestFirstBy('date');

export function createPerson(input: {
  name: string;
  relationship?: string;
  domainId?: string;
}): Promise<Person> {
  const fields = normalizePersonPatch({
    name: input.name,
    relationship: input.relationship,
    domainId: input.domainId,
  });

  return putRecord(
    'people',
    newRecord<Person>({
      name: fields.name!,
      ...(fields.relationship ? { relationship: fields.relationship } : {}),
      ...(fields.domainId ? { domainId: fields.domainId } : {}),
      facts: [],
      interactions: [],
      tags: [],
    }),
  );
}

export const updatePerson = (id: string, patch: Partial<Person>) =>
  patchRecord<Person>('people', id, normalizePersonPatch(patch));

export const deletePerson = (id: string) => softDeleteRecord<Person>('people', id);

export function makeFact(label: string, value: string): PersonFact {
  if (typeof label !== 'string' || typeof value !== 'string') {
    throw new Error('Fact label and value are required.');
  }
  const normalizedLabel = label.trim();
  const normalizedValue = value.trim();
  if (!normalizedLabel || !normalizedValue) {
    throw new Error('Fact label and value are required.');
  }
  // The panel shows this after "Could not save this fact.", so say which of the
  // two fields to shorten and to what length.
  if (!withinCharacters(normalizedLabel, MAX_PERSON_FACT_LABEL_LENGTH)) {
    throw new Error(`Fact label must contain at most ${MAX_PERSON_FACT_LABEL_LENGTH} characters.`);
  }
  if (!withinCharacters(normalizedValue, MAX_PERSON_FACT_VALUE_LENGTH)) {
    throw new Error(`Fact value must contain at most ${MAX_PERSON_FACT_VALUE_LENGTH} characters.`);
  }
  return { id: newId(), label: normalizedLabel, value: normalizedValue };
}

export function makeInteraction(note: string, date?: string): Interaction {
  if (typeof note !== 'string') throw new Error('Interaction note is required.');
  if (date !== undefined && typeof date !== 'string') {
    throw new Error('Interaction date must be valid.');
  }
  const normalizedNote = note.trim();
  if (!normalizedNote) throw new Error('Interaction note is required.');
  if (!withinCharacters(normalizedNote, MAX_PERSON_INTERACTION_NOTE_LENGTH)) {
    throw new Error('Interaction note must contain at most 4000 characters.');
  }
  let normalizedDate: string;
  try {
    normalizedDate = normalizeInteractionDate(date ?? new Date().toISOString());
  } catch {
    throw new Error('Interaction date must be valid.');
  }
  return { id: newId(), date: normalizedDate, note: normalizedNote };
}
