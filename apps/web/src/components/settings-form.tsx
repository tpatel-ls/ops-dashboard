'use client';

import { cloneElement, useEffect, useId, useRef, useState } from 'react';
import { useTheme } from './theme-provider';
import { todayIso } from '@ops-dashboard/core';
import type { Settings } from '@ops-dashboard/core';
import { cn } from '@ops-dashboard/ui';
import {
  notificationPermission,
  requestNotifications,
  type PermissionState,
} from '@/lib/notifications';
import {
  downloadJson,
  downloadText,
  exportAll,
  importAll,
  tasksToMarkdown,
  type OpsExport,
} from '@/lib/export';
import { isSupabaseConfigured, getSupabase } from '@/lib/supabase';
import { LastSynced, SyncStatus } from '@/components/sync-status';
import { OrganizationsManager } from '@/components/organizations-manager';
import { DEFAULT_VIEWS, getSettings, updateSettings } from '@/lib/settings';
import { isComposingKeyEvent } from '@/lib/hotkeys';
import { LoadingStatus } from '@/components/loading-status';
import { saveErrorMessage } from '@/lib/save-error';

// The raw browser values ("default", "unsupported") meant nothing to a reader,
// and an unsupported browser got no word on why reminders would not go off.
const PERMISSION_LABEL: Record<PermissionState, string> = {
  granted: 'Notifications allowed',
  default: 'Notifications not allowed yet',
  denied: 'Notifications blocked',
  unsupported: 'Notifications not available',
};

export function SettingsForm() {
  const { theme, setTheme } = useTheme();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [perm, setPerm] = useState<PermissionState>('default');
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [dataMessage, setDataMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const existing = await getSettings();
      if (cancelled) return;
      setSettings(existing);
      setPerm(notificationPermission());
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function exportWith(save: (data: OpsExport) => void) {
    setDataMessage(null);
    try {
      save(await exportAll());
    } catch (err) {
      setDataMessage({ ok: false, text: `Export failed: ${(err as Error).message}` });
    }
  }

  // Every field saves as it changes and nothing awaited this, so a refused
  // write (storage full) was an unhandled rejection: the control snapped back
  // to the stored value with no word of why.
  async function patch(update: Partial<Settings>) {
    if (!settings) return;
    try {
      const next = await updateSettings(update);
      setSaveError(null);
      setSettings(next);
    } catch (err) {
      setSaveError(saveErrorMessage('Could not save that setting.', err));
    }
  }

  // `normalizeSettings` replaces a workday that ends before it starts with
  // the default hours, so moving 10:00-16:00 to 18:00-22:00 start first used
  // to reset both times. Hold an out-of-order pair as a draft instead.
  const [workdayDraft, setWorkdayDraft] = useState<Pick<
    Settings,
    'workdayStart' | 'workdayEnd'
  > | null>(null);

  function editWorkday(update: Partial<Pick<Settings, 'workdayStart' | 'workdayEnd'>>) {
    if (!settings) return;
    const next = {
      workdayStart: settings.workdayStart,
      workdayEnd: settings.workdayEnd,
      ...workdayDraft,
      ...update,
    };
    if (next.workdayStart && next.workdayEnd && next.workdayStart < next.workdayEnd) {
      setWorkdayDraft(null);
      void patch(next);
    } else {
      setWorkdayDraft(next);
    }
  }

  // A native time input reports '' while a segment is blank, and
  // `normalizeSettings` turns a blank review time into the 17:30 default, so
  // clearing the hour to retype it snapped the field back. Hold a blank as a
  // draft and restore the saved time if the field is left blank.
  const [reviewDraft, setReviewDraft] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const supabase = getSupabase();
    if (!supabase) return;
    // Read the stored session rather than `getUser`, which asks the server: an
    // offline visit got no user back, so Settings offered "Sign in" and hid
    // "Sign out" from someone who was signed in. This only labels the account;
    // the server still verifies every request.
    void supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!cancelled) setUserEmail(data.session?.user.email ?? null);
      })
      .catch(() => {});
    // The session can end while Settings is open (it expired, or another tab
    // signed out). The status pill then asked to sign in while this still
    // said "Signed in as" and offered Sign out.
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!cancelled) setUserEmail(session?.user.email ?? null);
    });
    return () => {
      cancelled = true;
      data.subscription.unsubscribe();
    };
  }, []);

  if (!settings) {
    return (
      <LoadingStatus label="Loading settings">
        <div className="bg-card/40 h-40 animate-pulse rounded-xl border" />
      </LoadingStatus>
    );
  }

  const workday = workdayDraft ?? settings;
  const workdayInvalid = workdayDraft !== null;
  const workdayBlank = workdayInvalid && (!workday.workdayStart || !workday.workdayEnd);

  return (
    <div className="grid w-full items-start gap-4 lg:grid-cols-2">
      {saveError ? (
        <p
          role="alert"
          className="bg-card text-destructive rounded-md border px-3 py-2 text-sm lg:col-span-2"
        >
          {saveError}
        </p>
      ) : null}
      <Section title="Appearance" description="Light, dark, or follow the system.">
        <div
          role="group"
          aria-label="Color theme"
          className="bg-bg-sunken grid grid-cols-3 gap-1 rounded-lg border p-1"
        >
          {(['light', 'dark', 'system'] as const).map((opt) => (
            <button
              key={opt}
              type="button"
              aria-pressed={theme === opt}
              onClick={() => {
                setTheme(opt);
                patch({ theme: opt });
              }}
              className={cn(
                'min-h-10 rounded-md px-3 text-sm font-medium capitalize',
                theme === opt
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {opt}
            </button>
          ))}
        </div>
      </Section>

      <Section title="Workday" description="Drives the Today rail and the week views.">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Workday start">
            <input
              type="time"
              value={workday.workdayStart}
              onChange={(e) => editWorkday({ workdayStart: e.target.value })}
              aria-invalid={workdayInvalid || undefined}
              aria-describedby={workdayInvalid ? 'workday-error' : undefined}
              className="input"
            />
          </Field>
          <Field label="Workday end">
            <input
              type="time"
              value={workday.workdayEnd}
              onChange={(e) => editWorkday({ workdayEnd: e.target.value })}
              aria-invalid={workdayInvalid || undefined}
              aria-describedby={workdayInvalid ? 'workday-error' : undefined}
              className="input"
            />
          </Field>
          {workdayInvalid ? (
            <p id="workday-error" role="alert" className="text-destructive col-span-2 text-xs">
              {workdayBlank
                ? 'Enter both workday times to save.'
                : 'The workday must end after it starts. Change the other time to save.'}
            </p>
          ) : null}
          <Field label="Week starts on">
            <select
              value={settings.weekStartsOn}
              onChange={(e) => patch({ weekStartsOn: Number(e.target.value) as 0 | 1 })}
              className="input"
            >
              <option value={1}>Monday</option>
              <option value={0}>Sunday</option>
            </select>
          </Field>
          <Field label="Daily review at" hint="Saved, but the prompt is still manual.">
            <input
              type="time"
              value={reviewDraft ?? settings.dailyReviewAt}
              onChange={(e) => {
                if (!e.target.value) {
                  setReviewDraft('');
                  return;
                }
                setReviewDraft(null);
                void patch({ dailyReviewAt: e.target.value });
              }}
              onBlur={() => setReviewDraft(null)}
              className="input"
            />
          </Field>
        </div>
      </Section>

      <Section
        title="Projects"
        description="When a project counts as slipping for want of recent work."
      >
        <Field label="Slipping after (days)">
          <NumberSettingInput
            min={1}
            max={365}
            value={settings.slippingDays}
            onCommit={(value) => patch({ slippingDays: value })}
            className="input max-w-xs"
          />
        </Field>
      </Section>

      <Section title="Default view" description="Where Taskify opens.">
        <select
          aria-label="Default view"
          value={settings.defaultView}
          onChange={(e) => patch({ defaultView: e.target.value as Settings['defaultView'] })}
          className="input max-w-xs capitalize"
        >
          {DEFAULT_VIEWS.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
      </Section>

      <Section
        title="Organizations"
        description="Create work lanes for each company or team. Unassigned work stays Personal."
        wide
      >
        <OrganizationsManager />
      </Section>

      <Section title="Pen and stylus" description="First class S-Pen.">
        <Toggle
          label="Lefty mode"
          description="Saved, but the whiteboard toolbar does not move yet."
          checked={settings.leftyMode}
          onChange={(v) => patch({ leftyMode: v })}
        />
      </Section>

      <Section title="Focus mode" description="Pomodoro timer defaults.">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Focus minutes">
            <NumberSettingInput
              min={5}
              max={90}
              value={settings.pomodoroFocusMinutes}
              onCommit={(value) => patch({ pomodoroFocusMinutes: value })}
              className="input"
            />
          </Field>
          <Field label="Break minutes">
            <NumberSettingInput
              min={1}
              max={30}
              value={settings.pomodoroBreakMinutes}
              onCommit={(value) => patch({ pomodoroBreakMinutes: value })}
              className="input"
            />
          </Field>
        </div>
      </Section>

      <Section
        title="Reminders"
        description="Web Notifications API. Service worker delivers when the tab is open."
      >
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs',
              perm === 'granted'
                ? 'border-success/30 bg-success/10 text-success'
                : 'text-muted-foreground',
            )}
          >
            <span
              className="size-1.5 rounded-full"
              style={{
                background:
                  perm === 'granted'
                    ? 'var(--color-success)'
                    : perm === 'denied'
                      ? 'var(--color-destructive)'
                      : 'var(--color-warning)',
              }}
            />
            {PERMISSION_LABEL[perm]}
          </span>
          {perm === 'denied' ? (
            // Browsers do not prompt again once permission is denied, so a
            // request button here would do nothing when pressed.
            <p className="text-muted-foreground text-xs">
              Notifications are blocked for this site. Allow them in your browser&apos;s site
              settings to get reminders.
            </p>
          ) : perm === 'unsupported' ? (
            <p className="text-muted-foreground text-xs">
              This browser cannot show notifications, so reminders will not go off on this device.
            </p>
          ) : perm !== 'granted' ? (
            <button
              type="button"
              onClick={async () => setPerm(await requestNotifications())}
              className="bg-primary text-primary-foreground h-10 rounded-md px-3 text-xs font-medium"
            >
              Request permission
            </button>
          ) : null}
        </div>
      </Section>

      <Section
        title="Sync"
        description="Keep task and project changes current across signed-in devices."
        wide
      >
        <Toggle
          label="Enable sync on this device"
          description="Pushes local changes up and streams others' changes down, live."
          checked={settings.syncEnabled}
          onChange={(v) => patch({ syncEnabled: v })}
        />
        {settings.syncEnabled ? (
          <div className="mt-3 grid gap-3 border-t pt-3">
            {!isSupabaseConfigured() ? (
              <div
                role="alert"
                className="border-warning/30 bg-warning/10 text-warning rounded-md border px-3 py-2 text-xs"
              >
                Supabase env vars are not set. Add NEXT_PUBLIC_SUPABASE_URL and
                NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to .env.local.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex flex-wrap items-center gap-2">
                    <SyncStatus />
                    <LastSynced />
                  </span>
                  {userEmail ? (
                    <span className="text-muted-foreground min-w-0 truncate text-xs">
                      Signed in as {userEmail}
                    </span>
                  ) : null}
                </div>
                {userEmail ? (
                  <form action="/auth/signout" method="post">
                    <button
                      type="submit"
                      className="bg-card hover:bg-accent h-10 rounded-md border px-3 text-xs"
                    >
                      Sign out
                    </button>
                  </form>
                ) : (
                  <a
                    href="/login"
                    className="bg-primary text-primary-foreground inline-flex h-10 w-fit items-center rounded-md px-3 text-xs font-medium"
                  >
                    Sign in to sync
                  </a>
                )}
              </>
            )}
          </div>
        ) : null}
      </Section>

      <Section
        title="Data"
        description="Export tasks, projects, and whiteboards, or import a backup."
        wide
      >
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              exportWith((data) => downloadJson(data, `ops-dashboard-${todayIso()}.json`))
            }
            className="bg-card hover:bg-accent h-10 rounded-md border px-3 text-xs"
          >
            Export JSON
          </button>
          <button
            type="button"
            onClick={() =>
              exportWith((data) =>
                downloadText(
                  tasksToMarkdown(data.tasks, 'Taskify tasks'),
                  `ops-dashboard-${todayIso()}.md`,
                ),
              )
            }
            className="bg-card hover:bg-accent h-10 rounded-md border px-3 text-xs"
          >
            Export markdown
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="bg-card hover:bg-accent h-10 rounded-md border px-3 text-xs"
          >
            Import JSON
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={async (e) => {
              const input = e.currentTarget;
              const file = input.files?.[0];
              if (!file) return;
              setDataMessage(null);
              try {
                const text = await file.text();
                let parsed: unknown;
                try {
                  parsed = JSON.parse(text);
                } catch {
                  // The parser's own message quotes the bytes it stopped at and
                  // is worded differently in every browser.
                  throw new Error(
                    `${file.name} is not a JSON file. Choose a file made by Export JSON.`,
                  );
                }
                await importAll(parsed);
                setDataMessage({ ok: true, text: `Imported ${file.name}.` });
              } catch (err) {
                setDataMessage({ ok: false, text: `Import failed: ${(err as Error).message}` });
              } finally {
                input.value = '';
              }
            }}
          />
        </div>
        <p role="status" className="text-muted-foreground mt-2 text-xs empty:sr-only">
          {dataMessage?.ok ? dataMessage.text : null}
        </p>
        {dataMessage && !dataMessage.ok ? (
          <p role="alert" className="text-destructive mt-2 text-xs">
            {dataMessage.text}
          </p>
        ) : null}
      </Section>
    </div>
  );
}

/**
 * A number setting that keeps the typed text until it is a value in range.
 *
 * `normalizeSettings` clamps every number into its range, and the fields used
 * to save on each keystroke. Partial input was clamped before the next digit
 * arrived: clearing "Focus minutes" and typing 45 saved 5 at the "4", and the
 * "5" then made it 55. Save as soon as the draft is in range, and otherwise
 * on blur or Enter, when the settings clamp is the right answer. A blank
 * field keeps the saved value.
 */
function NumberSettingInput({
  value,
  min,
  max,
  onCommit,
  className,
}: {
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => unknown;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // The value last saved from this draft; `value` updates only once it lands.
  const saved = useRef<number | null>(null);

  function parsed(text: string): number | null {
    if (!text.trim()) return null;
    const next = Number(text);
    return Number.isFinite(next) ? next : null;
  }

  function finish() {
    if (draft === null) return;
    const next = parsed(draft);
    setDraft(null);
    const already = saved.current ?? value;
    saved.current = null;
    if (next !== null && next !== already) void onCommit(next);
  }

  return (
    <input
      type="number"
      min={min}
      max={max}
      value={draft ?? value}
      onChange={(e) => {
        setDraft(e.target.value);
        const next = parsed(e.target.value);
        if (next !== null && Number.isInteger(next) && next >= min && next <= max) {
          saved.current = next;
          void onCommit(next);
        }
      }}
      onBlur={finish}
      onKeyDown={(e) => {
        if (isComposingKeyEvent(e)) return;
        if (e.key === 'Enter') finish();
      }}
      className={className}
    />
  );
}

function Section({
  title,
  description,
  children,
  wide = false,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <section className={cn('surface p-4', wide && 'lg:col-span-2')}>
      <header className="mb-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="text-muted-foreground text-xs">{description}</p>
      </header>
      {children}
    </section>
  );
}

/**
 * A labelled setting. A hint is the field's description, not part of its
 * name: inside the <label> it was read as one name, "Daily review at Saved,
 * but the prompt is still manual.", so it now sits after the label and is
 * attached with aria-describedby.
 */
function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactElement<{ 'aria-describedby'?: string }>;
}) {
  const hintId = useId();
  const describedBy = [children.props['aria-describedby'], hint ? hintId : undefined]
    .filter(Boolean)
    .join(' ');
  return (
    <div className="text-muted-foreground flex flex-col gap-1 text-xs">
      <label className="flex flex-col gap-1">
        <span>{label}</span>
        {hint ? cloneElement(children, { 'aria-describedby': describedBy }) : children}
      </label>
      {hint ? (
        <span id={hintId} className="text-subtle-foreground text-[11px]">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

function Toggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  // The whole row stays one click target, but the checkbox is named by the
  // label alone and described by the description. Named by the wrapping
  // <label>, it read both sentences as its name.
  const labelId = useId();
  const descriptionId = useId();
  return (
    <label className="border-border/70 flex cursor-pointer items-start justify-between gap-3 border-t py-3 first:border-t-0">
      <div>
        <div id={labelId} className="text-sm">
          {label}
        </div>
        <div id={descriptionId} className="text-muted-foreground text-xs">
          {description}
        </div>
      </div>
      <span
        className={cn(
          'relative mt-1 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors',
          checked ? 'bg-primary' : 'bg-muted',
        )}
      >
        <span
          className={cn(
            'bg-background inline-block size-4 rounded-full transition-transform',
            checked ? 'translate-x-4' : 'translate-x-0.5',
          )}
        />
        <input
          type="checkbox"
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          className="sr-only"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
      </span>
    </label>
  );
}
