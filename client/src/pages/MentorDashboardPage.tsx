import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarDays,
  ChartNoAxesCombined,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileCheck2,
  FolderOpen,
  RefreshCw,
  ShieldCheck,
  UsersRound,
} from 'lucide-react';
import type { MentorDashboardResponse } from '../../../packages/contracts';
import { Badge, Button, Card, ErrorState, LoadingState, Notice, ProgressBar } from '../components/ui';
import {
  ProgressBreakdownModal,
  ProgressRing,
  type ProgressBreakdownSpec,
} from '../components/ProgressRing';
import { WelcomeBanner, formatTodayLabel } from '../components/WelcomeBanner';
import { useSession } from '../features/auth/session';
import { OtherTeamsProgressSection } from './ProgressWorkspacePage';
import { api, messageFor } from '../services/api';

export function MentorDashboardPage() {
  const { current } = useSession();
  const [data, setData] = useState<MentorDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [breakdownSpec, setBreakdownSpec] = useState<ProgressBreakdownSpec | null>(null);

  const load = useCallback((signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    api
      .mentorDashboard(signal)
      .then((res) => {
        if (!signal?.aborted) setData(res);
      })
      .catch((err) => {
        if (!signal?.aborted) setError(messageFor(err));
      })
      .finally(() => {
        if (!signal?.aborted) setLoading(false);
      });
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  if (loading && !data) return <LoadingState label="Loading mentor overview..." />;
  if (error && !data) return <ErrorState message={error} onRetry={() => load()} />;
  if (!data) return null;

  const mentorName = current.state === 'ready' ? current.user.fullName : 'Mentor';
  const projectProposals = data.pendingProjectProposalReviews ?? data.pendingProjectReviews ?? 0;
  const projectModifications = data.pendingProjectModificationReviews ?? 0;

  const pendingReviews = [
    {
      label: 'Project Proposals',
      count: projectProposals,
      to: '/mentor/reviews?filter=proposals',
      icon: FolderOpen,
    },
    {
      label: 'Project Modifications',
      count: projectModifications,
      to: '/mentor/reviews?filter=modifications',
      icon: FolderOpen,
    },
    {
      label: 'Task Proposals',
      count: data.pendingProposalReviews,
      to: '/mentor/tasks?tab=proposals',
      icon: ClipboardList,
    },
    {
      label: 'Task Completions',
      count: data.pendingCompletionReviews,
      to: '/mentor/tasks?tab=completions',
      icon: ClipboardCheck,
    },
    {
      label: 'Evidence Verification',
      count: data.pendingEvidenceReviews ?? 0,
      to: '/mentor/tasks?tab=evidence_reviews',
      icon: ShieldCheck,
    },
    {
      label: 'Meeting Requests',
      count: data.pendingMeetingRequests ?? 0,
      to: '/mentor/meetings?tab=requests',
      icon: Clock,
    },
    {
      label: 'Attendance Corrections',
      count: data.pendingAttendanceCorrections ?? 0,
      to: '/mentor/meetings?tab=attendance',
      icon: AlertTriangle,
    },
    {
      label: 'Final Submissions',
      count: data.finalSubmissionsPending ?? 0,
      to: '/mentor/final-submissions',
      icon: FileCheck2,
    },
  ];

  const totalPendingReviews = pendingReviews.reduce((sum, item) => sum + item.count, 0);

  const overviewStats = [
    {
      label: 'Supervised Teams',
      value: data.totalTeams,
      to: '/mentor/teams',
      icon: UsersRound,
    },
    {
      label: 'Approved Active Tasks',
      value: data.approvedActiveTasks,
      to: '/mentor/tasks',
      icon: CheckCircle2,
    },
    {
      label: 'Upcoming Meetings',
      value: data.upcomingMeetings ?? 0,
      to: '/mentor/meetings',
      icon: CalendarDays,
    },
  ];

  const openAttendanceModal = () => {
    const pct = data.teamAttendancePercent ?? null;
    setBreakdownSpec({
      title: 'Team Attendance',
      subtitle: 'Supervised teams attendance summary',
      statusLabel: pct != null ? `${pct}%` : 'N/A',
      statusTone: pct != null ? 'accent' : 'neutral',
      overallValue: pct,
      disclaimer: 'Based on finalized eligible meeting attendance records available for your teams.',
      rows: [
        { label: 'Supervised Teams', value: String(data.totalTeams) },
        { label: 'Upcoming Meetings', value: String(data.upcomingMeetings ?? 0) },
      ],
      note: 'Open the Progress Workspace for full per-team and per-student breakdowns.',
      progressPageHref: '/mentor/progress',
      progressPageLabel: 'Open Progress Workspace',
    });
  };

  const openAssignedTeamModal = (
    t: NonNullable<MentorDashboardResponse['assignedTeamsProgress']>[number],
  ) => {
    const isComplete = t.calculationState === 'complete' && t.overallPercent !== null;
    const overallLabel = isComplete
      ? `${t.overallPercent}%`
      : t.calculationState === 'provisional'
        ? `${t.partialEarned ?? 0} / ${t.assessableWeight} pts`
        : 'N/A';

    setBreakdownSpec({
      title: t.teamName,
      subtitle: `${t.projectTitle ?? 'Project pending'} · Stage: ${t.stage.replace('_', ' ')}`,
      statusLabel:
        t.calculationState === 'complete'
          ? 'Complete'
          : t.calculationState === 'provisional'
            ? 'Provisional'
            : 'Unavailable (N/A)',
      statusTone:
        t.calculationState === 'complete'
          ? 'success'
          : t.calculationState === 'provisional'
            ? 'accent'
            : 'neutral',
      overallValue: isComplete ? t.overallPercent : null,
      overallLabel,
      disclaimer: 'Provisional 40/40/20 model — not an official grade. N/A weights are never redistributed.',
      rows: [
        {
          label: 'Tasks (40%)',
          value: t.taskPercent != null ? `${t.taskPercent}%` : 'N/A',
          percent: t.taskPercent,
        },
        {
          label: 'Evidence (40%)',
          value: t.evidencePercent != null ? `${t.evidencePercent}%` : 'N/A',
          percent: t.evidencePercent,
        },
        {
          label: 'Attendance (20%)',
          value: t.attendancePercent != null ? `${t.attendancePercent}%` : 'N/A',
          percent: t.attendancePercent,
        },
        ...(t.attentionCount > 0
          ? [{ label: 'Attention Flags', value: String(t.attentionCount) }]
          : []),
      ],
      note: `Assessable weight covered: ${t.assessableWeight}%.`,
      progressPageHref: '/mentor/progress',
      progressPageLabel: 'Open Progress Workspace',
    });
  };

  return (
    <div className="space-y-6">
      <WelcomeBanner
        kicker="Mentor Supervision"
        greeting={`Welcome back, ${mentorName}`}
        subtitle={`Tracking ${data.totalTeams} supervised team(s) and ${totalPendingReviews} pending review(s) awaiting your decision.`}
        dateLabel={formatTodayLabel()}
        icon={ClipboardCheck}
        actions={
          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            onClick={() => load()}
            className="border-white bg-white text-[var(--accent-primary)] shadow-[0_6px_18px_rgba(0,0,0,0.16)] hover:border-white hover:bg-white/95 hover:text-[var(--accent-hover)] active:bg-white/90"
          >
            {!loading && <RefreshCw size={14} aria-hidden />}
            Refresh Overview
          </Button>
        }
      />

      {error && <Notice tone="error">{error}</Notice>}

      {/* Centralized Pending Reviews Queue */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-ink)]">Pending Reviews</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Actionable submissions awaiting your mentor decision across all assigned teams.
            </p>
          </div>
          <Badge tone={totalPendingReviews > 0 ? 'accent' : 'success'}>
            {totalPendingReviews > 0 ? `${totalPendingReviews} pending` : 'All caught up'}
          </Badge>
        </div>

        {totalPendingReviews === 0 ? (
          <Notice tone="success">All caught up — no pending reviews require your attention right now.</Notice>
        ) : (
          <div className="stagger-grid grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {pendingReviews.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.label}
                  to={item.to}
                  className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                >
                  <div
                    className={`card-interactive flex items-center justify-between rounded-2xl border p-3.5 ${
                      item.count > 0
                        ? 'border-[var(--accent-border)] border-l-4 border-l-[var(--accent-primary)] bg-[var(--accent-soft)]/85'
                        : 'border-[var(--border-warm)] bg-[var(--bg-canvas)]/70 opacity-85'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-[var(--text-muted)]">{item.label}</p>
                      <p className="mt-1 font-display text-xl font-bold tabular-nums text-[var(--text-ink)]">
                        {item.count}
                      </p>
                    </div>
                    <span
                      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] ${
                        item.count > 0
                          ? 'bg-[var(--bg-surface)] text-[var(--accent-text)] shadow-sm'
                          : 'bg-[var(--bg-raised)] text-[var(--text-muted)]'
                      }`}
                    >
                      <Icon size={18} aria-hidden />
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </Card>

      {/* Compact Overview Metrics */}
      <div className="reveal-section stagger-grid grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {overviewStats.map((m) => {
          const Icon = m.icon;
          return (
            <Link
              key={m.label}
              to={m.to}
              className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
            >
              <Card interactive className="flex h-full items-center justify-between p-4">
                <div>
                  <p className="text-xs font-medium text-[var(--text-muted)]">{m.label}</p>
                  <p className="mt-1 font-display text-2xl font-bold tabular-nums text-[var(--text-ink)]">{m.value}</p>
                </div>
                <div className="rounded-xl bg-[var(--accent-soft)] p-2.5 text-[var(--accent-text)]">
                  <Icon className="h-5 w-5" aria-hidden />
                </div>
              </Card>
            </Link>
          );
        })}

        {/* Real percentage card with clickable ProgressRing (kept separate from Link to avoid nested interactive elements) */}
        <Card className="flex items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[var(--text-muted)]">Team Attendance</p>
            <p className="mt-1 font-display text-2xl font-bold tabular-nums text-[var(--text-ink)]">
              {data.teamAttendancePercent != null ? `${data.teamAttendancePercent}%` : 'N/A'}
            </p>
            <Link
              to="/mentor/meetings?tab=attendance"
              className="arrow-cta mt-1 inline-flex items-center gap-0.5 text-xs font-medium text-[var(--accent-text)] hover:underline"
            >
              Attendance <ArrowUpRight size={12} className="arrow-slide-up-right" aria-hidden />
            </Link>
          </div>
          <ProgressRing
            value={data.teamAttendancePercent ?? null}
            label={`Team Attendance: ${data.teamAttendancePercent != null ? `${data.teamAttendancePercent}%` : 'N/A'}`}
            size={62}
            strokeWidth={18}
            onClick={openAttendanceModal}
          />
        </Card>
      </div>

      {/* Assigned Teams Progress */}
      {data.assignedTeamsProgress && data.assignedTeamsProgress.length > 0 && (
        <Card className="reveal-section space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2.5 text-base font-semibold text-[var(--text-ink)]">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                <ChartNoAxesCombined className="h-4 w-4" aria-hidden />
              </span>
              Assigned Teams Progress
            </h2>
            <div className="flex flex-wrap gap-3 text-xs font-medium">
              <Link to="/mentor/teams" className="text-[var(--accent-text)] hover:underline">
                View Teams &amp; Reports
              </Link>
              <Link to="/mentor/progress" className="text-[var(--accent-text)] hover:underline">
                Open Progress Workspace
              </Link>
            </div>
          </div>
          <div className="stagger-grid grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.assignedTeamsProgress.map((t) => {
              const isComplete = t.calculationState === 'complete' && t.overallPercent !== null;
              const ringVal = isComplete ? t.overallPercent : null;
              const badgeText = isComplete
                ? `${t.overallPercent}%`
                : t.calculationState === 'provisional'
                  ? `${t.partialEarned ?? 0}/${t.assessableWeight}`
                  : 'N/A';
              const barVal =
                isComplete && t.overallPercent !== null
                  ? t.overallPercent
                  : t.calculationState === 'provisional' && t.partialEarned !== null
                    ? t.partialEarned
                    : null;

              return (
                <div
                  key={t.teamId}
                  className="card-interactive rounded-2xl border border-[var(--border-warm)] bg-[var(--bg-canvas)]/75 p-4 text-sm"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <ProgressRing
                        value={ringVal}
                        label={`${t.teamName}: ${badgeText}`}
                        displayText={isComplete ? undefined : 'N/A'}
                        size={56}
                        strokeWidth={18}
                        onClick={() => openAssignedTeamModal(t)}
                      />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[var(--text-ink)]">{t.teamName}</p>
                        <p className="truncate text-xs text-[var(--text-muted)]">{t.projectTitle ?? 'Project pending'}</p>
                      </div>
                    </div>
                    <Badge tone={t.calculationState === 'complete' ? 'success' : 'accent'}>
                      {badgeText}
                    </Badge>
                  </div>
                  <ProgressBar
                    value={barVal}
                    label={`${t.teamName} progress`}
                    className="mt-3"
                    onClick={() => openAssignedTeamModal(t)}
                  />
                  <p className="mt-2 text-xs text-[var(--text-muted)] tabular-nums">
                    T: {t.taskPercent != null ? `${t.taskPercent}%` : 'N/A'} · E:{' '}
                    {t.evidencePercent != null ? `${t.evidencePercent}%` : 'N/A'} · A:{' '}
                    {t.attendancePercent != null ? `${t.attendancePercent}%` : 'N/A'}
                    {t.attentionCount > 0 ? ` · ${t.attentionCount} attention` : ''}
                  </p>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {data.otherTeamsProgress && (
        <OtherTeamsProgressSection
          items={data.otherTeamsProgress}
          progressPageHref="/mentor/progress"
        />
      )}

      <ProgressBreakdownModal
        open={Boolean(breakdownSpec)}
        onClose={() => setBreakdownSpec(null)}
        spec={breakdownSpec}
      />
    </div>
  );
}
