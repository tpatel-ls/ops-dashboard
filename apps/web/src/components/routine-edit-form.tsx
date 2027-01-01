'use client';

import { useRef, useState } from 'react';
import type { Domain, Routine, TimeOfDay } from '@ops-dashboard/core';
import { InlineEditForm } from '@/components/inline-edit-form';
import { knownValue } from '@/lib/known-value';
import { linkOptions } from '@/lib/link-options';
import { fixedRoutineDuration, updateRoutine } from '@/lib/routines';
import type { FollowFocus } from '@/lib/use-follow-focus';

const TIMES: Array<{ key: TimeOfDay; label: string }> = [
  { key: 'morning', label: 'Morning' },
  { key: 'afternoon', label: 'Afternoon' },
  { key: 'evening', label: 'Evening' },
  { key: 'anytime', label: 'Anytime' },
];
const TIME_KEYS = TIMES.map((time) => time.key);

/**
 * Edits a routine in place. A typo or a wrong time of day used to mean
 * deleting the routine and its streak and starting again.
 */
export function RoutineEditForm({
  routine,
  domains,
  moveFocus,
  onDone,
}: {
  routine: Routine;
  domains: Domain[];
  moveFocus: FollowFocus;
  onDone: () => void;
}) {
  // The fields as they were when the form opened, to tell what was edited here
  // from what changed on another device in the meantime.
  const [opened] = useState({
    name: routine.name,
    timeOfDay: knownValue<TimeOfDay>(routine.timeOfDay, TIME_KEYS, 'anytime'),
    domainId: routine.domainId ?? '',
    duration: String(fixedRoutineDuration(routine) ?? ''),
  });
  const [name, setName] = useState(opened.name);
  const [timeOfDay, setTimeOfDay] = useState(opened.timeOfDay);
  const [domainId, setDomainId] = useState(opened.domainId);
  const [duration, setDuration] = useState(opened.duration);
  const fieldsRef = useRef<HTMLDivElement>(null);

  async function save() {
    const patch: Partial<Routine> = {};
    if (name !== opened.name) patch.name = name;
    if (timeOfDay !== opened.timeOfDay) patch.timeOfDay = timeOfDay;
    if (domainId !== opened.domainId) patch.domainId = domainId || undefined;
    if (duration !== opened.duration) {
      const days = Number(duration);
      if (!duration.trim() || !Number.isInteger(days) || days < 1 || days > 365) {
        throw new Error('Enter a duration of 1 to 365 whole days.');
      }
      patch.durationDays = days;
    }
    if (Object.keys(patch).length === 0) return;
    if (patch.timeOfDay && fieldsRef.current) moveFocus.follow(fieldsRef.current);
    try {
      await updateRoutine(routine.id, patch);
    } catch (err) {
      moveFocus.forget();
      throw err;
    }
  }

  return (
    <InlineEditForm
      label={`Edit routine: ${opened.name}`}
      canSave={Boolean(name.trim())}
      failure="Could not save this routine. Your changes are still here."
      onSave={save}
      onDone={onDone}
    >
      {/* Carries the Edit button's key, so focus finds that button once the
          card has moved to another time of day. */}
      <div
        ref={fieldsRef}
        data-follow-focus={`${routine.id}-edit`}
        className="grid gap-2 sm:grid-cols-2"
      >
        <input
          className="input sm:col-span-2"
          aria-label="Routine name"
          autoFocus
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <select
          className="input"
          aria-label="Routine time of day"
          value={timeOfDay}
          onChange={(event) => setTimeOfDay(event.target.value as TimeOfDay)}
        >
          {TIMES.map((time) => (
            <option key={time.key} value={time.key}>
              {time.label}
            </option>
          ))}
        </select>
        <select
          className="input"
          aria-label="Routine domain"
          value={domainId}
          onChange={(event) => setDomainId(event.target.value)}
        >
          <option value="">No domain</option>
          {linkOptions(domains, routine.domainId).map((domain) => (
            <option key={domain.id} value={domain.id}>
              {domain.archivedAt ? `${domain.name} (archived)` : domain.name}
            </option>
          ))}
        </select>
        {routine.kind === 'fixed' ? (
          <label className="text-muted-foreground flex items-center gap-2 text-xs">
            Duration (days)
            <input
              className="input w-24"
              type="number"
              min={1}
              max={365}
              step={1}
              value={duration}
              onChange={(event) => setDuration(event.target.value)}
            />
          </label>
        ) : null}
      </div>
    </InlineEditForm>
  );
}
