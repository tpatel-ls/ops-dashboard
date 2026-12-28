'use client';

import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useRef, useState, useTransition } from 'react';
import {
  Activity,
  ArrowRight,
  Bot,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Database,
  Gauge,
  Headphones,
  Link2,
  MessageSquareText,
  PhoneCall,
  Radar,
  Route,
  ShieldCheck,
  Sparkles,
  Upload,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { format, isValid, parseISO } from 'date-fns';
import { getDb, isoDay } from '@ops-dashboard/core';
import type { Task, TaskStatus } from '@ops-dashboard/core';
import { cn } from '@ops-dashboard/ui';
import { ViewShell } from '@/components/view-shell';
import { findPortfolioProject } from '@/lib/import-projects';
import { syncLsgLaunchPlan } from '@/lib/lsg-work-setup';
import { useToday } from '@/lib/use-today';
import { safeTaskTags } from '@/lib/task-query';
import { countLabel } from '@/lib/count-label';

const STATUS_TONE: Record<TaskStatus, string> = {
  backlog: 'bg-bg-sunken text-subtle-foreground border-border',
  todo: 'bg-primary/10 text-primary border-primary/30',
  doing: 'bg-warning/10 text-warning border-warning/40',
  blocked: 'bg-destructive/10 text-destructive border-destructive/35',
  done: 'bg-success/10 text-success border-success/35',
  archived: 'bg-bg-sunken text-subtle-foreground border-border',
};

const CAPABILITIES: Array<{
  title: string;
  detail: string;
  icon: LucideIcon;
  terms: string[];
}> = [
  {
    title: 'Phone-system plug-in',
    detail: 'Connect to RingCentral or NICE without replacing the customer stack.',
    icon: Link2,
    terms: ['ringcentral', 'nice', 'phone system', 'dialing interface'],
  },
  {
    title: 'Lead ordering',
    detail: 'CRM or CSV intake, answer propensity, buyer fit, and time-of-day sequencing.',
    icon: Route,
    terms: ['lead list', 'smart call ordering', 'scoring'],
  },
  {
    title: 'Parallel dialing',
    detail: 'Multiple calls per rep, live-answer detection, voicemail and dead-number filtering.',
    icon: PhoneCall,
    terms: ['parallel dialing', 'predictive'],
  },
  {
    title: 'Rep assist',
    detail: 'History, script, objection handling, transcription, and call context in one panel.',
    icon: Headphones,
    terms: ['rep assist', 'scripts', 'transcribe'],
  },
  {
    title: 'No-answer follow-up',
    detail: 'SMS fallback, Apple Messages for Business path, callback tasks, and sequence rules.',
    icon: MessageSquareText,
    terms: ['no-answers', 'follow-up', 'blue-text', 'apple messaging'],
  },
  {
    title: 'CRM write-back',
    detail: 'Outcomes, recordings, transcripts, notes, and next actions written automatically.',
    icon: Database,
    terms: ['crm', 'write-back'],
  },
  {
    title: 'Manager live dashboard',
    detail: 'Reached, talk time, conversions, rep performance, scripts, and callback backlog.',
    icon: Gauge,
    terms: ['manager live dashboard', 'dashboard'],
  },
  {
    title: 'Overflow agents',
    detail: 'LSG humans or AI voice agents catch after-hours and maxed-out capacity.',
    icon: Bot,
    terms: ['overflow', 'ai voice', 'handoff'],
  },
];

const VENDOR_RAILS: Array<{
  name: string;
  status: string;
  icon: LucideIcon;
  detail: string;
}> = [
  {
    name: 'RingCentral',
    status: 'Voice, call control, call logs, recordings, SMS',
    icon: PhoneCall,
    detail:
      'Best first connector for click-to-call, active call control, call results, and call recording ingestion.',
  },
  {
    name: 'NICE CXone',
    status: 'Auth, agent sessions, realtime/reporting, digital engagement',
    icon: Headphones,
    detail: 'Enterprise connector path for teams already running CXone contact-center workflows.',
  },
  {
    name: 'Apple messaging',
    status: 'Approved business messaging path required',
    icon: MessageSquareText,
    detail:
      'Blue texting should use Apple Messages for Business or an approved MSP, with SMS and callback fallback.',
  },
  {
    name: 'CRM write-back',
    status: 'Schema-first connector',
    icon: Database,
    detail:
      'Normalize leads, attempts, recordings, transcripts, dispositions, notes, and next actions.',
  },
];

const SCRIPT_STEPS = [
  'Import leads',
  'Score and sequence',
  'Dial in parallel',
  'Connect live answers',
  'Assist the rep',
  'Follow up no-answers',
  'Write back to CRM',
  'Escalate overflow',
];

function isOpen(task: Task): boolean {
  return task.status !== 'done' && task.status !== 'archived';
}

function taskText(task: Task): string {
  return `${task.title} ${task.notes ?? ''} ${safeTaskTags(task.tags).join(' ')}`.toLowerCase();
}

function capabilityProgress(tasks: Task[], terms: string[]) {
  const matched = tasks.filter((task) => {
    // Build the haystack once per task: `taskText` joins tags and lowercases
    // the whole string, and it does not vary across the terms being tested.
    const text = taskText(task);
    return terms.some((term) => text.includes(term));
  });
  const done = matched.filter((task) => task.status === 'done').length;
  const pct = matched.length > 0 ? Math.round((done / matched.length) * 100) : 0;
  return { matched, pct };
}

/**
 * Earliest usable planning instant for a task, plus whether it carries a time.
 * Imported and synced rows can hold a malformed date, and an Invalid Date here
 * reached `format`, which throws `RangeError` and takes the whole command
 * center down with it. It also made the schedule sort compare `NaN`. Skip
 * unparseable values and fall through to the next field instead.
 */
function taskInstant(task: Task): { at: Date; timed: boolean } | null {
  const candidates: Array<{ value: string | undefined; timed: boolean }> = [
    { value: task.startAt, timed: true },
    { value: task.scheduledFor, timed: false },
    { value: task.dueAt, timed: false },
  ];
  for (const { value, timed } of candidates) {
    if (!value) continue;
    const parsed = parseISO(value);
    if (isValid(parsed)) return { at: parsed, timed };
  }
  return null;
}

/** The planning date as shown, naming the year when it is not this one. */
function dateLabel({ at, timed }: { at: Date; timed: boolean }, today: string): string {
  const day = isoDay(at).slice(0, 4) === today.slice(0, 4) ? 'EEE, MMM d' : 'EEE, MMM d, yyyy';
  return format(at, timed ? `${day} h:mm a` : day);
}

export function PowerDialerCommandCenter() {
  const [syncing, startSync] = useTransition();
  const syncingRef = useRef(false);
  const today = useToday();
  const [syncError, setSyncError] = useState<string | null>(null);
  const [synced, setSynced] = useState(false);

  const data = useLiveQuery(async () => {
    const db = getDb();
    const [projects, tasks] = await Promise.all([
      db.projects.toArray().then((all) => all.filter((p) => !p.deletedAt && !p.archivedAt)),
      db.tasks.toArray().then((all) => all.filter((t) => !t.deletedAt && t.status !== 'archived')),
    ]);
    // Match as the launch-plan import does: a raw trim() threw on a synced row
    // with a non-text name, and a different rule could miss the project the
    // import had just upgraded.
    const powerDialer = findPortfolioProject(projects, 'Power Dialer');
    const blueText = findPortfolioProject(projects, 'Blue Text');
    const projectIds = new Set([powerDialer?.id, blueText?.id].filter(Boolean));
    const launchTasks = tasks.filter((task) => task.projectId && projectIds.has(task.projectId));
    return { projects, powerDialer, blueText, launchTasks };
  });

  const summary = useMemo(() => {
    const tasks = data?.launchTasks ?? [];
    const open = tasks.filter(isOpen);
    const doing = tasks.filter((task) => task.status === 'doing').length;
    const done = tasks.filter((task) => task.status === 'done').length;
    const urgent = open.filter((task) => task.priority >= 3).length;
    const pct = tasks.length > 0 ? Math.round((done / tasks.length) * 100) : 0;
    const scheduledCandidates = tasks
      .filter(isOpen)
      .flatMap((task) => {
        const instant = taskInstant(task);
        return instant ? [{ task, instant }] : [];
      })
      .sort((a, b) => a.instant.at.getTime() - b.instant.at.getTime());
    const scheduled = scheduledCandidates.slice(0, 8);

    return {
      total: tasks.length,
      open: open.length,
      doing,
      done,
      urgent,
      pct,
      scheduled,
      scheduledCount: scheduledCandidates.length,
    };
  }, [data]);
  // Until the first read, every count is 0 and no project is found, which
  // read as an empty launch with the Power Dialer project still to create.
  const loaded = data !== undefined;
  const count = (value: number) => (loaded ? value : '-');

  function handleSync() {
    // The transition must own the promise. Firing it and returning ended the
    // pending state at once, so the button never showed "Syncing" or disabled
    // itself, a second click ran a concurrent import that could create the
    // launch projects twice, and a failure was an unhandled rejection (an
    // uncaught error in an async transition reaches the error boundary).
    if (syncingRef.current) return;
    syncingRef.current = true;
    setSyncError(null);
    setSynced(false);
    startSync(async () => {
      try {
        await syncLsgLaunchPlan();
        setSynced(true);
      } catch {
        setSyncError('Could not finish syncing the launch plan. Try again.');
      } finally {
        syncingRef.current = false;
      }
    });
  }

  return (
    <ViewShell
      eyebrow="LSG"
      title="Power Dialer"
      subtitle="Blue text, phone-system integration, rep assist, follow-up, CRM write-back, and manager controls in one launch surface."
      fullWidth
      compactHeader
      actions={
        <>
          {syncError ? (
            <p role="alert" className="text-destructive text-xs">
              {syncError}
            </p>
          ) : null}
          {/* Rendered empty up front so screen readers announce the change.
              The button only went from "Syncing" back to "Sync launch plan",
              which looked the same as a sync that never ran. */}
          <p role="status" className="text-muted-foreground text-xs">
            {synced ? 'Launch plan synced.' : ''}
          </p>
          <button
            type="button"
            onClick={handleSync}
            disabled={syncing}
            className="hairline bg-card text-foreground hover:bg-accent inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors disabled:opacity-60 sm:min-h-9"
          >
            <Sparkles className="text-primary size-3.5" aria-hidden />
            {syncing ? 'Syncing' : 'Sync launch plan'}
          </button>
        </>
      }
    >
      <div className="grid min-w-0 gap-5">
        <section className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="surface flex min-w-0 flex-col gap-4 p-4 md:p-5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="bg-card text-muted-foreground inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs">
                <Radar className="text-primary size-3.5" aria-hidden />
                Launch command
              </span>
              <span className="bg-card text-muted-foreground inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs">
                <span className="bg-success live-dot size-1.5 rounded-full" aria-hidden />
                {!loaded
                  ? 'Loading launch plan'
                  : data.powerDialer
                    ? 'Power Dialer tracked'
                    : 'Ready to create project'}
              </span>
            </div>
            <div>
              <h2 className="text-lg font-semibold">Launch overview</h2>
              <p className="text-muted-foreground mt-1 max-w-3xl text-sm leading-6">
                Track integration, dialing, rep assist, follow-up, CRM write-back, and manager
                controls.
              </p>
            </div>
            <div className="grid min-w-0 grid-cols-2 gap-2 lg:grid-cols-4">
              <HeroMetric label="Launch tasks" value={count(summary.total)} icon={ClipboardList} />
              <HeroMetric label="Open" value={count(summary.open)} icon={Activity} />
              <HeroMetric label="In progress" value={count(summary.doing)} icon={Workflow} />
              <HeroMetric
                label="Urgent"
                value={count(summary.urgent)}
                icon={ShieldCheck}
                tone="danger"
              />
            </div>
          </div>

          <div className="surface min-w-0 p-4 md:p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold tracking-tight">Launch progress</h3>
                <p className="text-muted-foreground mt-1 text-xs">
                  Blue Text plus Power Dialer tasks.
                </p>
              </div>
              <span className="font-mono text-3xl font-semibold tabular-nums">
                {count(summary.pct)}
                <span className="text-muted-foreground ml-1 text-xs">%</span>
              </span>
            </div>
            <div className="bg-bg-sunken h-2 overflow-hidden rounded-full">
              <div
                className="bg-success h-full rounded-full transition-all"
                style={{ width: `${summary.pct}%` }}
              />
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <MiniMetric label="Done" value={count(summary.done)} />
              <MiniMetric label="Doing" value={count(summary.doing)} />
              <MiniMetric label="Open" value={count(summary.open)} />
            </div>
            <Link
              href="/calendar"
              className="bg-bg-sunken hover:bg-accent mt-4 flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2.5 text-sm transition-colors"
            >
              <CalendarDays className="text-primary size-4" aria-hidden />
              <span className="min-w-0 flex-1">Open calendar schedule</span>
              <ArrowRight className="text-subtle-foreground size-3.5" aria-hidden />
            </Link>
          </div>
        </section>

        <section className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(360px,0.6fr)]">
          <div className="min-w-0">
            <div className="border-border/70 mb-3 flex flex-wrap items-end justify-between gap-3 border-b pb-3">
              <div>
                <h2 className="text-base font-semibold tracking-tight">Capability map</h2>
                <p className="text-muted-foreground mt-1 text-sm">
                  Each card is backed by launch tasks under the LSG org lane.
                </p>
              </div>
              <Link
                href="/projects"
                className="text-primary inline-flex items-center gap-1 text-xs font-medium hover:underline"
              >
                Open projects
                <ArrowRight className="size-3" aria-hidden />
              </Link>
            </div>
            <div className="grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-4">
              {CAPABILITIES.map((capability) => {
                const Icon = capability.icon;
                const progress = capabilityProgress(data?.launchTasks ?? [], capability.terms);
                return (
                  <article key={capability.title} className="surface-flat min-w-0 p-3">
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <span className="bg-card text-primary flex size-9 items-center justify-center rounded-lg border">
                        <Icon className="size-4" aria-hidden />
                      </span>
                      <span className="text-subtle-foreground font-mono text-[11px]">
                        {countLabel(progress.matched.length, 'task')}
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold tracking-tight">{capability.title}</h3>
                    <p className="text-muted-foreground mt-1 min-h-12 text-xs leading-5">
                      {capability.detail}
                    </p>
                    {/* The card prints no percentage, so the bar is the only
                        place its progress shows. */}
                    <div
                      className="bg-card mt-3 h-1.5 overflow-hidden rounded-full"
                      role="progressbar"
                      aria-label={`${capability.title} tasks done`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={progress.pct}
                    >
                      <div
                        className="bg-primary h-full rounded-full"
                        style={{ width: `${progress.pct}%` }}
                      />
                    </div>
                  </article>
                );
              })}
            </div>
          </div>

          <div className="surface min-w-0 p-4 md:p-5">
            <div className="mb-4">
              <h2 className="text-base font-semibold tracking-tight">Upcoming calendar</h2>
              <p className="text-muted-foreground mt-1 text-sm">
                Scheduled launch tasks now feed Week, Calendar, and Month.
              </p>
            </div>
            {summary.scheduled.length === 0 ? (
              <div className="bg-bg-sunken/60 text-muted-foreground rounded-lg border border-dashed p-6 text-center text-sm">
                {loaded ? 'No scheduled launch work yet.' : 'Loading launch work.'}
              </div>
            ) : (
              <ol className="flex flex-col gap-2">
                {summary.scheduled.map(({ task, instant }) => {
                  // Open work whose day has passed sorts to the top of this
                  // list, where it read as the next thing coming up.
                  const overdue = isoDay(instant.at) < today;
                  return (
                    <li key={task.id} className="bg-bg-sunken/60 rounded-lg border px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            'font-mono text-[10px] tracking-[0.14em] uppercase',
                            overdue ? 'text-destructive' : 'text-primary',
                          )}
                        >
                          {overdue ? 'Overdue · ' : ''}
                          {dateLabel(instant, today)}
                        </span>
                        <span
                          className={cn(
                            'ml-auto rounded-full border px-2 py-0.5 font-mono text-[10px]',
                            STATUS_TONE[task.status],
                          )}
                        >
                          {task.status}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-sm font-medium">{task.title}</p>
                    </li>
                  );
                })}
              </ol>
            )}
            {summary.scheduledCount > summary.scheduled.length ? (
              <p className="text-muted-foreground mt-2 text-xs">
                And {summary.scheduledCount - summary.scheduled.length} more scheduled task
                {summary.scheduledCount - summary.scheduled.length === 1 ? '' : 's'}.
              </p>
            ) : null}
          </div>
        </section>

        <section className="grid min-w-0 gap-4 xl:grid-cols-3">
          <div className="min-w-0 xl:col-span-2">
            <div className="border-border/70 mb-3 border-b pb-3">
              <h2 className="text-base font-semibold tracking-tight">Integration rails</h2>
              <p className="text-muted-foreground mt-1 text-sm">
                Current research path for customer phone systems, blue messaging, and CRM.
              </p>
            </div>
            <div className="grid min-w-0 gap-3 md:grid-cols-2">
              {VENDOR_RAILS.map((rail) => {
                const Icon = rail.icon;
                return (
                  <article key={rail.name} className="surface-flat min-w-0 p-4">
                    <div className="flex items-start gap-3">
                      <span className="bg-card text-primary flex size-10 shrink-0 items-center justify-center rounded-lg border">
                        <Icon className="size-4" aria-hidden />
                      </span>
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold tracking-tight">{rail.name}</h3>
                        <p className="text-subtle-foreground mt-1 font-mono text-[10px] tracking-[0.12em] uppercase">
                          {rail.status}
                        </p>
                        <p className="text-muted-foreground mt-2 text-xs leading-5">
                          {rail.detail}
                        </p>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>

          <div className="surface min-w-0 p-4 md:p-5">
            <div className="mb-4">
              <h2 className="text-base font-semibold tracking-tight">Sequence</h2>
              <p className="text-muted-foreground mt-1 text-sm">
                The operating loop we are building.
              </p>
            </div>
            <ol className="flex flex-col gap-2">
              {SCRIPT_STEPS.map((step, index) => (
                <li
                  key={step}
                  className="bg-bg-sunken/60 flex items-center gap-3 rounded-lg border px-3 py-2"
                >
                  <span className="bg-card text-primary flex size-7 shrink-0 items-center justify-center rounded-full border font-mono text-[10px]">
                    {index + 1}
                  </span>
                  <span className="text-sm font-medium">{step}</span>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
          <div className="surface min-w-0 p-4 md:p-5">
            <div className="mb-4 flex items-center gap-2">
              <ShieldCheck className="text-primary size-4" aria-hidden />
              <h2 className="text-base font-semibold tracking-tight">Guardrails</h2>
            </div>
            <div className="grid gap-2">
              {[
                'No live dialing until consent, DNC, recording, and opt-out rules are documented.',
                'Apple blue messaging uses Apple Messages for Business or an approved MSP path.',
                'Customer phone systems stay in place. We connect to RingCentral or NICE instead of forcing migration.',
                'AI handoff must preserve lead, transcript, current script, and owner.',
              ].map((item) => (
                <div
                  key={item}
                  className="bg-bg-sunken/60 flex gap-2 rounded-lg border px-3 py-2.5"
                >
                  <CheckCircle2 className="text-success mt-0.5 size-4 shrink-0" aria-hidden />
                  <p className="text-muted-foreground text-sm leading-5">{item}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="surface min-w-0 p-4 md:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold tracking-tight">Pilot dashboard targets</h2>
                <p className="text-muted-foreground mt-1 text-sm">
                  These are the first manager metrics to wire once a vendor connector is live.
                </p>
              </div>
              <Upload className="text-primary size-4" aria-hidden />
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <TargetMetric label="Reach rate" value="18%" detail="answered leads" />
              <TargetMetric label="Talk time" value="2.4h" detail="per rep day" />
              <TargetMetric label="Speed" value="4x" detail="calls per rep" />
              <TargetMetric label="No-answer" value="100%" detail="follow-up queued" />
            </div>
          </div>
        </section>
      </div>
    </ViewShell>
  );
}

function HeroMetric({
  label,
  value,
  icon: Icon,
  tone = 'primary',
}: {
  label: string;
  value: number | '-';
  icon: LucideIcon;
  tone?: 'primary' | 'danger';
}) {
  return (
    <div className="border-primary/35 bg-bg-sunken min-w-0 border-l-2 px-3 py-2">
      <div className="mb-3 flex items-center justify-between">
        <Icon
          className={cn('size-4', tone === 'danger' ? 'text-destructive' : 'text-primary')}
          aria-hidden
        />
        <span className="text-subtle-foreground font-mono text-[10px] tracking-[0.14em] uppercase">
          {label}
        </span>
      </div>
      <div className="font-mono text-3xl font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function MiniMetric({ label, value }: { label: string; value: number | '-' }) {
  return (
    <div className="border-border-strong bg-bg-sunken min-w-0 border-l-2 p-2">
      <div className="font-mono text-xl font-semibold tabular-nums">{value}</div>
      <div className="text-subtle-foreground mt-1 font-mono text-[10px] tracking-[0.14em] uppercase">
        {label}
      </div>
    </div>
  );
}

function TargetMetric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="border-primary/35 bg-bg-sunken min-w-0 border-l-2 p-3">
      <div className="font-mono text-2xl font-semibold tabular-nums">{value}</div>
      <div className="mt-2 text-sm font-semibold tracking-tight">{label}</div>
      <div className="text-muted-foreground mt-1 text-xs">{detail}</div>
    </div>
  );
}
