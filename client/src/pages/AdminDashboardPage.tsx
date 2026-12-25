import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  FileText,
  FolderOpen,
  History,
  Settings,
  ShieldCheck,
  UserPlus,
  UsersRound,
} from 'lucide-react';
import type {
  AcademicClassificationsResponse,
  AdminAcademicSessionItem,
  AdminDashboardResponse,
} from '../../../packages/contracts';
import { Badge, Button, Card, ErrorState, LoadingState, Select } from '../components/ui';
import {
  ProgressBreakdownModal,
  ProgressRing,
  type ProgressBreakdownSpec,
} from '../components/ProgressRing';
import { WelcomeBanner, formatTodayLabel } from '../components/WelcomeBanner';
import { useSession } from '../features/auth/session';
import { api, messageFor } from '../services/api';

export function AdminDashboardPage() {
  const { current } = useSession();
  const [data, setData] = useState<AdminDashboardResponse | null>(null);
  const [sessions, setSessions] = useState<AdminAcademicSessionItem[]>([]);
  const [classifications, setClassifications] = useState<AcademicClassificationsResponse | null>(null);
  const [sessionId, setSessionId] = useState('');
  const [department, setDepartment] = useState('');
  const [batch, setBatch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [breakdownSpec, setBreakdownSpec] = useState<ProgressBreakdownSpec | null>(null);

  const load = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      const params = new URLSearchParams();
      if (sessionId) params.set('sessionId', sessionId);
      if (department) params.set('department', department);
      if (batch) params.set('batch', batch);

      Promise.all([
        api.adminDashboard(params, signal),
        api.adminSessionsList(undefined, signal),
        api.getClassifications(signal),
      ])
        .then(([dash, sess, cls]) => {
          if (signal?.aborted) return;
          setData(dash);
          setSessions(sess);
          setClassifications(cls);
        })
        .catch((err) => {
          if (!signal?.aborted) setError(messageFor(err));
        })
        .finally(() => {
          if (!signal?.aborted) setLoading(false);
        });
    },
    [sessionId, department, batch],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  if (loading && !data) return <LoadingState label="Loading institutional dashboard..." />;
  if (error && !data) return <ErrorState message={error} onRetry={() => load()} />;
  if (!data) return null;

  const adminName = current.state === 'ready' ? current.user.fullName : 'Administrator';
  const hasFilter = Boolean(sessionId || department || batch);

  const openAttendanceModal = () => {
    const pct = data.academic.attendancePercent;
    setBreakdownSpec({
      title: 'Institutional Attendance',
      subtitle: sessionId ? 'Selected academic session scope' : 'All academic sessions scope',
      statusLabel: pct != null ? `${pct}%` : 'N/A',
      statusTone: pct != null ? 'accent' : 'neutral',
      overallValue: pct,
      disclaimer: 'Counts finalized eligible meeting attendance records within the current filter scope.',
      rows: [
        {
          label: 'Attendance Records',
          value: `${data.academic.attendancePresent} / ${data.academic.attendanceTotal}`,
          sublabel: 'Present out of total finalized records',
          percent: pct,
        },
        {
          label: 'Final Submissions Approved',
          value: String(data.academic.finalSubmissionsApproved),
          sublabel: 'Separate submission count (not weighted into attendance)',
        },
        {
          label: 'Final Submissions Pending',
          value: String(data.academic.finalSubmissionsPending),
          sublabel: 'Separate submission count (not weighted into attendance)',
        },
      ],
    });
  };

  return (
    <div className="space-y-6">
      <WelcomeBanner
        kicker="Institutional Administration"
        greeting={`Welcome back, ${adminName}`}
        subtitle="Monitor accounts, academic sessions, teams, projects, progress distribution, and governance actions."
        dateLabel={formatTodayLabel()}
        icon={ShieldCheck}
        actions={
          <>
            <Link to="/admin/accounts">
              <Button
                variant="secondary"
                size="sm"
                className="border-white bg-white text-[var(--accent-primary)] shadow-[0_6px_18px_rgba(0,0,0,0.16)] hover:border-white hover:bg-white/95 hover:text-[var(--accent-hover)] active:bg-white/90"
              >
                <UserPlus size={14} aria-hidden />
                Manage Accounts
              </Button>
            </Link>
            <Link to="/admin/sessions">
              <Button
                variant="outline"
                size="sm"
                className="border-white/35 bg-white/15 text-white backdrop-blur-sm hover:border-white/60 hover:bg-white/25 hover:text-white"
              >
                <CalendarDays size={14} aria-hidden />
                Sessions &amp; Config
              </Button>
            </Link>
            <Link to="/admin/reports">
              <Button
                variant="outline"
                size="sm"
                className="border-white/35 bg-white/15 text-white backdrop-blur-sm hover:border-white/60 hover:bg-white/25 hover:text-white"
              >
                <FileText size={14} aria-hidden />
                Reports
              </Button>
            </Link>
          </>
        }
      />

      {/* Scope Filters */}
      <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Select aria-label="Filter by academic session" value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
          <option value="">All Academic Sessions</option>
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label} ({s.statusLabel})
            </option>
          ))}
        </Select>
        <Select aria-label="Filter by department" value={department} onChange={(e) => setDepartment(e.target.value)}>
          <option value="">All Departments</option>
          {(classifications?.departments ?? []).map((d) => (
            <option key={d.id} value={d.name}>
              {d.name}
            </option>
          ))}
        </Select>
        <Select aria-label="Filter by batch" value={batch} onChange={(e) => setBatch(e.target.value)}>
          <option value="">All Batches</option>
          {(classifications?.batches ?? []).map((b) => (
            <option key={b.id} value={b.code}>
              {b.code}
            </option>
          ))}
        </Select>
        <div className="flex items-center justify-end">
          {hasFilter && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setSessionId('');
                setDepartment('');
                setBatch('');
              }}
            >
              Reset Filters
            </Button>
          )}
        </div>
      </Card>

      {/* Institution-Wide Account & Session Totals */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
            Institution-Wide Totals
          </h2>
          <Badge tone="neutral">All Sessions</Badge>
        </div>
        <div className="stagger-grid grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="p-4">
            <p className="text-xs font-medium text-[var(--text-muted)]">Active / Total Students</p>
            <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[var(--text-ink)]">
              {data.institution.activeStudents}{' '}
              <span className="text-sm font-normal text-[var(--text-muted)]">/ {data.institution.totalStudents}</span>
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs font-medium text-[var(--text-muted)]">Active / Total Mentors</p>
            <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[var(--text-ink)]">
              {data.institution.activeMentors}{' '}
              <span className="text-sm font-normal text-[var(--text-muted)]">/ {data.institution.totalMentors}</span>
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs font-medium text-[var(--text-muted)]">Active Academic Sessions</p>
            <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[var(--text-ink)]">
              {data.institution.activeSessions}
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              {data.institution.draftSessions} draft · {data.institution.archivedSessions} archived
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs font-medium text-[var(--text-muted)]">Unassigned Eligible Students</p>
            <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[var(--text-ink)]">
              {data.academic.unassignedEligibleStudents}
            </p>
          </Card>
        </div>
      </section>

      {/* Filtered Academic Monitoring */}
      <section className="reveal-section space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
            Academic Monitoring Summary
          </h2>
          <Badge tone="accent">{sessionId ? 'Selected Session' : 'All Sessions'}</Badge>
        </div>
        <div className="stagger-grid grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Link to="/admin/projects" className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]">
            <Card interactive className="h-full p-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-[var(--text-muted)]">Active Teams</p>
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)]">
                  <UsersRound size={16} aria-hidden />
                </span>
              </div>
              <p className="mt-2 font-display text-2xl font-bold tabular-nums text-[var(--text-ink)]">
                {data.academic.activeTeams}
              </p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                {data.academic.incompleteTeams} incomplete (&lt; 2 members)
              </p>
            </Card>
          </Link>

          <Link to="/admin/projects" className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]">
            <Card interactive className="h-full p-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-[var(--text-muted)]">Approved Projects</p>
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)]">
                  <FolderOpen size={16} aria-hidden />
                </span>
              </div>
              <p className="mt-2 font-display text-2xl font-bold tabular-nums text-[var(--text-ink)]">
                {data.academic.approvedProjects}
              </p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                {data.academic.pendingProjectReviews} pending proposal review
              </p>
            </Card>
          </Link>

          <Card className="p-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[var(--text-muted)]">Certified Tasks &amp; Evidence</p>
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                <ClipboardList size={16} aria-hidden />
              </span>
            </div>
            <p className="mt-2 font-display text-2xl font-bold tabular-nums text-[var(--text-ink)]">
              {data.academic.officialTasksCompleted} / {data.academic.officialTasksTotal}
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              {data.academic.verifiedEvidence} verified evidence items
            </p>
          </Card>

          <Card className="flex items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
                <FileCheck2 size={14} className="shrink-0 text-[var(--accent-primary)]" aria-hidden />
                <span className="truncate">Attendance</span>
              </p>
              <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[var(--text-ink)]">
                {data.academic.attendancePercent != null ? `${data.academic.attendancePercent}%` : 'N/A'}
              </p>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                Final: {data.academic.finalSubmissionsApproved} ok · {data.academic.finalSubmissionsPending} pending
              </p>
            </div>
            <ProgressRing
              value={data.academic.attendancePercent}
              label={`Attendance: ${data.academic.attendancePercent != null ? `${data.academic.attendancePercent}%` : 'N/A'}`}
              size={64}
              strokeWidth={18}
              onClick={openAttendanceModal}
            />
          </Card>
        </div>
      </section>

      {/* Progress Distribution (Non-averaged) & Quick Navigation */}
      <div className="reveal-section stagger-grid grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3">
          <h3 className="flex items-center gap-2.5 text-base font-semibold text-[var(--text-ink)]">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)]">
              <ShieldCheck size={16} aria-hidden />
            </span>
            Team Progress State Distribution (Provisional 40/40/20)
          </h3>
          <p className="text-xs text-[var(--text-muted)]">
            PROJEXA preserves individual and workload-based team N/A states without averaging team percentages.
          </p>
          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-2xl border border-[var(--color-success-border)] bg-[var(--color-success-bg)]/70 p-3.5">
              <p className="text-xs font-medium text-[var(--color-success)]">Complete</p>
              <p className="mt-1 font-display text-xl font-bold tabular-nums text-[var(--color-success)]">
                {data.academic.progressDistribution.complete}
              </p>
            </div>
            <div className="rounded-2xl border border-[var(--accent-border)] bg-[var(--accent-soft)]/70 p-3.5">
              <p className="text-xs font-medium text-[var(--accent-soft-text)]">Provisional</p>
              <p className="mt-1 font-display text-xl font-bold tabular-nums text-[var(--accent-text)]">
                {data.academic.progressDistribution.provisional}
              </p>
            </div>
            <div className="rounded-2xl border border-[var(--border-warm)] bg-[var(--bg-canvas)]/90 p-3.5">
              <p className="text-xs font-medium text-[var(--text-muted)]">Unavailable (N/A)</p>
              <p className="mt-1 font-display text-xl font-bold tabular-nums text-[var(--text-muted)]">
                {data.academic.progressDistribution.unavailable}
              </p>
            </div>
          </div>
        </Card>

        <Card className="space-y-3">
          <h3 className="text-base font-semibold text-[var(--text-ink)]">Quick Administrative Actions</h3>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <Link to="/admin/accounts">
              <Button variant="secondary" className="w-full justify-start">
                <UserPlus size={15} aria-hidden /> Add Student or Mentor
              </Button>
            </Link>
            <Link to="/admin/sessions">
              <Button variant="secondary" className="w-full justify-start">
                <Settings size={15} aria-hidden /> Configure Classifications
              </Button>
            </Link>
            <Link to="/admin/projects">
              <Button variant="secondary" className="w-full justify-start">
                <CheckCircle2 size={15} aria-hidden /> Teams, Mentors &amp; Workload
              </Button>
            </Link>
            <Link to="/admin/settings">
              <Button variant="secondary" className="w-full justify-start">
                <History size={15} aria-hidden /> View &amp; Export Audit Logs
              </Button>
            </Link>
          </div>
          {data.academic.incompleteTeams > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] px-3.5 py-2.5 text-xs font-medium text-[var(--color-danger-text)]">
              <AlertTriangle size={14} aria-hidden />
              {data.academic.incompleteTeams} team(s) have fewer than 2 active members.
            </div>
          )}
        </Card>
      </div>

      <ProgressBreakdownModal
        open={Boolean(breakdownSpec)}
        onClose={() => setBreakdownSpec(null)}
        spec={breakdownSpec}
      />
    </div>
  );
}
