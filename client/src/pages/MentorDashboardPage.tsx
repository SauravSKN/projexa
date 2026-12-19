import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarDays, ChartNoAxesCombined, CheckCircle2, ClipboardCheck, ClipboardList, Clock, FolderOpen, UsersRound } from 'lucide-react';
import type { MentorDashboardResponse } from '../../../packages/contracts';
import { Badge, Card, ErrorState, LoadingState } from '../components/ui';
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

  if (loading) return <LoadingState label="Loading mentor overview..." />;
  if (error) return <ErrorState message={error} onRetry={() => load()} />;
  if (!data) return null;

  const metrics = [
    {
      label: 'Pending Task Proposal Reviews',
      value: data.pendingProposalReviews,
      to: '/mentor/tasks',
      icon: ClipboardList,
    },
    {
      label: 'Pending Task Completion Reviews',
      value: data.pendingCompletionReviews,
      to: '/mentor/tasks',
      icon: ClipboardCheck,
    },
    {
      label: 'Approved Active Tasks',
      value: data.approvedActiveTasks,
      to: '/mentor/tasks',
      icon: CheckCircle2,
    },
    {
      label: 'Overdue Tasks',
      value: data.overdueTasks,
      to: '/mentor/tasks',
      icon: Clock,
    },
    {
      label: 'Tasks Requiring Reassignment',
      value: data.tasksRequiringReassignment,
      to: '/mentor/tasks',
      icon: AlertTriangle,
    },
    {
      label: 'Pending Evidence Reviews',
      value: data.pendingEvidenceReviews ?? 0,
      to: '/mentor/tasks',
      icon: ClipboardCheck,
    },
    {
      label: 'Evidence Needs Reverification',
      value: data.evidenceRequiringReverification ?? 0,
      to: '/mentor/tasks',
      icon: AlertTriangle,
    },
    {
      label: 'Recently Verified Evidence',
      value: data.recentlyVerifiedEvidence ?? 0,
      to: '/mentor/tasks',
      icon: CheckCircle2,
    },
    {
      label: 'Evidence Corrections Pending',
      value: data.evidenceCorrectionsAwaitingResubmission ?? 0,
      to: '/mentor/tasks',
      icon: Clock,
    },
    {
      label: 'Pending Milestone Proposals',
      value: (data.pendingMilestoneProposals ?? 0) + (data.pendingMilestoneModifications ?? 0),
      to: '/mentor/milestones',
      icon: ClipboardList,
    },
    {
      label: 'Pending Milestone Completions',
      value: data.pendingMilestoneCompletions ?? 0,
      to: '/mentor/milestones',
      icon: ClipboardCheck,
    },
    {
      label: 'Pending Deadline Extensions',
      value: data.pendingMilestoneExtensions ?? 0,
      to: '/mentor/milestones',
      icon: Clock,
    },
    {
      label: 'Active / Overdue Milestones',
      value: `${data.activeMilestones ?? 0} / ${data.overdueMilestones ?? 0}`,
      to: '/mentor/milestones',
      icon: AlertTriangle,
    },
    {
      label: 'Pending Project Reviews',
      value: data.pendingProjectReviews,
      to: '/mentor/reviews',
      icon: FolderOpen,
    },
    {
      label: 'Supervised Teams',
      value: data.totalTeams,
      to: '/mentor/teams',
      icon: UsersRound,
    },
    {
      label: 'Upcoming Meetings',
      value: data.upcomingMeetings ?? 0,
      to: '/mentor/meetings',
      icon: CalendarDays,
    },
    {
      label: 'Pending Meeting Requests',
      value: data.pendingMeetingRequests ?? 0,
      to: '/mentor/meetings',
      icon: Clock,
    },
    {
      label: 'Meetings Awaiting Attendance',
      value: data.meetingsAwaitingAttendance ?? 0,
      to: '/mentor/meetings',
      icon: ClipboardCheck,
    },
    {
      label: 'Attendance Corrections',
      value: data.pendingAttendanceCorrections ?? 0,
      to: '/mentor/meetings',
      icon: AlertTriangle,
    },
    {
      label: 'Team Attendance',
      value: data.teamAttendancePercent != null ? `${data.teamAttendancePercent}%` : 'N/A',
      to: '/mentor/meetings',
      icon: CheckCircle2,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Mentor Supervision Overview</h1>
        <p className="text-sm text-[var(--muted)]">
          Track task proposal reviews, completion certifications, team progress, and reassignment alerts.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {metrics.map((m) => {
          const Icon = m.icon;
          return (
            <Link key={m.label} to={m.to} className="block">
              <Card className="flex items-center justify-between p-4 transition hover:border-[var(--accent)]">
                <div>
                  <p className="text-xs text-[var(--muted)]">{m.label}</p>
                  <p className="mt-1 font-display text-2xl font-bold tabular-nums text-[var(--ink)]">{m.value}</p>
                </div>
                <div className="rounded-xl bg-[var(--surface-muted)] p-2.5 text-[var(--accent)]">
                  <Icon className="h-5 w-5" aria-hidden />
                </div>
              </Card>
            </Link>
          );
        })}
      </div>

      {data.assignedTeamsProgress && data.assignedTeamsProgress.length > 0 && (
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--ink)]">
              <ChartNoAxesCombined className="h-4 w-4 text-[var(--accent)]" /> Assigned Teams Progress
            </h2>
            <Link to="/mentor/progress" className="text-xs font-medium text-[var(--accent)] hover:underline">
              Open Progress Workspace
            </Link>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.assignedTeamsProgress.map((t) => (
              <div key={t.teamId} className="rounded-xl border border-[#E5DDD5] bg-[#FFFEFA] p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[var(--ink)]">{t.teamName}</p>
                    <p className="text-xs text-[var(--muted)]">{t.projectTitle ?? 'Project pending'}</p>
                  </div>
                  <Badge tone={t.calculationState === 'complete' ? 'success' : 'accent'}>
                    {t.overallPercent != null
                      ? `${t.overallPercent}%`
                      : t.calculationState === 'provisional'
                        ? `${t.partialEarned ?? 0}/${t.assessableWeight}`
                        : 'N/A'}
                  </Badge>
                </div>
                <p className="mt-2 text-xs text-[var(--muted)] tabular-nums">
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
