'use client';

import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, CheckCircle2, Flame, Share2, ShieldCheck, Sparkles, Target } from 'lucide-react';
import { getDb, weekStartIso } from '@ops-dashboard/core';
import { LoadingStatus } from '@/components/loading-status';
import { ViewShell } from '@/components/view-shell';
import { ActivityHeatmap } from '@/components/activity-heatmap';
import { activityTimestampWithin, loadActivity } from '@/lib/activity';
import { computeStreak } from '@/lib/routines';
import { journalEntriesBetween } from '@/lib/journal';
import { computeIdentityScore, computeIdentitySections, identityBand } from '@/lib/identity-score';
import { shareOrCopy, type ShareOutcome } from '@/lib/share';
import { useLiveSettings } from '@/lib/use-settings';
import { useToday } from '@/lib/use-today';
import { cn } from '@ops-dashboard/ui';

// ─── Stat card ───────────────────────────────────────────────────────────────

interface StatCardProps {
  label: string;
  value: number | string;
  icon: React.ElementType;
  tone?: string;
  sub?: string;
}

function StatCard({ label, value, icon: Icon, tone = 'text-primary', sub }: StatCardProps) {
  return (
    <div className="surface flex items-center gap-4 px-5 py-4">
      <div
        className={cn(
          'bg-primary-soft flex size-9 shrink-0 items-center justify-center rounded-[10px]',
          tone,
        )}
      >
        <Icon className="size-4" aria-hidden />
      </div>
      <div className="min-w-0">
        <div className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
          {label}
        </div>
        <div className="mt-0.5 flex items-baseline gap-1.5">
          <span className="font-mono text-xl leading-none font-semibold tabular-nums">{value}</span>
          {sub ? <span className="text-muted-foreground text-xs">{sub}</span> : null}
        </div>
      </div>
    </div>
  );
}

/** `value` is undefined until the activity has been read. */
function ScoreBar({ label, value }: { label: string; value: number | undefined }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-foreground text-xs font-medium">{label}</span>
        <span className="text-subtle-foreground font-mono text-[10px] tabular-nums">
          {value === undefined ? '-' : `${value}%`}
        </span>
      </div>
      <div className="bg-bg-sunken h-2 overflow-hidden rounded-full">
        <div
          className="bg-primary h-full rounded-full transition-all"
          style={{ width: `${value ?? 0}%` }}
        />
      </div>
    </div>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

const SHARE_MESSAGES: Partial<Record<ShareOutcome, string>> = {
  copied: 'Score copied to the clipboard.',
  failed: 'Could not share or copy your score.',
};

export default function HabitsPage() {
  const [shareOutcome, setShareOutcome] = useState<ShareOutcome | null>(null);
  // The heatmap and weekly counts end on today. Without the day in the deps the
  // query re-ran only on a database change, so a page left open overnight kept
  // ending on yesterday.
  const today = useToday();
  const data = useLiveQuery(async () => {
    return loadActivity(365);
  }, [today]);

  const weekStartsOn = useLiveSettings().weekStartsOn;

  const stats = useLiveQuery(async () => {
    const db = getDb();

    // Best streak across all active routines
    const routines = await db.routines.filter((r) => !r.deletedAt && !r.archivedAt).toArray();
    const allChecks = await db.routineChecks.filter((c) => !c.deletedAt).toArray();

    let bestStreak = 0;
    for (const routine of routines) {
      const checks = allChecks.filter((c) => c.routineId === routine.id);
      const streak = computeStreak(checks, today);
      if (streak > bestStreak) bestStreak = streak;
    }

    // Journal entries from the start of the user's week through today
    const weekStart = weekStartIso(weekStartsOn);

    const journalEntries = journalEntriesBetween(
      await db.journalEntries.toArray(),
      weekStart,
      today,
    );

    // Tasks completed this week
    const weekStartInstant = new Date(`${weekStart}T00:00:00`);
    const todayEndInstant = new Date(`${today}T23:59:59.999`);
    const completedTasks = await db.tasks
      .filter(
        (t) =>
          !t.deletedAt &&
          t.status === 'done' &&
          activityTimestampWithin(t.completedAt, weekStartInstant, todayEndInstant),
      )
      .toArray();

    // Total activity points (sum of all counts)
    const totalCount = (data ?? []).reduce((sum, d) => sum + d.count, 0);

    return {
      bestStreak,
      journalCount: journalEntries.length,
      completedCount: completedTasks.length,
      totalPoints: Math.round(totalCount),
    };
  }, [data, weekStartsOn, today]);

  const activity = data ?? [];
  const hasActivity = activity.some((d) => d.count > 0);
  const activeDays = activity.filter((d) => d.count > 0).length;
  // A rolling window ending today, not the calendar week: the "Tasks done" and
  // "Journal entries" cards count from the user's week start, so this one is
  // labelled "last 7 days" rather than "this week" to keep the two apart.
  const weeklyActiveDays = activity.slice(-7).filter((d) => d.count > 0).length;
  const bestStreak = stats?.bestStreak ?? 0;
  const completedCount = stats?.completedCount ?? 0;
  const journalCount = stats?.journalCount ?? 0;
  const totalPoints = stats?.totalPoints ?? 0;
  const identityInput = {
    bestStreak,
    weeklyActiveDays,
    activeDays,
    completedCount,
    journalCount,
    totalPoints,
  };
  // Until both reads resolve every input above is a stand-in 0, so the page
  // showed a 0/100 score and empty stats, and Share sent that 0 score out.
  const loaded = data !== undefined && stats !== undefined;
  const identityScore = computeIdentityScore(identityInput);
  const sectionScores = computeIdentitySections(identityInput);
  const band = identityBand(identityScore);

  async function shareIdentityScore() {
    // Without a native share sheet (most desktops) the score goes to the
    // clipboard, and the button gave no sign that anything happened.
    setShareOutcome(null);
    // `bestStreak` is the longest streak still running across routines, the
    // same number the "Current streak" card shows. Calling it a best streak in
    // the shared text claimed it was the user's record.
    const outcome = await shareOrCopy({
      title: 'Identity Calendar',
      text: `Identity score: ${identityScore}/100 (${band}). Active on ${weeklyActiveDays} of the last 7 days, ${bestStreak}-day current streak.`,
      url: typeof window !== 'undefined' ? window.location.href : undefined,
    });
    setShareOutcome(outcome);
  }
  const shareMessage = shareOutcome ? SHARE_MESSAGES[shareOutcome] : undefined;

  return (
    <ViewShell
      eyebrow="Build"
      title="Identity Calendar"
      subtitle="Track the daily actions that prove who you are becoming."
    >
      <div className="flex flex-col gap-5">
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <section className="surface relative overflow-hidden p-5">
            <div
              aria-hidden
              className="absolute inset-0 bg-[radial-gradient(circle_at_12%_10%,color-mix(in_oklch,var(--primary)_24%,transparent),transparent_32%),radial-gradient(circle_at_88%_0%,color-mix(in_oklch,var(--success)_15%,transparent),transparent_34%)]"
            />
            <div className="relative flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
              <div>
                <div className="bg-card/70 text-muted-foreground mb-2 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs backdrop-blur">
                  <ShieldCheck className="text-primary size-3.5" aria-hidden />
                  Identity score
                </div>
                <div className="flex items-end gap-2">
                  <span className="font-mono text-6xl leading-none font-semibold tracking-tight tabular-nums md:text-7xl">
                    {loaded ? identityScore : '-'}
                  </span>
                  <span className="text-subtle-foreground pb-2 font-mono text-sm">/100</span>
                </div>
                {loaded ? (
                  <div className="bg-card/65 text-primary mt-2 inline-flex rounded-full border px-3 py-1 font-mono text-[10px] tracking-[0.14em] uppercase backdrop-blur">
                    {band}
                  </div>
                ) : null}
                <p className="text-muted-foreground mt-3 max-w-xl text-sm leading-6">
                  Built from streak, weekly consistency, completed tasks, reflection, and the
                  year-long activity signal.
                </p>
              </div>
              <div className="grid min-w-[220px] grid-cols-2 gap-2">
                <div className="bg-card/70 rounded-[14px] border p-3 backdrop-blur">
                  <div className="font-mono text-xl font-semibold tabular-nums">
                    {data === undefined ? '-' : weeklyActiveDays}/7
                  </div>
                  <div className="text-subtle-foreground mt-1 font-mono text-[10px] tracking-[0.14em] uppercase">
                    of the last 7 days
                  </div>
                </div>
                <div className="bg-card/70 rounded-[14px] border p-3 backdrop-blur">
                  <div className="font-mono text-xl font-semibold tabular-nums">
                    {data === undefined ? '-' : activeDays}
                  </div>
                  <div className="text-subtle-foreground mt-1 font-mono text-[10px] tracking-[0.14em] uppercase">
                    active days
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void shareIdentityScore()}
                disabled={!loaded}
                className="hairline bg-card/75 text-foreground hover:bg-accent inline-flex h-9 items-center gap-2 rounded-[10px] border px-3 text-xs font-medium transition-colors disabled:opacity-50"
              >
                <Share2 className="text-primary size-3.5" aria-hidden />
                Share score
              </button>
              {/* Rendered empty up front so screen readers announce the change. */}
              <p
                role="status"
                className={cn(
                  'text-xs',
                  shareOutcome === 'failed' ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                {shareMessage}
              </p>
            </div>
          </section>

          <section className="surface p-5">
            <div className="mb-4 flex items-center gap-2">
              <Target className="text-primary size-4" aria-hidden />
              <div>
                <h2 className="text-sm font-semibold tracking-tight">Identity sections</h2>
                <p className="text-muted-foreground text-xs">
                  Each score is normalized to a weekly or monthly target.
                </p>
              </div>
            </div>
            <div className="flex flex-col gap-3">
              {sectionScores.map((score) => (
                <ScoreBar
                  key={score.label}
                  label={`${score.label} · ${score.target}`}
                  value={loaded ? score.value : undefined}
                />
              ))}
            </div>
          </section>
        </div>

        {/* Stat cards */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label="Current streak"
            value={stats?.bestStreak ?? '-'}
            icon={Flame}
            tone="text-primary"
            sub={stats?.bestStreak === 1 ? 'day' : 'days'}
          />
          <StatCard
            label="Tasks done"
            value={stats?.completedCount ?? '-'}
            icon={CheckCircle2}
            tone="text-success"
            sub="this week"
          />
          <StatCard
            label="Journal entries"
            value={stats?.journalCount ?? '-'}
            icon={BookOpen}
            tone="text-priority-med"
            sub="this week"
          />
          <StatCard
            label="Activity pts"
            value={stats?.totalPoints ?? '-'}
            icon={Sparkles}
            tone="text-warning"
            sub="last year"
          />
        </div>

        {/* Heatmap */}
        <div>
          <h2 className="text-subtle-foreground mb-2 font-mono text-[10px] tracking-[0.18em] uppercase">
            Activity · Last 365 days
          </h2>
          {data === undefined ? (
            <LoadingStatus label="Loading activity">
              <div className="surface text-muted-foreground flex h-40 animate-pulse items-center justify-center text-sm">
                Loading…
              </div>
            </LoadingStatus>
          ) : !hasActivity ? (
            <div className="surface flex h-40 flex-col items-center justify-center gap-2 text-center">
              <span className="text-2xl" aria-hidden>
                🌱
              </span>
              <p className="text-foreground text-sm font-medium">A clean slate.</p>
              <p className="text-muted-foreground max-w-xs text-xs">
                Complete tasks, check off routines, or write a journal entry - every action lights
                up the grid.
              </p>
            </div>
          ) : (
            <ActivityHeatmap data={data} />
          )}
        </div>

        {/* Scoring key. The heatmap draws its own Less/More color legend in its
            real ramp; a second swatch row here used theme colors that did not
            match the grid. */}
        {hasActivity && (
          <div className="text-subtle-foreground flex items-center gap-2 text-[11px]">
            <span className="ml-auto font-mono text-[10px] tracking-[0.18em] uppercase">
              task ×1 · routine ×2 · journal ×3 · work ×0.5/30 min
            </span>
          </div>
        )}
      </div>
    </ViewShell>
  );
}
