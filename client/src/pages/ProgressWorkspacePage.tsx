import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ChartNoAxesCombined,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  History,
  Info,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type {
  AuthoritativeProgressResult,
  OtherTeamProgressItem,
  ProgressSnapshotItem,
  ProgressTaskDetailRow,
  ProgressWorkspace,
  ProgressWorkspaceTeamDetail,
} from '../../../packages/contracts';
import {
  Badge,
  Button,
  Card,
  CircularProgress,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  ProgressBar,
  Select,
  TabButton,
  VerticalTickMeter,
  WeightedCompositionBar,
} from '../components/ui';
import { api, messageFor } from '../services/api';

type ProgressTab = 'overview' | 'teammates' | 'history' | 'other_teams';

function formatProgressLabel(
  overallPercent: number | null,
  state: 'complete' | 'provisional' | 'unavailable',
  earnedAvailablePoints: number,
  assessableWeight: number,
) {
  if (state === 'complete' && overallPercent !== null) return `${overallPercent}%`;
  if (state === 'provisional') return `${earnedAvailablePoints} / ${assessableWeight} pts (Provisional)`;
  return 'N/A';
}

function ProgressSummaryCard({
  title,
  subtitle,
  result,
}: {
  title: string;
  subtitle: string;
  result: AuthoritativeProgressResult | null;
}) {
  if (!result || result.calculationState === 'unavailable') {
    return (
      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-ink)]">{title}</h2>
            <p className="text-xs text-[var(--text-muted)]">{subtitle}</p>
          </div>
          <Badge tone="neutral">N/A</Badge>
        </div>
        <p className="text-sm text-[var(--text-muted)]">
          No eligible tasks or attendance records yet. Unavailable components remain N/A without weight redistribution.
        </p>
      </Card>
    );
  }

  const displayVal = result.overallPercent ?? result.earnedAvailablePoints;

  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5">
          <CircularProgress
            value={displayVal}
            label={`${title}: ${result.calculationState === 'complete' && result.overallPercent !== null ? `${result.overallPercent}%` : `${result.earnedAvailablePoints} of ${result.assessableWeight} assessable points (provisional)`}`}
            displayText={
              result.calculationState === 'complete' && result.overallPercent !== null
                ? `${Math.round(result.overallPercent)}%`
                : 'N/A'
            }
            size={64}
            strokeWidth={6}
            color={result.calculationState === 'complete' ? 'var(--color-success-solid)' : 'var(--accent-primary)'}
          />
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[var(--text-ink)]">{title}</h2>
            <p className="text-xs text-[var(--text-muted)]">{subtitle}</p>
          </div>
        </div>
        <Badge tone={result.calculationState === 'complete' ? 'success' : 'accent'}>
          {formatProgressLabel(
            result.overallPercent,
            result.calculationState,
            result.earnedAvailablePoints,
            result.assessableWeight,
          )}
        </Badge>
      </div>

      <VerticalTickMeter
        label={
          result.calculationState === 'complete'
            ? 'Overall project progress'
            : `${result.earnedAvailablePoints} earned out of 100 (${result.assessableWeight} assessable)`
        }
        value={displayVal}
      />

      <WeightedCompositionBar
        segments={[
          { key: 'task', label: 'Tasks (40%)', weight: 40, percent: result.components.task.percent },
          { key: 'evidence', label: 'Evidence (40%)', weight: 40, percent: result.components.evidence.percent },
          { key: 'attendance', label: 'Attendance (20%)', weight: 20, percent: result.components.attendance.percent },
        ]}
      />

      {result.missingComponents.length > 0 && (
        <p className="text-xs text-[var(--text-muted)]">
          Missing component(s): {result.missingComponents.join(', ')} (N/A — weights never redistributed).
        </p>
      )}
    </Card>
  );
}

export function OtherTeamsProgressSection({ items }: { items: OtherTeamProgressItem[] }) {
  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-ink)]">Other Teams Progress</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Read-only overall team progress across the institution (no member or private breakdowns exposed).
          </p>
        </div>
        <Badge tone="neutral">{items.length} teams</Badge>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-[var(--text-muted)]">No other active teams to display.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((t) => {
            const barVal =
              t.calculationState === 'complete' && t.overallPercent !== null
                ? t.overallPercent
                : t.calculationState === 'provisional' && t.partialEarned !== null
                  ? t.partialEarned
                  : 0;
            return (
              <div key={t.teamId} className="rounded-xl border border-[var(--border-warm)] bg-[var(--bg-canvas)] p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[var(--text-ink)]">{t.teamName}</p>
                    <p className="truncate text-xs text-[var(--text-muted)]">
                      {t.projectTitle ?? 'Project not yet approved'}
                    </p>
                  </div>
                  <Badge
                    tone={
                      t.calculationState === 'complete'
                        ? 'success'
                        : t.calculationState === 'provisional'
                          ? 'accent'
                          : 'neutral'
                    }
                  >
                    {t.calculationState === 'complete' && t.overallPercent !== null
                      ? `${t.overallPercent}%`
                      : t.calculationState === 'provisional'
                        ? `${t.partialEarned ?? 0}/${t.assessableWeight}`
                        : 'N/A'}
                  </Badge>
                </div>
                <ProgressBar
                  value={t.calculationState === 'unavailable' ? null : barVal}
                  label={`${t.teamName} overall progress`}
                  className="mt-2"
                />
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

export function ProgressWorkspacePage({ role }: { role: 'student' | 'mentor' }) {
  const [ws, setWs] = useState<ProgressWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ProgressTab>('overview');
  const [selectedTeamId, setSelectedTeamId] = useState('');

  const [memberModal, setMemberModal] = useState<{
    studentId: string;
    name: string;
    progress: AuthoritativeProgressResult;
    tasks: ProgressTaskDetailRow[];
    history: ProgressSnapshotItem[];
  } | null>(null);
  const [memberLoading, setMemberLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (role === 'mentor' && selectedTeamId) params.set('teamId', selectedTeamId);
      const data = await api.progressWorkspace(params);
      setWs(data);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setLoading(false);
    }
  }, [role, selectedTeamId]);

  useEffect(() => {
    void load();
  }, [load]);

  const openMemberInspection = async (teamId: string, studentId: string) => {
    if (role !== 'mentor') return;
    setMemberLoading(true);
    try {
      const res = await api.progressMemberDetail(teamId, studentId);
      setMemberModal(res);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setMemberLoading(false);
    }
  };

  if (loading && !ws) return <LoadingState label="Calculating authoritative 40/40/20 progress..." />;
  if (error && !ws) return <ErrorState message={error} onRetry={load} />;
  if (!ws) return null;

  const activeTeam: ProgressWorkspaceTeamDetail | null =
    role === 'student' ? ws.teamDetail : ws.assignedTeams[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--accent)]">
            {role === 'mentor' ? 'Mentor Progress Supervision' : 'Academic Project Progress'}
          </p>
          <h1 className="font-display text-2xl font-bold text-[var(--ink)]">
            Individual &amp; Team Progress
          </h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Derived automatically from certified tasks (40%), verified eligible evidence (40%), and finalized attendance (20%).
          </p>
        </div>
        {role === 'mentor' && ws.assignedTeams.length > 0 && (
          <Select value={selectedTeamId} onChange={(e) => setSelectedTeamId(e.target.value)} className="w-56">
            <option value="">All Assigned Teams ({ws.assignedTeams.length})</option>
            {ws.assignedTeams.map((t) => (
              <option key={t.teamId} value={t.teamId}>
                {t.teamName}
              </option>
            ))}
          </Select>
        )}
      </div>

      {error && <ErrorState message={error} onRetry={load} />}

      {/* Calculation Transparency Banner */}
      <Card className="flex items-start gap-3 border-[var(--border-warm)] bg-[var(--accent-soft)]/50 p-4 text-xs text-[var(--text-muted)]">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
        <div className="space-y-1">
          <p className="font-semibold text-[var(--text-ink)]">
            Calculation Model ({ws.calculationVersion}) — Provisional Academic Progress (Not an Official Grade)
          </p>
          <p>
            Tasks (40%) count completion-pinned certified points divided by total eligible official task points. Evidence (40%)
            counts currently eligible mentor-verified evidence linked to certified tasks (capped at each student&apos;s task
            allocation; extra files do not multiply credit). Attendance (20%) counts finalized Present / (Present + Absent).
            Progress can decrease when tasks are reopened or new official tasks are approved.
          </p>
        </div>
      </Card>

      {/* Tabs */}
      <div role="tablist" aria-label="Progress sections" className="flex flex-wrap gap-2 border-b border-[var(--border-warm)] pb-3">
        {(
          [
            ['overview', 'Overview & Breakdown'],
            ['teammates', role === 'student' ? 'Internal Team & Teammates' : 'Team Comparison & Students'],
            ['history', 'Progress History'],
            ['other_teams', `Other Teams (${ws.otherTeamsProgress.length})`],
          ] as const
        ).map(([id, label]) => (
          <TabButton key={id} active={tab === id} onClick={() => setTab(id)}>
            {label}
          </TabButton>
        ))}
      </div>

      {/* TAB 1: OVERVIEW */}
      {tab === 'overview' && (
        <div className="space-y-6">
          {role === 'student' ? (
            !activeTeam ? (
              <EmptyState
                title="No active team assigned"
                description="Your individual and team progress will calculate automatically once you join a team."
              />
            ) : (
              <>
                <div className="grid gap-4 lg:grid-cols-2">
                  <ProgressSummaryCard
                    title="My Individual Progress"
                    subtitle={`${activeTeam.teamName} · Stage: ${activeTeam.stage.replace('_', ' ')}`}
                    result={ws.individual}
                  />
                  <ProgressSummaryCard
                    title="Overall Team Progress"
                    subtitle={activeTeam.projectTitle ?? 'Project proposal pending'}
                    result={activeTeam.teamProgress}
                  />
                </div>

                {/* Component Details + Remaining & Pending */}
                {ws.individual && (
                  <div className="grid gap-4 md:grid-cols-3">
                    <Card className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-ink)]">
                          <ClipboardCheck className="h-4 w-4 text-[var(--accent)]" /> Tasks (40%)
                        </h3>
                        <Link to="/student/work" className="text-xs font-medium text-[var(--accent)] hover:underline">
                          Open Tasks <ArrowUpRight className="inline h-3 w-3" />
                        </Link>
                      </div>
                      <p className="text-lg font-bold tabular-nums text-[var(--text-ink)]">
                        {ws.individual.components.task.percent != null ? `${ws.individual.components.task.percent}%` : 'N/A'}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {ws.individual.components.task.earned} / {ws.individual.components.task.possible} allocated pts ·{' '}
                        {ws.individual.counts.certifiedTasks}/{ws.individual.counts.assignedTasks} tasks certified
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        Pending proposals: {ws.individual.counts.unapprovedProposals} · Overdue: {ws.individual.counts.overdueTasks}
                      </p>
                    </Card>

                    <Card className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-ink)]">
                          <FileCheck2 className="h-4 w-4 text-[var(--accent)]" /> Evidence (40%)
                        </h3>
                        <Link to="/student/work" className="text-xs font-medium text-[var(--accent)] hover:underline">
                          Open Evidence <ArrowUpRight className="inline h-3 w-3" />
                        </Link>
                      </div>
                      <p className="text-lg font-bold tabular-nums text-[var(--text-ink)]">
                        {ws.individual.components.evidence.percent != null
                          ? `${ws.individual.components.evidence.percent}%`
                          : 'N/A'}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {ws.individual.components.evidence.earned} / {ws.individual.components.evidence.possible} eligible pts
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        Pending review: {ws.individual.counts.pendingEvidence} · Needs reverification:{' '}
                        {ws.individual.counts.reverificationEvidence}
                      </p>
                    </Card>

                    <Card className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-ink)]">
                          <CheckCircle2 className="h-4 w-4 text-[var(--accent)]" /> Attendance (20%)
                        </h3>
                        <Link to="/student/meetings" className="text-xs font-medium text-[var(--accent)] hover:underline">
                          Open Meetings <ArrowUpRight className="inline h-3 w-3" />
                        </Link>
                      </div>
                      <p className="text-lg font-bold tabular-nums text-[var(--text-ink)]">
                        {ws.individual.components.attendance.percent != null
                          ? `${ws.individual.components.attendance.percent}%`
                          : 'N/A'}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {ws.individual.counts.presentMeetings} Present · {ws.individual.counts.absentMeetings} Absent ·{' '}
                        {ws.individual.counts.unrecordedMeetings} Unrecorded
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        Pending corrections: {ws.individual.counts.pendingCorrections}
                      </p>
                    </Card>
                  </div>
                )}

                {/* Individual Task Contribution Breakdown */}
                <Card className="overflow-x-auto">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[var(--text-ink)]">
                      My Assigned Task &amp; Evidence Breakdown ({ws.individualTasks.length})
                    </h3>
                  </div>
                  {ws.individualTasks.length === 0 ? (
                    <p className="text-sm text-[var(--text-muted)]">No official tasks assigned yet.</p>
                  ) : (
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-[var(--border-warm)] text-xs uppercase text-[var(--text-muted)]">
                        <tr>
                          <th className="py-2 pr-3">Official Task</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2 pr-3">Share</th>
                          <th className="py-2 pr-3">Allocated Pts</th>
                          <th className="py-2 pr-3">Task Credit</th>
                          <th className="py-2">Evidence Credit</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-warm)]">
                        {ws.individualTasks.map((t) => (
                          <tr key={t.taskId}>
                            <td className="py-2 pr-3 font-medium text-[var(--text-ink)]">
                              {t.title}
                            </td>
                            <td className="py-2 pr-3 capitalize">{t.state.replace('_', ' ')}</td>
                            <td className="py-2 pr-3 tabular-nums">{t.contributionShare}%</td>
                            <td className="py-2 pr-3 tabular-nums">{t.allocatedPoints}</td>
                            <td className="py-2 pr-3 tabular-nums">{t.earnedTaskPoints}</td>
                            <td className="py-2 tabular-nums">{t.earnedEvidencePoints}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </Card>
              </>
            )
          ) : ws.assignedTeams.length === 0 ? (
            <EmptyState title="No assigned teams" description="Assigned teams and their progress will appear here." />
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {ws.assignedTeams.map((team) => (
                <ProgressSummaryCard
                  key={team.teamId}
                  title={team.teamName}
                  subtitle={team.projectTitle ?? 'No approved project'}
                  result={team.teamProgress}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: TEAMMATES / MENTOR TEAM COMPARISON */}
      {tab === 'teammates' && (
        <div className="space-y-4">
          {(role === 'student' ? (activeTeam ? [activeTeam] : []) : ws.assignedTeams).map((team) => (
            <Card key={team.teamId} className="space-y-4 overflow-x-auto">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-2 text-base font-semibold text-[var(--text-ink)]">
                    <Users className="h-4 w-4 text-[var(--accent-text)]" /> {team.teamName}
                  </h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    {team.projectTitle ?? 'Project pending'} · Team Overall:{' '}
                    {formatProgressLabel(
                      team.teamProgress.overallPercent,
                      team.teamProgress.calculationState,
                      team.teamProgress.earnedAvailablePoints,
                      team.teamProgress.assessableWeight,
                    )}
                  </p>
                </div>
                <Badge tone="neutral">{team.teammates.length} members</Badge>
              </div>

              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-warm)] text-xs uppercase text-[var(--text-muted)]">
                  <tr>
                    <th className="py-2 pr-3">Member &amp; Responsibility</th>
                    <th className="py-2 pr-3">Overall</th>
                    <th className="py-2 pr-3">Tasks (40%)</th>
                    <th className="py-2 pr-3">Evidence (40%)</th>
                    <th className="py-2 pr-3">Attendance (20%)</th>
                    <th className="py-2 pr-3">Tasks (Cert/Asgn)</th>
                    <th className="py-2">Points (Task / Ev / Alloc)</th>
                    {role === 'mentor' && <th className="py-2 text-right">Inspect</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-warm)]">
                  {team.teammates.map((m) => (
                    <tr key={m.studentId}>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-[var(--text-ink)]">{m.name}</div>
                        <div className="text-xs text-[var(--text-muted)]">
                          {m.responsibilities.length ? m.responsibilities.join(', ') : 'Team Member'}
                        </div>
                        {role === 'mentor' && m.attentionReasons && m.attentionReasons.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {m.attentionReasons.map((r) => (
                              <Badge key={r} tone="danger">
                                <AlertTriangle className="mr-1 inline h-3 w-3" /> {r}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-semibold tabular-nums">
                        {formatProgressLabel(m.overallPercent, m.calculationState, m.partialEarned ?? 0, m.assessableWeight)}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">{m.taskPercent != null ? `${m.taskPercent}%` : 'N/A'}</td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {m.evidencePercent != null ? `${m.evidencePercent}%` : 'N/A'}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {m.attendancePercent != null ? `${m.attendancePercent}%` : 'N/A'}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {m.certifiedTasks} / {m.assignedTasks}
                      </td>
                      <td className="py-2.5 tabular-nums text-xs">
                        {m.earnedTaskPoints} / {m.earnedEvidencePoints} / {m.allocatedPoints}
                      </td>
                      {role === 'mentor' && (
                        <td className="py-2.5 text-right">
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={memberLoading}
                            onClick={() => openMemberInspection(team.teamId, m.studentId)}
                          >
                            Details
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ))}
        </div>
      )}

      {/* TAB 3: PROGRESS HISTORY */}
      {tab === 'history' && (
        <div className="space-y-4">
          {role === 'student' && (
            <Card className="space-y-3 overflow-x-auto">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-ink)]">
                <History className="h-4 w-4 text-[var(--accent-text)]" /> My Individual Progress Snapshots ({ws.individualHistory.length})
              </h3>
              {ws.individualHistory.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)]">No historical snapshots recorded yet.</p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--border-warm)] uppercase text-[var(--text-muted)]">
                    <tr>
                      <th className="py-2 pr-3">Recorded</th>
                      <th className="py-2 pr-3">Event</th>
                      <th className="py-2 pr-3">State</th>
                      <th className="py-2 pr-3">Overall / Provisional</th>
                      <th className="py-2 pr-3">Tasks</th>
                      <th className="py-2 pr-3">Evidence</th>
                      <th className="py-2">Attendance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-warm)]">
                    {ws.individualHistory.map((h) => (
                      <tr key={h.id}>
                        <td className="py-2 pr-3">{new Date(h.recordedAt).toLocaleString()}</td>
                        <td className="py-2 pr-3">{h.triggerEvent}</td>
                        <td className="py-2 pr-3 capitalize">{h.calculationState}</td>
                        <td className="py-2 pr-3 font-semibold tabular-nums">
                          {h.overallPercent != null ? `${h.overallPercent}%` : `${h.partialEarned ?? 0}/${h.assessableWeight}`}
                        </td>
                        <td className="py-2 pr-3 tabular-nums">{h.taskPercent != null ? `${h.taskPercent}%` : 'N/A'}</td>
                        <td className="py-2 pr-3 tabular-nums">{h.evidencePercent != null ? `${h.evidencePercent}%` : 'N/A'}</td>
                        <td className="py-2 tabular-nums">{h.attendancePercent != null ? `${h.attendancePercent}%` : 'N/A'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          )}

          {(role === 'student' ? (activeTeam ? [activeTeam] : []) : ws.assignedTeams).map((team) => (
            <Card key={team.teamId} className="space-y-3 overflow-x-auto">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-ink)]">
                <ChartNoAxesCombined className="h-4 w-4 text-[var(--accent-text)]" /> {team.teamName} — Team Snapshots (
                {team.teamHistory.length})
              </h3>
              {team.teamHistory.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)]">No team snapshots recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {team.teamHistory.map((h) => (
                    <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-warm)] p-2.5 text-xs">
                      <div>
                        <span className="font-medium text-[var(--text-ink)]">{h.triggerEvent}</span> ·{' '}
                        <span className="text-[var(--text-muted)]">{new Date(h.recordedAt).toLocaleString()}</span>
                      </div>
                      <div className="flex items-center gap-3 tabular-nums">
                        <span>T: {h.taskPercent != null ? `${h.taskPercent}%` : 'N/A'}</span>
                        <span>E: {h.evidencePercent != null ? `${h.evidencePercent}%` : 'N/A'}</span>
                        <span>A: {h.attendancePercent != null ? `${h.attendancePercent}%` : 'N/A'}</span>
                        <Badge tone={h.calculationState === 'complete' ? 'success' : 'accent'}>
                          {h.overallPercent != null ? `${h.overallPercent}%` : `${h.partialEarned ?? 0}/${h.assessableWeight}`}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      {/* TAB 4: OTHER TEAMS PROGRESS */}
      {tab === 'other_teams' && <OtherTeamsProgressSection items={ws.otherTeamsProgress} />}

      {/* MENTOR INDIVIDUAL MEMBER INSPECTION MODAL */}
      <Modal
        open={Boolean(memberModal)}
        onClose={() => setMemberModal(null)}
        title={memberModal ? `Student Progress · ${memberModal.name}` : 'Student Progress'}
      >
        {memberModal && (
          <div className="space-y-4">
            <ProgressSummaryCard
              title="Authoritative Individual Progress"
              subtitle={`Version ${memberModal.progress.calculationVersion}`}
              result={memberModal.progress}
            />
            <div className="max-h-60 overflow-y-auto rounded-xl border border-[var(--border-warm)] p-3 text-xs">
              <p className="mb-2 font-semibold text-[var(--text-ink)]">Task &amp; Evidence Allocations</p>
              {memberModal.tasks.length === 0 ? (
                <p className="text-[var(--text-muted)]">No assigned official tasks.</p>
              ) : (
                memberModal.tasks.map((t) => (
                  <div key={t.taskId} className="flex justify-between border-b border-[var(--border-warm)] py-1.5 last:border-0">
                    <span>
                      {t.title} ({t.contributionShare}%)
                    </span>
                    <span className="tabular-nums">
                      Task: {t.earnedTaskPoints}/{t.allocatedPoints} · Ev: {t.earnedEvidencePoints}/{t.allocatedPoints}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
