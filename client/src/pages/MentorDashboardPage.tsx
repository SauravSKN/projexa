import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarDays, CheckCircle2, ClipboardCheck, ClipboardList, Clock, FolderOpen, UsersRound } from 'lucide-react';
import type { MentorDashboardResponse } from '../../../packages/contracts';
import { Card, ErrorState, LoadingState } from '../components/ui';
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
    </div>
  );
}
