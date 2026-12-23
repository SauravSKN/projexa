import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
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
import { Badge, Button, Card, ErrorState, LoadingState, Notice } from '../components/ui';
import { OtherTeamsProgressSection } from './ProgressWorkspacePage';
import { api, messageFor } from '../services/api';

export function MentorDashboardPage() {
  const [data, setData] = useState<MentorDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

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
    {
      label: 'Team Attendance',
      value: data.teamAttendancePercent != null ? `${data.teamAttendancePercent}%` : 'N/A',
      to: '/mentor/meetings?tab=attendance',
      icon: ClipboardCheck,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--text-ink)]">Mentor Supervision Overview</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Track pending academic reviews, assigned team progress, and upcoming meetings.
          </p>
        </div>
        <Button variant="secondary" size="sm" loading={loading} onClick={() => load()}>
          {!loading && <RefreshCw size={14} aria-hidden />}
          Refresh
        </Button>
      </div>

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
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {pendingReviews.map((item) => {
              const Icon = item.icon;
              return (
                <Link key={item.label} to={item.to} className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]">
                  <div
                    className={`card-interactive flex items-center justify-between rounded-xl border p-3 ${
                      item.count > 0
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border-warm)] bg-[var(--bg-canvas)] opacity-80'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-[var(--text-muted)]">{item.label}</p>
                      <p className="mt-1 font-display text-xl font-bold tabular-nums text-[var(--text-ink)]">
                        {item.count}
                      </p>
                    </div>
                    <Icon
                      size={18}
                      aria-hidden
                      className={item.count > 0 ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'}
                    />
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </Card>

      {/* Compact Overview Metrics */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {overviewStats.map((m) => {
          const Icon = m.icon;
          return (
            <Link key={m.label} to={m.to} className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]">
              <Card interactive className="flex items-center justify-between p-4">
                <div>
                  <p className="text-xs text-[var(--text-muted)]">{m.label}</p>
                  <p className="mt-1 font-display text-2xl font-bold tabular-nums text-[var(--text-ink)]">{m.value}</p>
                </div>
                <div className="rounded-xl bg-[var(--accent-soft)] p-2.5 text-[var(--accent-text)]">
                  <Icon className="h-5 w-5" aria-hidden />
                </div>
              </Card>
            </Link>
          );
        })}
      </div>

      {/* Assigned Teams Progress */}
      {data.assignedTeamsProgress && data.assignedTeamsProgress.length > 0 && (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text-ink)]">
              <ChartNoAxesCombined className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden /> Assigned Teams Progress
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
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.assignedTeamsProgress.map((t) => (
              <div key={t.teamId} className="rounded-xl border border-[var(--border-warm)] bg-[var(--bg-canvas)] p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[var(--text-ink)]">{t.teamName}</p>
                    <p className="text-xs text-[var(--text-muted)]">{t.projectTitle ?? 'Project pending'}</p>
                  </div>
                  <Badge tone={t.calculationState === 'complete' ? 'success' : 'accent'}>
                    {t.overallPercent != null
                      ? `${t.overallPercent}%`
                      : t.calculationState === 'provisional'
                        ? `${t.partialEarned ?? 0}/${t.assessableWeight}`
                        : 'N/A'}
                  </Badge>
                </div>
                <p className="mt-2 text-xs text-[var(--text-muted)] tabular-nums">
                  T: {t.taskPercent != null ? `${t.taskPercent}%` : 'N/A'} · E:{' '}
                  {t.evidencePercent != null ? `${t.evidencePercent}%` : 'N/A'} · A:{' '}
                  {t.attendancePercent != null ? `${t.attendancePercent}%` : 'N/A'}
                  {t.attentionCount > 0 ? ` · ${t.attentionCount} attention` : ''}
                </p>
              </div>
            ))}
          </div>
        </Card>
      )}

      {data.otherTeamsProgress && <OtherTeamsProgressSection items={data.otherTeamsProgress} />}
    </div>
  );
}
