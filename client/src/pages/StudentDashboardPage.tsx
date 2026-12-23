import { useEffect, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Bell,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  FolderOpen,
  UsersRound,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ProgressScore, StudentDashboardResponse, StudentStage } from '../../../packages/contracts';
import { OtherTeamsProgressSection } from './ProgressWorkspacePage';
import {
  Badge,
  Button,
  Card,
  CircularProgress,
  ErrorState,
  LoadingState,
  Notice,
  VerticalTickMeter,
  WeightedCompositionBar,
} from '../components/ui';
import { api, messageFor } from '../services/api';

const STAGE_COPY: Record<
  StudentStage,
  { kicker: string; title: string; subtitle: string; actionLabel: string; actionTo: string }
> = {
  no_team: {
    kicker: 'Stage 1 · Team Setup',
    title: 'Awaiting team formation',
    subtitle: 'Mentors invite eligible students to project teams. Your team and proposal overview will appear once formed.',
    actionLabel: 'View Team & Project',
    actionTo: '/student/project',
  },
  team_pending: {
    kicker: 'Stage 1 · Team Approval',
    title: 'Team formation in progress',
    subtitle: 'Your team roster is awaiting mentor finalization before project registration opens.',
    actionLabel: 'View Team & Project',
    actionTo: '/student/project',
  },
  needs_project: {
    kicker: 'Stage 2 · Project Proposal',
    title: 'Ready to register project proposal',
    subtitle: 'Your team is approved. Any eligible team member can draft and submit the shared project proposal.',
    actionLabel: 'Open Team & Project',
    actionTo: '/student/project',
  },
  proposal_pending: {
    kicker: 'Stage 2 · Proposal Review',
    title: 'Project proposal under review',
    subtitle: 'Your proposal has been submitted to your mentor. Watch pending approvals for feedback.',
    actionLabel: 'Open Team & Project',
    actionTo: '/student/project',
  },
  active: {
    kicker: 'Stage 3 · Active Project',
    title: 'Project execution in progress',
    subtitle: 'Track your approved tasks, evidence deliverables, and scheduled meetings.',
    actionLabel: 'Open Tasks & Evidence',
    actionTo: '/student/work',
  },
  final_pending: {
    kicker: 'Stage 4 · Final Review',
    title: 'Final submission in review',
    subtitle: 'Your final package is undergoing mentor sign-off, viva review, and administrative closure.',
    actionLabel: 'View Progress & Reports',
    actionTo: '/student/progress',
  },
  archived: {
    kicker: 'Completed · Archived',
    title: 'Project completed and archived',
    subtitle: 'This academic project record is closed and preserved in read-only archival.',
    actionLabel: 'View Progress & Reports',
    actionTo: '/student/progress',
  },
};

function ProgressCard({
  title,
  score,
  available,
}: {
  title: string;
  score: ProgressScore | null;
  available: boolean;
}) {
  if (!available || !score) {
    return (
      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[var(--text-ink)]">{title}</h2>
          <Badge tone="neutral">Unavailable</Badge>
        </div>
        <p className="text-sm text-[var(--text-muted)]">
          Provisional 40/40/20 metrics will calculate automatically once certified tasks and attendance records are active.
        </p>
        <div className="rounded-lg bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--text-muted)]">
          Model: 40% certified tasks · 40% verified evidence · 20% eligible attendance (N/A never redistributed).
        </div>
      </Card>
    );
  }

  const displayValue = score.overall ?? score.partial;

  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          <CircularProgress
            value={displayValue}
            label={`${title}: ${score.overall === null ? 'N/A (partial)' : `${score.overall}%`}`}
            displayText={score.overall === null ? 'N/A' : `${Math.round(score.overall)}%`}
            size={64}
            strokeWidth={6}
            color={score.status === 'complete' ? 'var(--color-success-solid)' : 'var(--accent-primary)'}
          />
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[var(--text-ink)]">{title}</h2>
            <p className="text-xs text-[var(--text-muted)]">Provisional model — not an official grade</p>
          </div>
        </div>
        <Badge tone={score.status === 'complete' ? 'success' : 'accent'}>
          {score.overall === null ? 'N/A (Partial)' : `${score.overall}%`}
        </Badge>
      </div>

      <VerticalTickMeter label={score.overall === null ? 'Partial coverage' : 'Overall provisional'} value={displayValue} />

      <WeightedCompositionBar
        segments={[
          { key: 'task', label: 'Tasks', weight: score.components.task.weight, percent: score.components.task.percent },
          {
            key: 'evidence',
            label: 'Evidence',
            weight: score.components.evidence.weight,
            percent: score.components.evidence.percent,
          },
          {
            key: 'attendance',
            label: 'Attendance',
            weight: score.components.attendance.weight,
            percent: score.components.attendance.percent,
          },
        ]}
      />
    </Card>
  );
}

export function StudentDashboardPage() {
  const [data, setData] = useState<StudentDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api
      .studentDashboard(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setData(res);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(messageFor(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [revision]);

  if (loading) return <LoadingState label="Loading Student Dashboard..." />;
  if (error || !data) {
    return <ErrorState message={error || 'Dashboard could not be loaded.'} onRetry={() => setRevision((r) => r + 1)} />;
  }

  const stageMeta = STAGE_COPY[data.stage];
  const { student, team, project, progress, tasks, approvals, meetings, activity } = data;

  return (
    <div className="space-y-6">
      {/* Welcome Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--accent-text)]">
            Student Workspace
          </p>
          <h1 className="mt-0.5 text-2xl font-bold text-[var(--text-ink)]">
            Welcome back, {student.fullName}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            {[
              student.enrollment,
              student.rollNumber,
              student.department,
              student.academicSession,
              student.batch ? `Batch ${student.batch}` : null,
            ]
              .filter(Boolean)
              .join(' · ') || 'Academic identity details pending'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="accent">{stageMeta.kicker}</Badge>
          <span className="text-xs text-[var(--text-muted)] tabular-nums">Date: {data.institutionDate}</span>
        </div>
      </div>

      {/* Stage-Dependent Hero */}
      <Card className="border-[color:color-mix(in_srgb,var(--accent-border)_55%,transparent)] bg-[var(--accent-soft)]/70">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-2xl space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-[var(--accent-text)]">
              {stageMeta.kicker}
            </p>
            <h2 className="text-lg font-bold text-[var(--text-ink)]">
              {project.data?.title ?? team.data?.name ?? stageMeta.title}
            </h2>
            <p className="text-sm text-[var(--text-muted)]">{stageMeta.subtitle}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to={stageMeta.actionTo}>
              <Button size="sm">
                <span>{stageMeta.actionLabel}</span>
                <ArrowRight size={15} className="arrow-slide-right shrink-0" aria-hidden />
              </Button>
            </Link>
            <Link to="/student/schedule">
              <Button variant="secondary" size="sm">
                Schedule
              </Button>
            </Link>
            <Link to="/student/profile">
              <Button variant="secondary" size="sm">
                My Profile
              </Button>
            </Link>
          </div>
        </div>
      </Card>

      {/* Project & Team Overview */}
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text-ink)]">
              <UsersRound size={17} aria-hidden className="text-[var(--accent-primary)]" />
              Team Overview
            </h2>
            <Badge tone={!team.available ? 'neutral' : team.data?.isIncomplete ? 'danger' : team.data ? 'success' : 'neutral'}>
              {!team.available
                ? 'Module pending'
                : team.data?.isIncomplete
                  ? 'Incomplete (< 2)'
                  : team.data
                    ? team.data.state
                    : 'No team'}
            </Badge>
          </div>

          {!team.available ? (
            <p className="text-sm text-[var(--text-muted)]">
              Team formation module is scheduled for an upcoming phase. Your team roster and mentor assignment will appear here.
            </p>
          ) : !team.data ? (
            <p className="text-sm text-[var(--text-muted)]">
              You have not joined a team in this academic session yet.
            </p>
          ) : (
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs text-[var(--text-muted)]">Team</dt>
                <dd className="font-medium text-[var(--text-ink)]">{team.data.name}</dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">Group ID</dt>
                <dd className="font-medium text-[var(--text-ink)]">{team.data.groupNumber ?? 'Unassigned'}</dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">Assigned Mentor</dt>
                <dd className="font-medium text-[var(--text-ink)]">{team.data.mentorName ?? 'Not assigned'}</dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">Team Leader</dt>
                <dd className="font-medium text-[var(--text-ink)]">{team.data.leaderName ?? 'Pending'}</dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">Members</dt>
                <dd className="tabular-nums font-medium text-[var(--text-ink)]">{team.data.memberCount}</dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">My Responsibilities</dt>
                <dd className="font-medium text-[var(--text-ink)]">
                  {team.data.myResponsibilities.length > 0 ? team.data.myResponsibilities.join(', ') : 'None assigned'}
                </dd>
              </div>
            </dl>
          )}
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text-ink)]">
              <FolderOpen size={17} aria-hidden className="text-[var(--accent-primary)]" />
              Project Overview
            </h2>
            <Badge tone={project.data?.state === 'approved' ? 'success' : 'neutral'}>
              {!project.available ? 'Module pending' : project.data ? project.data.state : 'Not started'}
            </Badge>
          </div>

          {!project.available ? (
            <p className="text-sm text-[var(--text-muted)]">
              Project proposal workflow is scheduled for an upcoming phase. Approved project details will appear here.
            </p>
          ) : !project.data ? (
            <p className="text-sm text-[var(--text-muted)]">
              No project proposal has been registered for your team yet.
            </p>
          ) : (
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div className="col-span-2">
                <dt className="text-xs text-[var(--text-muted)]">Project Title</dt>
                <dd className="font-medium text-[var(--text-ink)]">
                  {project.data.projectCode ? `${project.data.projectCode} · ` : ''}
                  {project.data.title}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">Proposal Status</dt>
                <dd className="font-medium text-[var(--text-ink)]">
                  {project.data.state}
                  {project.data.currentVersionNumber ? ` (v${project.data.currentVersionNumber})` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">Stage</dt>
                <dd className="font-medium text-[var(--text-ink)]">{stageMeta.kicker}</dd>
              </div>
              {project.data.openModificationState && (
                <div className="col-span-2">
                  <dt className="text-xs text-[var(--text-muted)]">Modification Request</dt>
                  <dd className="font-medium text-[var(--text-ink)]">{project.data.openModificationState}</dd>
                </div>
              )}
              {project.data.latestFeedback && (
                <div className="col-span-2">
                  <dt className="text-xs text-[var(--text-muted)]">Latest Mentor Feedback</dt>
                  <dd className="text-xs text-[var(--text-muted)]">{project.data.latestFeedback}</dd>
                </div>
              )}
            </dl>
          )}
        </Card>
      </div>

      {/* Team & Individual Provisional Progress */}
      <div className="grid gap-4 md:grid-cols-2">
        <ProgressCard title="Team Progress" score={progress.team} available={progress.available} />
        <ProgressCard title="Individual Progress" score={progress.individual} available={progress.available} />
      </div>

      {/* Tasks, Deadlines & Pending Approvals */}
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text-ink)]">
              <Clock size={17} aria-hidden className="text-[var(--accent-primary)]" />
              My To-Do Tasks
            </h2>
            {tasks.available ? (
              <Badge tone="success">{tasks.total} assigned</Badge>
            ) : (
              <Badge tone="neutral">Unavailable</Badge>
            )}
          </div>

          {!tasks.available ? (
            <p className="text-sm text-[var(--text-muted)]">
              Approved tasks will populate once your project is approved.
            </p>
          ) : tasks.upcoming.length === 0 ? (
            <Notice tone="success">No open tasks remaining.</Notice>
          ) : (
            <ul className="divide-y divide-[var(--border-warm)] text-sm">
              {tasks.upcoming.map((task) => (
                <li key={task.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[var(--text-ink)]">{task.title}</p>
                    <p className="text-xs text-[var(--text-muted)]">{task.points} pts</p>
                  </div>
                  <Badge tone="neutral">{task.state.replace('_', ' ')}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text-ink)]">
              <ClipboardCheck size={17} aria-hidden className="text-[var(--accent-primary)]" />
              Pending Approvals & Corrections
            </h2>
            <Badge tone={approvals.pendingCount > 0 ? 'accent' : 'neutral'}>
              {approvals.available ? `${approvals.pendingCount} pending` : 'Unavailable'}
            </Badge>
          </div>

          {!approvals.available ? (
            <p className="text-sm text-[var(--text-muted)]">
              Pending invitations, proposal reviews, and correction requests will appear here once workflow modules are active.
            </p>
          ) : approvals.items.length === 0 ? (
            <div className="flex items-center gap-2 text-sm text-[var(--text-muted)]">
              <CheckCircle2 size={16} className="text-[var(--color-success)]" aria-hidden />
              No pending approvals or correction requests.
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border-warm)] text-sm">
              {approvals.items.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-2 py-2">
                  <Link to="/student/project" className="truncate font-medium text-[var(--accent-text)] hover:underline">
                    {item.title}
                  </Link>
                  <Badge tone="accent">{item.status.replace('_', ' ')}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* Meetings & Attendance, Recent Activity */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text-ink)]">
              <CalendarDays size={17} aria-hidden className="text-[var(--accent-primary)]" />
              Meetings & Attendance
            </h2>
            <Badge tone="neutral">
              {meetings.attendanceSummary?.percent != null ? `${meetings.attendanceSummary.percent}%` : 'N/A'}
            </Badge>
          </div>
          {!meetings.available ? (
            <p className="text-sm text-[var(--text-muted)]">
              Scheduled meetings and eligible attendance records await the Meetings module.
            </p>
          ) : (
            <div className="space-y-2 text-sm">
              {meetings.nextMeeting ? (
                <div className="rounded-lg bg-[var(--bg-canvas)] p-2.5">
                  <p className="font-medium text-[var(--text-ink)]">{meetings.nextMeeting.title}</p>
                  <p className="text-xs text-[var(--text-muted)]">
                    {new Date(meetings.nextMeeting.startsAt).toLocaleString()}
                    {meetings.nextMeeting.location ? ` · ${meetings.nextMeeting.location}` : ''}
                  </p>
                </div>
              ) : (
                <p className="text-sm text-[var(--text-muted)]">No upcoming meetings scheduled.</p>
              )}
              {meetings.attendanceSummary && (
                <p className="tabular-nums text-xs text-[var(--text-muted)]">
                  Present {meetings.attendanceSummary.present} · Absent {meetings.attendanceSummary.absent} · Excused{' '}
                  {meetings.attendanceSummary.excused}
                </p>
              )}
            </div>
          )}
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text-ink)]">
              <Bell size={17} aria-hidden className="text-[var(--accent-primary)]" />
              Recent Activity
            </h2>
            <Badge tone="neutral">{activity.available ? `${activity.items.length}` : 'Unavailable'}</Badge>
          </div>
          {!activity.available ? (
            <p className="text-sm text-[var(--text-muted)]">
              Chronological academic activity and notifications will appear here once workflow events are active.
            </p>
          ) : activity.items.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">No recent activity recorded for your team.</p>
          ) : (
            <ul className="divide-y divide-[var(--border-warm)] text-xs">
              {activity.items.map((item) => (
                <li key={item.id} className="py-2">
                  <p className="font-medium text-[var(--text-ink)]">{item.summary}</p>
                  <p className="text-[var(--text-muted)]">{new Date(item.createdAt).toLocaleString()}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {data.finalSubmission?.available && (
        <Card className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <FileCheck2 size={17} aria-hidden className="text-[var(--accent-primary)]" />
              <h2 className="text-base font-semibold text-[var(--text-ink)]">Final Submission</h2>
              <Badge
                tone={
                  data.finalSubmission.state === 'approved'
                    ? 'success'
                    : data.finalSubmission.state === 'corrections'
                      ? 'danger'
                      : data.finalSubmission.state === 'submitted'
                        ? 'accent'
                        : 'neutral'
                }
              >
                {data.finalSubmission.state === 'not_started'
                  ? 'Not started'
                  : data.finalSubmission.state === 'corrections'
                    ? 'Corrections Required'
                    : data.finalSubmission.state === 'submitted'
                      ? 'Pending Review'
                      : data.finalSubmission.state === 'approved'
                        ? `Approved${data.finalSubmission.approvedVersionNumber ? ` v${data.finalSubmission.approvedVersionNumber}` : ''}`
                        : 'Draft'}
              </Badge>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              {data.finalSubmission.missingRequiredCount > 0
                ? `${data.finalSubmission.missingRequiredCount} mandatory item(s) missing in draft.`
                : 'All mandatory submission items attached.'}
            </p>
          </div>
          <Link
            to="/student/final-submission"
            className="arrow-cta inline-flex items-center gap-1 rounded-xl border border-[var(--border-warm)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:border-[var(--accent-border)] hover:bg-[var(--accent-soft)]"
          >
            Open Final Submission <ArrowUpRight size={14} aria-hidden />
          </Link>
        </Card>
      )}

      {data.otherTeamsProgress && <OtherTeamsProgressSection items={data.otherTeamsProgress} />}
    </div>
  );
}
