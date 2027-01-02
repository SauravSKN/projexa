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
  GraduationCap,
  UsersRound,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ProgressScore, StudentDashboardResponse, StudentStage } from '../../../packages/contracts';
import { OtherTeamsProgressSection } from './ProgressWorkspacePage';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  LoadingState,
  Notice,
  VerticalTickMeter,
  WeightedCompositionBar,
} from '../components/ui';
import {
  ProgressBreakdownModal,
  ProgressRing,
  type ProgressBreakdownSpec,
} from '../components/ProgressRing';
import { WelcomeBanner } from '../components/WelcomeBanner';
import { api, messageFor } from '../services/api';

function formatInstitutionDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return isoDate;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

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

function buildDashboardProgressBreakdown(title: string, score: ProgressScore): ProgressBreakdownSpec {
  const overallValue = score.overall;
  const statusLabel =
    score.status === 'complete'
      ? 'Complete'
      : score.status === 'partial'
        ? 'Partial (Provisional)'
        : score.status === 'incomplete'
          ? 'Incomplete'
          : 'Unavailable (N/A)';

  return {
    title,
    subtitle: `Covered weight: ${score.coveredWeight}% · Status: ${score.status}`,
    statusLabel,
    statusTone: score.status === 'complete' ? 'success' : score.status === 'partial' ? 'accent' : 'neutral',
    overallValue,
    overallLabel: overallValue === null ? (score.partial !== null ? `N/A (${score.partial} partial)` : 'N/A') : `${overallValue}%`,
    disclaimer: 'Provisional 40/40/20 model — not an official grade. N/A weights are never redistributed.',
    rows: [
      {
        label: `Tasks (${score.components.task.weight}%)`,
        value: score.components.task.percent != null ? `${score.components.task.percent}%` : 'N/A',
        sublabel: `${score.components.task.earned} / ${score.components.task.possible} pts · Eligible: ${score.components.task.eligible} · Missing: ${score.components.task.missing}${score.components.task.contribution != null ? ` · Contribution: ${score.components.task.contribution}` : ''}`,
        percent: score.components.task.percent,
      },
      {
        label: `Evidence (${score.components.evidence.weight}%)`,
        value: score.components.evidence.percent != null ? `${score.components.evidence.percent}%` : 'N/A',
        sublabel: `${score.components.evidence.earned} / ${score.components.evidence.possible} pts · Eligible: ${score.components.evidence.eligible} · Missing: ${score.components.evidence.missing}${score.components.evidence.contribution != null ? ` · Contribution: ${score.components.evidence.contribution}` : ''}`,
        percent: score.components.evidence.percent,
      },
      {
        label: `Attendance (${score.components.attendance.weight}%)`,
        value: score.components.attendance.percent != null ? `${score.components.attendance.percent}%` : 'N/A',
        sublabel: `${score.components.attendance.earned} / ${score.components.attendance.possible} · Eligible: ${score.components.attendance.eligible} · Missing: ${score.components.attendance.missing}${score.components.attendance.contribution != null ? ` · Contribution: ${score.components.attendance.contribution}` : ''}`,
        percent: score.components.attendance.percent,
      },
    ],
    note: `Outstanding items: ${score.outstanding} · Pending corrections: ${score.pendingCorrections} · Excused: ${score.excused}.`,
    progressPageHref: '/student/progress',
    progressPageLabel: 'Open Progress Workspace',
  };
}

function ProgressCard({
  title,
  score,
  available,
  onInspect,
}: {
  title: string;
  score: ProgressScore | null;
  available: boolean;
  onInspect: (spec: ProgressBreakdownSpec) => void;
}) {
  if (!available || !score) {
    return (
      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <ProgressRing value={null} label={`${title}: N/A`} size={68} strokeWidth={17} />
            <div>
              <h2 className="text-base font-semibold text-[var(--text-ink)]">{title}</h2>
              <p className="text-xs text-[var(--text-muted)]">Provisional model — not an official grade</p>
            </div>
          </div>
          <Badge tone="neutral">Unavailable</Badge>
        </div>
        <p className="text-sm text-[var(--text-muted)]">
          Calculates automatically once certified tasks, verified evidence, or attendance records are active.
        </p>
      </Card>
    );
  }

  const displayValue = score.overall ?? score.partial;
  const openBreakdown = () => onInspect(buildDashboardProgressBreakdown(title, score));

  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-4">
          <ProgressRing
            value={score.overall}
            label={`${title}: ${score.overall === null ? 'N/A (partial)' : `${score.overall}%`}`}
            displayText={score.overall === null ? 'N/A' : undefined}
            size={76}
            strokeWidth={17}
            onClick={openBreakdown}
          />
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[var(--text-ink)]">{title}</h2>
            <p className="text-xs text-[var(--text-muted)]">Provisional model — not an official grade</p>
            <p className="mt-1 text-[11px] font-medium text-[var(--accent-text)]">Click ring or bar for breakdown</p>
          </div>
        </div>
        <Badge tone={score.status === 'complete' ? 'success' : 'accent'}>
          {score.overall === null ? 'N/A (Partial)' : `${score.overall}%`}
        </Badge>
      </div>

      <VerticalTickMeter
        label={score.overall === null ? 'Partial coverage' : 'Overall provisional'}
        value={displayValue}
        onClick={openBreakdown}
      />

      <WeightedCompositionBar
        onClick={openBreakdown}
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
  const [breakdownSpec, setBreakdownSpec] = useState<ProgressBreakdownSpec | null>(null);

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

  const identityLine = [
    student.enrollment,
    student.rollNumber,
    student.department,
    student.academicSession,
    student.batch ? `Batch ${student.batch}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const openAttendanceBreakdown = () => {
    if (!meetings.attendanceSummary) return;
    const summary = meetings.attendanceSummary;
    setBreakdownSpec({
      title: 'Meetings & Attendance',
      subtitle: 'Eligible meeting attendance summary',
      statusLabel: summary.percent != null ? `${summary.percent}%` : 'N/A',
      statusTone: summary.percent != null ? 'accent' : 'neutral',
      overallValue: summary.percent,
      disclaimer: 'Counts finalized eligible meeting attendance records.',
      rows: [
        { label: 'Present', value: String(summary.present) },
        { label: 'Absent', value: String(summary.absent) },
        { label: 'Excused', value: String(summary.excused) },
        ...(meetings.nextMeeting
          ? [
              {
                label: 'Next Scheduled Meeting',
                value: new Date(meetings.nextMeeting.startsAt).toLocaleDateString(),
                sublabel: `${meetings.nextMeeting.title}${meetings.nextMeeting.location ? ` · ${meetings.nextMeeting.location}` : ''}`,
              },
            ]
          : []),
      ],
      progressPageHref: '/student/progress',
      progressPageLabel: 'Open Progress Workspace',
    });
  };

  return (
    <div className="space-y-6">
      {/* Welcome Banner */}
      <WelcomeBanner
        kicker="Student Workspace"
        greeting={`Welcome back, ${student.fullName}`}
        subtitle={identityLine || 'Academic identity details pending'}
        dateLabel={formatInstitutionDate(data.institutionDate)}
        badge={
          <span className="inline-flex items-center rounded-full border border-white/25 bg-white/15 px-2.5 py-0.5 text-xs font-medium text-white backdrop-blur-sm">
            {stageMeta.kicker}
          </span>
        }
        icon={GraduationCap}
        actions={
          <>
            <Link to={stageMeta.actionTo}>
              <Button
                variant="secondary"
                size="sm"
                className="border-white bg-white text-[var(--accent-primary)] shadow-[0_6px_18px_rgba(0,0,0,0.16)] hover:border-white hover:bg-white/95 hover:text-[var(--accent-hover)] active:bg-white/90"
              >
                <span>{stageMeta.actionLabel}</span>
                <ArrowRight size={15} className="arrow-slide-right shrink-0" aria-hidden />
              </Button>
            </Link>
            <Link to="/student/schedule">
              <Button
                size="sm"
                variant="outline"
                className="border-white/35 bg-white/15 text-white backdrop-blur-sm hover:border-white/60 hover:bg-white/25 hover:text-white"
              >
                Schedule
              </Button>
            </Link>
            <Link to="/student/profile">
              <Button
                size="sm"
                variant="outline"
                className="border-white/35 bg-white/15 text-white backdrop-blur-sm hover:border-white/60 hover:bg-white/25 hover:text-white"
              >
                My Profile
              </Button>
            </Link>
          </>
        }
      />

      {/* Stage-Dependent Hero */}
      <Card className="border-[var(--accent-border)]/70">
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
          <Badge tone="accent">{project.data ? project.data.state : team.data ? team.data.state : 'Setup'}</Badge>
        </div>
      </Card>

      {/* Project & Team Overview */}
      <div className="stagger-grid grid gap-4 md:grid-cols-2">
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2.5 text-base font-semibold text-[var(--text-ink)]">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                <UsersRound size={16} aria-hidden />
              </span>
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
                <dt className="text-xs text-[var(--text-muted)]">Team Code</dt>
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
            <h2 className="flex items-center gap-2.5 text-base font-semibold text-[var(--text-ink)]">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                <FolderOpen size={16} aria-hidden />
              </span>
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
      <div className="reveal-section stagger-grid grid gap-4 md:grid-cols-2">
        <ProgressCard title="Team Progress" score={progress.team} available={progress.available} onInspect={setBreakdownSpec} />
        <ProgressCard title="Individual Progress" score={progress.individual} available={progress.available} onInspect={setBreakdownSpec} />
      </div>

      {/* Tasks, Deadlines & Pending Approvals */}
      <div className="reveal-section stagger-grid grid gap-4 md:grid-cols-2">
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2.5 text-base font-semibold text-[var(--text-ink)]">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)]">
                <Clock size={16} aria-hidden />
              </span>
              My To-Do Tasks
            </h2>
            <div className="flex items-center gap-2">
              {project.data?.state === 'approved' && (
                <Link
                  to="/student/work?tab=proposals"
                  className="btn-sig inline-flex min-h-[1.875rem] items-center border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-ink)] transition-colors hover:border-[var(--accent-primary)] hover:bg-[var(--bg-subtle-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                >
                  Propose Task
                </Link>
              )}
              {tasks.available ? (
                <Badge tone="success">{tasks.total} assigned</Badge>
              ) : (
                <Badge tone="neutral">Unavailable</Badge>
              )}
            </div>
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
            <h2 className="flex items-center gap-2.5 text-base font-semibold text-[var(--text-ink)]">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                <ClipboardCheck size={16} aria-hidden />
              </span>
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
      <div className="reveal-section stagger-grid grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2.5 text-base font-semibold text-[var(--text-ink)]">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                <CalendarDays size={16} aria-hidden />
              </span>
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
            <div className="flex items-center gap-4">
              {meetings.attendanceSummary && (
                <ProgressRing
                  value={meetings.attendanceSummary.percent}
                  label={`Attendance: ${meetings.attendanceSummary.percent != null ? `${meetings.attendanceSummary.percent}%` : 'N/A'}`}
                  size={64}
                  strokeWidth={18}
                  onClick={openAttendanceBreakdown}
                />
              )}
              <div className="min-w-0 flex-1 space-y-2 text-sm">
                {meetings.nextMeeting ? (
                  <div className="rounded-xl bg-[var(--bg-canvas)]/90 p-2.5">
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
            </div>
          )}
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2.5 text-base font-semibold text-[var(--text-ink)]">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                <Bell size={16} aria-hidden />
              </span>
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
          <Link to="/student/final-submission">
            <Button variant="outline" size="sm">
              <span>Open Final Submission</span>
              <ArrowUpRight size={14} className="arrow-slide-up-right shrink-0" aria-hidden />
            </Button>
          </Link>
        </Card>
      )}

      {data.otherTeamsProgress && (
        <OtherTeamsProgressSection
          items={data.otherTeamsProgress}
          progressPageHref="/student/progress"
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
