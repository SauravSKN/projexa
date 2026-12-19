import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CalendarDays, ChartNoAxesCombined, ClipboardList, Eye, Flag, FolderOpen, History, ShieldCheck, UsersRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import type {
  AdminAuditHistoryResponse,
  AdminEvidenceMonitoringResponse,
  AdminMeetingsMonitoringResponse,
  AdminMilestonesMonitoringResponse,
  AdminProgressMonitoringResponse,
  AdminProjectsMonitoringResponse,
  AdminTasksMonitoringResponse,
  AdminTeamOverviewItem,
  AdminTeamsMonitoringResponse,
  EvidenceItem,
  ProjectDetail,
} from '../../../packages/contracts';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  SearchField,
  Select,
} from '../components/ui';
import { api, messageFor } from '../services/api';
import { OtherTeamsProgressSection } from './ProgressWorkspacePage';

type AdminTab = 'teams' | 'projects' | 'tasks' | 'evidence' | 'milestones' | 'meetings' | 'progress' | 'unassigned' | 'incomplete' | 'audit';

const ALLOCATION_LABELS: Record<string, { label: string; tone: 'neutral' | 'accent' | 'danger' | 'success' }> = {
  no_team: { label: 'No team', tone: 'neutral' },
  pending_invite: { label: 'Pending invite', tone: 'accent' },
  accepted_draft: { label: 'Accepted draft', tone: 'accent' },
  removed_previously: { label: 'Removed previously', tone: 'danger' },
  on_team: { label: 'On active team', tone: 'success' },
};

export function AdminTeamsPage({ defaultTab = 'teams' }: { defaultTab?: AdminTab }) {
  const [tab, setTab] = useState<AdminTab>(defaultTab);

  // Filters
  const [search, setSearch] = useState('');
  const [mentorId, setMentorId] = useState('');
  const [department, setDepartment] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [batch, setBatch] = useState('');
  const [stateFilter, setStateFilter] = useState('');

  // Monitoring data
  const [data, setData] = useState<AdminTeamsMonitoringResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedTeam, setSelectedTeam] = useState<AdminTeamOverviewItem | null>(null);

  // Audit history
  const [auditAction, setAuditAction] = useState('');
  const [auditPage, setAuditPage] = useState(1);
  const [auditData, setAuditData] = useState<AdminAuditHistoryResponse | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState('');

  // Projects monitoring
  const [projectsData, setProjectsData] = useState<AdminProjectsMonitoringResponse | null>(null);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState('');
  const [selectedProject, setSelectedProject] = useState<ProjectDetail | null>(null);

  // Tasks monitoring
  const [tasksData, setTasksData] = useState<AdminTasksMonitoringResponse | null>(null);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [tasksError, setTasksError] = useState('');

  // Evidence monitoring
  const [evidenceData, setEvidenceData] = useState<AdminEvidenceMonitoringResponse | null>(null);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [evidenceError, setEvidenceError] = useState('');
  const [selectedEvidence, setSelectedEvidence] = useState<EvidenceItem | null>(null);

  // Milestones monitoring
  const [milestonesData, setMilestonesData] = useState<AdminMilestonesMonitoringResponse | null>(null);
  const [milestonesLoading, setMilestonesLoading] = useState(false);
  const [milestonesError, setMilestonesError] = useState('');

  // Meetings monitoring
  const [meetingsData, setMeetingsData] = useState<AdminMeetingsMonitoringResponse | null>(null);
  const [meetingsLoading, setMeetingsLoading] = useState(false);
  const [meetingsError, setMeetingsError] = useState('');

  // Progress monitoring
  const [progressData, setProgressData] = useState<AdminProgressMonitoringResponse | null>(null);
  const [progressLoading, setProgressLoading] = useState(false);
  const [progressError, setProgressError] = useState('');

  const loadMonitoring = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      const params = new URLSearchParams({
        search,
        mentorId,
        department,
        sessionId,
        batch,
        state: stateFilter,
      });
      api
        .adminTeamsMonitoring(params, signal)
        .then((res) => {
          if (!signal?.aborted) setData(res);
        })
        .catch((err) => {
          if (!signal?.aborted) setError(messageFor(err));
        })
        .finally(() => {
          if (!signal?.aborted) setLoading(false);
        });
    },
    [search, mentorId, department, sessionId, batch, stateFilter],
  );

  const loadAudit = useCallback(
    (signal?: AbortSignal) => {
      setAuditLoading(true);
      setAuditError('');
      const params = new URLSearchParams({
        action: auditAction,
        page: String(auditPage),
      });
      api
        .adminAuditHistory(params, signal)
        .then((res) => {
          if (!signal?.aborted) setAuditData(res);
        })
        .catch((err) => {
          if (!signal?.aborted) setAuditError(messageFor(err));
        })
        .finally(() => {
          if (!signal?.aborted) setAuditLoading(false);
        });
    },
    [auditAction, auditPage],
  );

  useEffect(() => {
    const controller = new AbortController();
    loadMonitoring(controller.signal);
    return () => controller.abort();
  }, [loadMonitoring]);

  useEffect(() => {
    if (tab !== 'audit') return;
    const controller = new AbortController();
    loadAudit(controller.signal);
    return () => controller.abort();
  }, [tab, loadAudit]);

  const loadProjects = useCallback(
    (signal?: AbortSignal) => {
      setProjectsLoading(true);
      setProjectsError('');
      const params = new URLSearchParams({
        search,
        mentorId,
        department,
        sessionId,
        state: stateFilter,
      });
      api
        .adminProjectsMonitoring(params, signal)
        .then((res) => {
          if (!signal?.aborted) setProjectsData(res);
        })
        .catch((err) => {
          if (!signal?.aborted) setProjectsError(messageFor(err));
        })
        .finally(() => {
          if (!signal?.aborted) setProjectsLoading(false);
        });
    },
    [search, mentorId, department, sessionId, stateFilter],
  );

  useEffect(() => {
    if (tab !== 'projects') return;
    const controller = new AbortController();
    loadProjects(controller.signal);
    return () => controller.abort();
  }, [tab, loadProjects]);

  const loadTasks = useCallback(
    (signal?: AbortSignal) => {
      setTasksLoading(true);
      setTasksError('');
      const params = new URLSearchParams({
        search,
        mentorId,
        department,
        sessionId,
      });
      api
        .adminTasksMonitoring(params, signal)
        .then((res) => {
          if (!signal?.aborted) setTasksData(res);
        })
        .catch((err) => {
          if (!signal?.aborted) setTasksError(messageFor(err));
        })
        .finally(() => {
          if (!signal?.aborted) setTasksLoading(false);
        });
    },
    [search, mentorId, department, sessionId],
  );

  useEffect(() => {
    if (tab !== 'tasks') return;
    const controller = new AbortController();
    loadTasks(controller.signal);
    return () => controller.abort();
  }, [tab, loadTasks]);

  const loadEvidence = useCallback(
    (signal?: AbortSignal) => {
      setEvidenceLoading(true);
      setEvidenceError('');
      const params = new URLSearchParams({
        search,
        mentorId,
        department,
        sessionId,
        state: stateFilter,
      });
      api
        .adminEvidenceMonitoring(params, signal)
        .then((res) => {
          if (!signal?.aborted) setEvidenceData(res);
        })
        .catch((err) => {
          if (!signal?.aborted) setEvidenceError(messageFor(err));
        })
        .finally(() => {
          if (!signal?.aborted) setEvidenceLoading(false);
        });
    },
    [search, mentorId, department, sessionId, stateFilter],
  );

  useEffect(() => {
    if (tab !== 'evidence') return;
    const controller = new AbortController();
    loadEvidence(controller.signal);
    return () => controller.abort();
  }, [tab, loadEvidence]);

  const loadMilestones = useCallback(
    (signal?: AbortSignal) => {
      setMilestonesLoading(true);
      setMilestonesError('');
      const params = new URLSearchParams({
        search,
        mentorId,
        department,
        sessionId,
        state: stateFilter,
      });
      api
        .adminMilestonesMonitoring(params, signal)
        .then((res) => {
          if (!signal?.aborted) setMilestonesData(res);
        })
        .catch((err) => {
          if (!signal?.aborted) setMilestonesError(messageFor(err));
        })
        .finally(() => {
          if (!signal?.aborted) setMilestonesLoading(false);
        });
    },
    [search, mentorId, department, sessionId, stateFilter],
  );

  useEffect(() => {
    if (tab !== 'milestones') return;
    const controller = new AbortController();
    loadMilestones(controller.signal);
    return () => controller.abort();
  }, [tab, loadMilestones]);

  const loadMeetings = useCallback(
    (signal?: AbortSignal) => {
      setMeetingsLoading(true);
      setMeetingsError('');
      const params = new URLSearchParams({
        search,
        mentorId,
        department,
        sessionId,
        state: stateFilter,
      });
      api
        .adminMeetingsMonitoring(params, signal)
        .then((res) => {
          if (!signal?.aborted) setMeetingsData(res);
        })
        .catch((err) => {
          if (!signal?.aborted) setMeetingsError(messageFor(err));
        })
        .finally(() => {
          if (!signal?.aborted) setMeetingsLoading(false);
        });
    },
    [search, mentorId, department, sessionId, stateFilter],
  );

  useEffect(() => {
    if (tab !== 'meetings') return;
    const controller = new AbortController();
    loadMeetings(controller.signal);
    return () => controller.abort();
  }, [tab, loadMeetings]);

  const loadProgress = useCallback(
    (signal?: AbortSignal) => {
      setProgressLoading(true);
      setProgressError('');
      const params = new URLSearchParams({
        search,
        mentorId,
        department,
        sessionId,
        state: stateFilter,
      });
      api
        .adminProgressMonitoring(params, signal)
        .then((res) => {
          if (!signal?.aborted) setProgressData(res);
        })
        .catch((err) => {
          if (!signal?.aborted) setProgressError(messageFor(err));
        })
        .finally(() => {
          if (!signal?.aborted) setProgressLoading(false);
        });
    },
    [search, mentorId, department, sessionId, stateFilter],
  );

  useEffect(() => {
    if (tab !== 'progress') return;
    const controller = new AbortController();
    loadProgress(controller.signal);
    return () => controller.abort();
  }, [tab, loadProgress]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[var(--text-ink)]">Institutional Team Oversight</h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          Read-only institution-wide monitoring of teams, unassigned students, incomplete teams, and audit history.
        </p>
      </div>

      {/* Institutional Statistics */}
      {data?.stats && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
          {[
            ['Registered', data.stats.registeredStudents],
            ['Total Teams', data.stats.totalTeams],
            ['Draft Teams', data.stats.draftTeams],
            ['Valid Final', data.stats.validFinalizedTeams],
            ['Incomplete', data.stats.incompleteFinalizedTeams],
            ['Assigned', data.stats.assignedStudents],
            ['Unassigned', data.stats.unassignedStudents],
            ['Pending Invites', data.stats.pendingInvitations],
          ].map(([label, val]) => (
            <Card key={String(label)} className="px-3 py-2.5">
              <p className="text-[11px] text-[var(--text-muted)]">{label}</p>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text-ink)]">{val}</p>
            </Card>
          ))}
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[var(--border-warm)] pb-2">
        <Button variant={tab === 'teams' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('teams')}>
          <UsersRound size={14} aria-hidden />
          All Teams ({data?.teams.length ?? 0})
        </Button>
        <Button variant={tab === 'projects' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('projects')}>
          <FolderOpen size={14} aria-hidden />
          Projects ({projectsData?.items.length ?? 0})
        </Button>
        <Button variant={tab === 'tasks' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('tasks')}>
          <ClipboardList size={14} aria-hidden />
          Tasks ({tasksData?.stats.totalCertified ?? 0})
        </Button>
        <Button variant={tab === 'evidence' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('evidence')}>
          <ShieldCheck size={14} aria-hidden />
          Evidence ({evidenceData?.stats.submitted ?? 0})
        </Button>
        <Button variant={tab === 'milestones' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('milestones')}>
          <Flag size={14} aria-hidden />
          Milestones ({milestonesData?.stats.totalMilestones ?? 0})
        </Button>
        <Button variant={tab === 'meetings' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('meetings')}>
          <CalendarDays size={14} aria-hidden />
          Meetings ({meetingsData?.stats.totalMeetings ?? 0})
        </Button>
        <Button variant={tab === 'progress' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('progress')}>
          <ChartNoAxesCombined size={14} aria-hidden />
          Progress ({progressData?.stats.totalTeams ?? 0})
        </Button>
        <Button
          variant={tab === 'unassigned' ? 'primary' : 'secondary'}
          size="sm"
          onClick={() => setTab('unassigned')}
        >
          Unassigned Students ({data?.unassignedStudents.length ?? 0})
        </Button>
        <Button
          variant={tab === 'incomplete' ? 'primary' : 'secondary'}
          size="sm"
          onClick={() => setTab('incomplete')}
        >
          <AlertTriangle size={14} aria-hidden />
          Incomplete Teams ({data?.incompleteTeams.length ?? 0})
        </Button>
        <Button variant={tab === 'audit' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('audit')}>
          <History size={14} aria-hidden />
          Audit History
        </Button>
      </div>

      {/* Filters for Teams / Unassigned / Incomplete */}
      {tab !== 'audit' && (
        <Card className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <SearchField
              aria-label="Search teams by identifier or name"
              placeholder="Search team ID or name..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select aria-label="Filter by mentor" value={mentorId} onChange={(e) => setMentorId(e.target.value)}>
            <option value="">All mentors</option>
            {data?.facets.mentors.map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName}
              </option>
            ))}
          </Select>
          <Select aria-label="Filter by department" value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="">All departments</option>
            {data?.facets.departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>
          <Select aria-label="Filter by session" value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
            <option value="">All sessions</option>
            {data?.facets.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </Select>
          <div className="flex gap-2">
            <Select aria-label="Filter by batch" value={batch} onChange={(e) => setBatch(e.target.value)}>
              <option value="">All batches</option>
              {data?.facets.batches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </Select>
            <Select aria-label="Filter by status" value={stateFilter} onChange={(e) => setStateFilter(e.target.value)}>
              <option value="">All status</option>
              <option value="forming">Forming</option>
              <option value="approved">Finalized</option>
            </Select>
          </div>
        </Card>
      )}

      {tab === 'teams' && (
        error ? (
          <ErrorState message={error} onRetry={() => loadMonitoring()} />
        ) : loading && !data ? (
          <LoadingState label="Loading institutional teams..." />
        ) : !data || data.teams.length === 0 ? (
          <EmptyState title="No teams match filters" description="Adjust filters to view teams." />
        ) : (
          <Card className="overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border-warm)] bg-[var(--bg-canvas)] text-xs text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-3">Team</th>
                  <th className="px-4 py-3">Mentor</th>
                  <th className="px-4 py-3">Department & Session</th>
                  <th className="px-4 py-3">Leader</th>
                  <th className="px-4 py-3">Members</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-warm)]">
                {data.teams.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[var(--text-ink)]">
                        {t.groupNumber ? `${t.groupNumber} · ` : ''}
                        {t.name}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[var(--text-muted)]">{t.mentorName}</td>
                    <td className="px-4 py-3 text-xs text-[var(--text-muted)]">
                      {t.department} · {t.sessionLabel}
                    </td>
                    <td className="px-4 py-3 text-[var(--text-ink)]">{t.leaderName ?? 'Unassigned'}</td>
                    <td className="px-4 py-3 tabular-nums">
                      {t.activeMemberCount} / {t.maxSize}
                    </td>
                    <td className="px-4 py-3">
                      {t.isIncomplete ? (
                        <Badge tone="danger">Incomplete (&lt; 2)</Badge>
                      ) : t.state === 'approved' ? (
                        <Badge tone="success">Finalized</Badge>
                      ) : (
                        <Badge tone="accent">Forming</Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button variant="secondary" size="sm" onClick={() => setSelectedTeam(t)}>
                        <Eye size={14} aria-hidden />
                        View
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )
      )}

      {tab === 'unassigned' && (
        !data || data.unassignedStudents.length === 0 ? (
          <EmptyState title="No unassigned students" description="All active students in scope are assigned to finalized teams." />
        ) : (
          <Card className="overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border-warm)] bg-[var(--bg-canvas)] text-xs text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-3">Student</th>
                  <th className="px-4 py-3">Identifiers</th>
                  <th className="px-4 py-3">Academic Scope</th>
                  <th className="px-4 py-3">Allocation Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-warm)]">
                {data.unassignedStudents.map((s) => {
                  const meta = ALLOCATION_LABELS[s.allocationStatus] ?? ALLOCATION_LABELS.no_team;
                  return (
                    <tr key={s.id}>
                      <td className="px-4 py-3">
                        <div className="font-medium text-[var(--text-ink)]">{s.fullName}</div>
                        <div className="text-xs text-[var(--text-muted)]">{s.email}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--text-muted)]">
                        {s.enrollment ?? '—'} {s.rollNumber ? `· ${s.rollNumber}` : ''}
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--text-muted)]">
                        {[s.department, s.semester ? `Sem ${s.semester}` : null, s.batch].filter(Boolean).join(' · ')}
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        )
      )}

      {tab === 'incomplete' && (
        !data || data.incompleteTeams.length === 0 ? (
          <EmptyState title="No incomplete teams" description="All finalized teams currently have 2–4 active members." />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {data.incompleteTeams.map((t) => (
              <Card key={t.id} className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-bold text-[var(--text-ink)]">
                    {t.groupNumber ? `${t.groupNumber} · ` : ''}
                    {t.name}
                  </h3>
                  <Badge tone="danger">Needs {Math.max(0, 2 - t.activeMemberCount)} member(s)</Badge>
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                  Mentor: {t.mentorName} · {t.department} · {t.sessionLabel}
                </p>
                <p className="text-xs text-[var(--text-ink)]">
                  Active: {t.activeMemberCount} / {t.maxSize} · Leader: {t.leaderName ?? 'Missing'}
                </p>
              </Card>
            ))}
          </div>
        )
      )}

      {tab === 'audit' && (
        <div className="space-y-4">
          <Card className="flex flex-wrap items-center gap-3">
            <Select
              aria-label="Filter by audit action"
              value={auditAction}
              onChange={(e) => {
                setAuditAction(e.target.value);
                setAuditPage(1);
              }}
              className="w-auto"
            >
              <option value="">All audit actions</option>
              <option value="TEAM_CREATED">TEAM_CREATED</option>
              <option value="TEAM_FINALIZED">TEAM_FINALIZED</option>
              <option value="TEAM_RENAMED">TEAM_RENAMED</option>
              <option value="TEAM_LEADER_APPOINTED">TEAM_LEADER_APPOINTED</option>
              <option value="TEAM_RESPONSIBILITIES_ASSIGNED">TEAM_RESPONSIBILITIES_ASSIGNED</option>
              <option value="TEAM_MEMBER_REMOVED">TEAM_MEMBER_REMOVED</option>
              <option value="TEAM_REQUEST_SUBMITTED">TEAM_REQUEST_SUBMITTED</option>
              <option value="TEAM_REQUEST_APPROVED">TEAM_REQUEST_APPROVED</option>
              <option value="TEAM_REQUEST_REJECTED">TEAM_REQUEST_REJECTED</option>
              <option value="INVITATION_REMINDED">INVITATION_REMINDED</option>
              <option value="INVITATION_CANCELLED">INVITATION_CANCELLED</option>
              <option value="INVITATION_RESENT">INVITATION_RESENT</option>
            </Select>
            <span className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
              <ShieldCheck size={14} aria-hidden />
              Append-only audit trail ({auditData?.total ?? 0} records)
            </span>
          </Card>

          {auditError ? (
            <ErrorState message={auditError} onRetry={() => loadAudit()} />
          ) : auditLoading && !auditData ? (
            <LoadingState label="Loading audit history..." />
          ) : !auditData || auditData.items.length === 0 ? (
            <EmptyState title="No audit events found" description="Try clearing the action filter." />
          ) : (
            <>
              <Card className="divide-y divide-[var(--border-warm)] p-0">
                {auditData.items.map((ev) => (
                  <div key={ev.id} className="space-y-1 p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="accent">{ev.action}</Badge>
                        <span className="font-semibold text-[var(--text-ink)]">
                          {ev.actorName ?? 'System'} {ev.actorRole ? `(${ev.actorRole})` : ''}
                        </span>
                        {ev.teamName && (
                          <span className="text-[var(--text-muted)]">
                            · {ev.groupNumber ? `${ev.groupNumber} ` : ''}
                            {ev.teamName}
                          </span>
                        )}
                        {ev.targetName && <span className="text-[var(--text-muted)]">→ {ev.targetName}</span>}
                      </div>
                      <span className="text-[var(--text-muted)]">{new Date(ev.createdAt).toLocaleString()}</span>
                    </div>
                    {ev.reason && <p className="text-[var(--text-muted)]">Reason: {ev.reason}</p>}
                  </div>
                ))}
              </Card>
              {(auditData.hasNext || auditPage > 1) && (
                <div className="flex justify-end gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={auditPage <= 1}
                    onClick={() => setAuditPage((p) => p - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!auditData.hasNext}
                    onClick={() => setAuditPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {tab === 'projects' && (
        <div className="space-y-4">
          {projectsData?.stats && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
              {[
                ['Valid Teams', projectsData.stats.validFinalizedTeams],
                ['No Proposal', projectsData.stats.teamsWithoutProposal],
                ['Drafts', projectsData.stats.draftProposals],
                ['Pending Review', projectsData.stats.pendingReviews],
                ['Corrections', projectsData.stats.correctionsRequested],
                ['Rejected', projectsData.stats.rejectedProposals],
                ['Approved', projectsData.stats.approvedProjects],
                ['Modifications', projectsData.stats.pendingModifications],
              ].map(([label, val]) => (
                <Card key={String(label)} className="px-3 py-2.5">
                  <p className="text-[11px] text-[var(--text-muted)]">{label}</p>
                  <p className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text-ink)]">{val}</p>
                </Card>
              ))}
            </div>
          )}

          {projectsError ? (
            <ErrorState message={projectsError} onRetry={() => loadProjects()} />
          ) : projectsLoading && !projectsData ? (
            <LoadingState label="Loading institutional projects..." />
          ) : !projectsData || projectsData.items.length === 0 ? (
            <EmptyState title="No projects match filters" description="Adjust filters to view institutional projects." />
          ) : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-warm)] bg-[var(--bg-canvas)] text-xs text-[var(--text-muted)]">
                  <tr>
                    <th className="px-4 py-3">Project</th>
                    <th className="px-4 py-3">Team & Mentor</th>
                    <th className="px-4 py-3">Department & Session</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Versions</th>
                    <th className="px-4 py-3 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-warm)]">
                  {projectsData.items.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[var(--text-ink)]">
                          {p.projectCode} · {p.title || 'Untitled Draft'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--text-muted)]">
                        {p.groupNumber ? `${p.groupNumber} · ` : ''}
                        {p.teamName} ({p.mentorName})
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--text-muted)]">
                        {p.department} · {p.sessionLabel}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          <Badge tone={p.state === 'approved' ? 'success' : p.state === 'awaiting_review' ? 'accent' : 'neutral'}>
                            {p.state}
                          </Badge>
                          {p.openModification && <Badge tone="accent">Mod: {p.openModification.state}</Badge>}
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-xs">{p.versions.length}</td>
                      <td className="px-4 py-3 text-right">
                        <Button variant="secondary" size="sm" onClick={() => setSelectedProject(p)}>
                          <Eye size={14} aria-hidden />
                          Inspect
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      )}

      {tab === 'tasks' && (
        <div className="space-y-4">
          {tasksData?.stats && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
              {[
                ['Certified Tasks', tasksData.stats.totalCertified],
                ['To Do', tasksData.stats.todo],
                ['In Progress', tasksData.stats.inProgress],
                ['In Review', tasksData.stats.inReview],
                ['Completed', tasksData.stats.completed],
                ['Overdue', tasksData.stats.overdue],
                ['Blocked', tasksData.stats.blocked],
                ['Cancelled', tasksData.stats.cancelled],
                ['Pending Proposals', tasksData.stats.pendingProposals],
                ['Pending Changes', tasksData.stats.pendingChanges],
              ].map(([label, val]) => (
                <Card key={String(label)} className="px-3 py-2.5">
                  <p className="text-[11px] text-[var(--text-muted)]">{label}</p>
                  <p className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text-ink)]">{val}</p>
                </Card>
              ))}
            </div>
          )}

          {tasksError ? (
            <ErrorState message={tasksError} onRetry={() => loadTasks()} />
          ) : tasksLoading && !tasksData ? (
            <LoadingState label="Loading institutional tasks..." />
          ) : !tasksData || tasksData.items.length === 0 ? (
            <EmptyState title="No approved projects with tasks" description="Approved projects appear here once created." />
          ) : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-warm)] bg-[var(--bg-canvas)] text-xs text-[var(--text-muted)]">
                  <tr>
                    <th className="px-4 py-3">Project</th>
                    <th className="px-4 py-3">Team &amp; Mentor</th>
                    <th className="px-4 py-3">Tasks</th>
                    <th className="px-4 py-3">Attention</th>
                    <th className="px-4 py-3 text-right">Workspace</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-warm)]">
                  {tasksData.items.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[var(--text-ink)]">
                          {p.projectCode} · {p.title}
                        </div>
                        <div className="text-xs text-[var(--text-muted)]">
                          {p.department} · {p.session}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--text-muted)]">
                        {p.groupNumber ? `${p.groupNumber} · ` : ''}
                        {p.team} ({p.mentorName})
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <span className="font-semibold tabular-nums">{p.completed}/{p.total}</span> completed
                        {p.pending + p.changes > 0 && (
                          <div className="text-[var(--accent)]">{p.pending + p.changes} pending review</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {p.overdue > 0 && <Badge tone="danger">{p.overdue} overdue</Badge>}
                          {p.blocked > 0 && <Badge tone="danger">{p.blocked} blocked</Badge>}
                          {p.cancelled > 0 && <Badge tone="neutral">{p.cancelled} cancelled</Badge>}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          to={`/admin/tasks/${p.id}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-warm)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--bg-canvas)]"
                        >
                          <Eye size={14} aria-hidden /> Open Board
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      )}

      {tab === 'evidence' && (
        <div className="space-y-4">
          {evidenceData?.stats && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
              {[
                ['Submitted', evidenceData.stats.submitted],
                ['Pending Reviews', evidenceData.stats.pendingReviews],
                ['Verified', evidenceData.stats.verified],
                ['Corrections', evidenceData.stats.correctionsRequired],
                ['Rejected', evidenceData.stats.rejected],
                ['Currently Eligible', evidenceData.stats.currentlyEligible],
                ['Needs Reverify', evidenceData.stats.requiresReverification],
              ].map(([label, val]) => (
                <Card key={String(label)} className="px-3 py-2.5">
                  <p className="text-[11px] text-[var(--text-muted)]">{label}</p>
                  <p className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text-ink)]">{val}</p>
                </Card>
              ))}
            </div>
          )}

          {evidenceError ? (
            <ErrorState message={evidenceError} onRetry={() => loadEvidence()} />
          ) : evidenceLoading && !evidenceData ? (
            <LoadingState label="Loading institutional evidence..." />
          ) : !evidenceData || evidenceData.items.length === 0 ? (
            <EmptyState title="No submitted evidence found" description="Submitted project evidence appears here for read-only oversight." />
          ) : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-warm)] bg-[var(--bg-canvas)] text-xs text-[var(--text-muted)]">
                  <tr>
                    <th className="px-4 py-3">Evidence &amp; Category</th>
                    <th className="px-4 py-3">Project &amp; Task</th>
                    <th className="px-4 py-3">Contributors</th>
                    <th className="px-4 py-3">Status &amp; Eligibility</th>
                    <th className="px-4 py-3 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-warm)]">
                  {evidenceData.items.map((ev) => (
                    <tr key={ev.id}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[var(--text-ink)]">{ev.title}</div>
                        <div className="text-xs text-[var(--text-muted)]">
                          {ev.category} · {ev.kind} · v{ev.lastVersion}.0
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--text-muted)]">
                        <div>{ev.projectCode} · {ev.teamName}</div>
                        <div>Task: {ev.taskTitle}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--text-muted)]">
                        {ev.contributors.map((c) => c.name).join(', ')}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          <Badge tone={ev.state === 'verified' ? 'success' : ev.state === 'submitted' ? 'accent' : 'danger'}>
                            {ev.state}
                          </Badge>
                          {ev.currentlyEligible && <Badge tone="success">Eligible</Badge>}
                          {ev.requiresReverification && <Badge tone="danger">Reverify</Badge>}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button size="sm" variant="secondary" onClick={() => setSelectedEvidence(ev)}>
                          <Eye size={14} aria-hidden /> Inspect
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          <Modal
            open={Boolean(selectedEvidence)}
            onClose={() => setSelectedEvidence(null)}
            title={selectedEvidence?.title ?? 'Evidence Details'}
            description={selectedEvidence ? `${selectedEvidence.category} · ${selectedEvidence.teamName} · Task: ${selectedEvidence.taskTitle}` : ''}
          >
            {selectedEvidence && (
              <div className="space-y-3 text-sm">
                <p className="whitespace-pre-wrap text-[var(--text-muted)]">{selectedEvidence.description || 'No description.'}</p>
                <div className="text-xs">
                  <strong>Contributors:</strong> {selectedEvidence.contributors.map((c) => c.name).join(', ')}
                </div>
                {selectedEvidence.links.length > 0 && (
                  <div className="space-y-1 text-xs">
                    <strong>External Links:</strong>
                    {selectedEvidence.links.map((lnk) => (
                      <div key={lnk}>
                        <a href={lnk} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline break-all">
                          {lnk}
                        </a>
                      </div>
                    ))}
                  </div>
                )}
                <div className="space-y-2 border-t border-[var(--border-warm)] pt-2">
                  <strong className="text-xs">Version &amp; Verification History</strong>
                  {selectedEvidence.versions.map((v) => (
                    <div key={v.id} className="rounded-lg border border-[var(--border-warm)] p-2 text-xs space-y-1">
                      <div className="flex justify-between font-semibold">
                        <span>v{v.number}.0 · {v.submittedByName}</span>
                        <span>{v.decision ?? 'Pending Review'}</span>
                      </div>
                      {v.reason && <div className="text-[var(--text-muted)]">Reason: {v.reason}</div>}
                      {v.files.map((f) => (
                        <div key={f.id} className="flex items-center justify-between">
                          <span>{f.filename} ({Math.ceil(f.bytes / 1024)} KB)</span>
                          <a href={api.evidenceFileUrl(selectedEvidence.id, f.id)} className="text-[var(--accent)] underline">
                            Download
                          </a>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Modal>
        </div>
      )}

      {tab === 'milestones' && (
        <div className="space-y-4">
          {milestonesData?.stats && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                ['Total Milestones', milestonesData.stats.totalMilestones],
                ['Upcoming', milestonesData.stats.upcoming],
                ['In Progress', milestonesData.stats.inProgress],
                ['Completed', milestonesData.stats.completed],
                ['Pending Completion', milestonesData.stats.pendingCompletionReviews],
                ['Overdue', milestonesData.stats.overdue],
                ['Blocked', milestonesData.stats.blocked],
                ['Pending Proposals', milestonesData.stats.pendingProposals],
                ['Pending Extensions', milestonesData.stats.pendingExtensions],
                ['Needs Reassessment', milestonesData.stats.needsReassessment],
              ].map(([label, val]) => (
                <Card key={String(label)} className="px-3 py-2.5">
                  <p className="text-[11px] text-[var(--text-muted)]">{label}</p>
                  <p className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text-ink)]">{val}</p>
                </Card>
              ))}
            </div>
          )}

          {milestonesError ? (
            <ErrorState message={milestonesError} onRetry={() => loadMilestones()} />
          ) : milestonesLoading && !milestonesData ? (
            <LoadingState label="Loading institutional milestones..." />
          ) : !milestonesData || milestonesData.items.length === 0 ? (
            <EmptyState title="No official milestones found" description="Approved project milestones appear here for read-only oversight." />
          ) : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-warm)] bg-[var(--bg-canvas)] text-xs text-[var(--text-muted)]">
                  <tr>
                    <th className="px-4 py-3">Milestone</th>
                    <th className="px-4 py-3">Project &amp; Mentor</th>
                    <th className="px-4 py-3">Schedule</th>
                    <th className="px-4 py-3">Progress</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Roadmap</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-warm)]">
                  {milestonesData.items.map((ms) => (
                    <tr key={ms.id}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[var(--text-ink)]">{ms.title}</div>
                        <div className="text-xs text-[var(--text-muted)]">
                          {ms.taskCount} task(s) · {ms.certifiedPoints}/{ms.totalPoints} pts
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--text-muted)]">
                        <div>{ms.projectCode} · {ms.teamName}</div>
                        <div>{ms.mentorName} · {ms.department}</div>
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums text-[var(--text-muted)]">
                        {ms.startsOn || 'Open'} → {ms.dueOn || 'No deadline'}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold tabular-nums">
                        {ms.progressPercent === null ? 'Not Yet Planned' : `${ms.progressPercent}%`}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          <Badge tone={ms.state === 'completed' ? 'success' : ms.state === 'in_review' ? 'accent' : 'neutral'}>
                            {ms.state}
                          </Badge>
                          {ms.overdue && <Badge tone="danger">Overdue</Badge>}
                          {ms.blocked && <Badge tone="danger">Blocked</Badge>}
                          {ms.needsReassessment && <Badge tone="danger">Reassess</Badge>}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          to={`/admin/milestones/${ms.projectId}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-warm)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--bg-canvas)]"
                        >
                          <Eye size={14} aria-hidden /> Open Roadmap
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      )}

      {tab === 'meetings' && (
        <div className="space-y-4">
          {meetingsData?.stats && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
              {[
                ['Total Meetings', meetingsData.stats.totalMeetings],
                ['Scheduled', meetingsData.stats.scheduled],
                ['Completed', meetingsData.stats.completed],
                ['Cancelled', meetingsData.stats.cancelled],
                ['Attendance Pending', meetingsData.stats.attendancePending],
                [
                  'Institution Attendance',
                  meetingsData.stats.institutionAttendancePercent != null
                    ? `${meetingsData.stats.institutionAttendancePercent}%`
                    : 'N/A',
                ],
              ].map(([label, val]) => (
                <Card key={String(label)} className="px-3 py-2.5">
                  <p className="text-[11px] text-[var(--text-muted)]">{label}</p>
                  <p className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text-ink)]">{val}</p>
                </Card>
              ))}
            </div>
          )}

          {meetingsError ? (
            <ErrorState message={meetingsError} onRetry={() => loadMeetings()} />
          ) : meetingsLoading && !meetingsData ? (
            <LoadingState label="Loading institutional meetings..." />
          ) : !meetingsData || meetingsData.items.length === 0 ? (
            <EmptyState
              title="No meetings recorded"
              description="Scheduled and completed team meetings appear here for read-only oversight."
            />
          ) : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-warm)] bg-[var(--bg-canvas)] text-xs text-[var(--text-muted)]">
                  <tr>
                    <th className="px-4 py-3">Meeting &amp; Schedule</th>
                    <th className="px-4 py-3">Team &amp; Mentor</th>
                    <th className="px-4 py-3">Mode &amp; Status</th>
                    <th className="px-4 py-3">Attendance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-warm)]">
                  {meetingsData.items.map((m) => (
                    <tr key={m.id}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[var(--text-ink)]">{m.title}</div>
                        <div className="text-xs text-[var(--text-muted)]">
                          {m.dateIst} at {m.startTimeIst} IST
                          {m.projectTitle ? ` · ${m.projectTitle}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-[var(--text-ink)]">{m.teamName}</div>
                        <div className="text-xs text-[var(--text-muted)]">
                          {m.mentorName} · {m.department} ({m.sessionLabel})
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          <Badge tone="neutral">{m.mode}</Badge>
                          <Badge tone={m.state === 'completed' ? 'success' : m.state === 'cancelled' ? 'danger' : 'accent'}>
                            {m.state}
                          </Badge>
                          {m.attendancePending && <Badge tone="accent">Pending Attendance</Badge>}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums text-[var(--text-ink)]">
                        {m.presentCount} Present · {m.absentCount} Absent / {m.expectedCount} Expected
                        <div className="text-[var(--text-muted)]">
                          Rate: {m.teamAttendancePercent != null ? `${m.teamAttendancePercent}%` : 'N/A'}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      )}

      {tab === 'progress' && (
        <div className="space-y-4">
          {progressData?.stats && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
              {[
                ['Total Teams', progressData.stats.totalTeams],
                ['Complete', progressData.stats.completeTeams],
                ['Provisional', progressData.stats.provisionalTeams],
                ['Unavailable', progressData.stats.unavailableTeams],
                ['Task Pts (Cert/Tot)', `${progressData.stats.totalCertifiedTaskPoints}/${progressData.stats.totalOfficialTaskPoints}`],
                ['Evidence Pts Earned', progressData.stats.totalEarnedEvidencePoints],
              ].map(([label, val]) => (
                <Card key={String(label)} className="px-3 py-2.5">
                  <p className="text-[11px] text-[var(--text-muted)]">{label}</p>
                  <p className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text-ink)]">{val}</p>
                </Card>
              ))}
            </div>
          )}

          {progressError ? (
            <ErrorState message={progressError} onRetry={() => loadProgress()} />
          ) : progressLoading && !progressData ? (
            <LoadingState label="Loading institutional progress..." />
          ) : !progressData || progressData.items.length === 0 ? (
            <EmptyState
              title="No team progress records found"
              description="Authoritative 40/40/20 team progress appears here for read-only oversight."
            />
          ) : (
            <>
              <Card className="overflow-x-auto p-0">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[var(--border-warm)] bg-[var(--bg-canvas)] text-xs text-[var(--text-muted)]">
                    <tr>
                      <th className="px-4 py-3">Team &amp; Project</th>
                      <th className="px-4 py-3">Mentor &amp; Session</th>
                      <th className="px-4 py-3">Tasks (40%)</th>
                      <th className="px-4 py-3">Evidence (40%)</th>
                      <th className="px-4 py-3">Attendance (20%)</th>
                      <th className="px-4 py-3">Overall</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-warm)]">
                    {progressData.items.map((p) => (
                      <tr key={p.teamId}>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[var(--text-ink)]">{p.teamName}</div>
                          <div className="text-xs text-[var(--text-muted)]">{p.projectTitle ?? 'Project pending'}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-[var(--text-ink)]">{p.mentorName}</div>
                          <div className="text-xs text-[var(--text-muted)]">
                            {p.department} · {p.sessionLabel}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums">
                          {p.taskPercent != null ? `${p.taskPercent}%` : 'N/A'} ({p.taskEarned}/{p.taskPossible})
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums">
                          {p.evidencePercent != null ? `${p.evidencePercent}%` : 'N/A'} ({p.evidenceEarned}/{p.evidencePossible})
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums">
                          {p.attendancePercent != null ? `${p.attendancePercent}%` : 'N/A'} ({p.presentCount}P/{p.absentCount}A)
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={p.calculationState === 'complete' ? 'success' : p.calculationState === 'provisional' ? 'accent' : 'neutral'}>
                            {p.overallPercent != null
                              ? `${p.overallPercent}%`
                              : p.calculationState === 'provisional'
                                ? `${p.partialEarned ?? 0}/${p.assessableWeight}`
                                : 'N/A'}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
              <OtherTeamsProgressSection items={progressData.otherTeamsProgress} />
            </>
          )}
        </div>
      )}

      {/* Read-only Team Detail Modal */}
      <Modal
        open={selectedTeam !== null}
        onClose={() => setSelectedTeam(null)}
        title={`${selectedTeam?.groupNumber ? `${selectedTeam.groupNumber} · ` : ''}${selectedTeam?.name ?? 'Team'}`}
        description={
          selectedTeam
            ? `Mentor: ${selectedTeam.mentorName} · ${selectedTeam.department} · ${selectedTeam.sessionLabel}`
            : ''
        }
      >
        {selectedTeam && (
          <div className="space-y-3 text-sm">
            <p className="text-xs text-[var(--text-muted)]">
              Status: {selectedTeam.isIncomplete ? 'Incomplete (< 2 members)' : selectedTeam.state} · Created{' '}
              {new Date(selectedTeam.createdAt).toLocaleDateString()}
            </p>
            <div className="divide-y divide-[var(--border-warm)] rounded-lg border border-[var(--border-warm)]">
              {selectedTeam.members.length === 0 ? (
                <p className="p-3 text-xs text-[var(--text-muted)]">No finalized active members yet.</p>
              ) : (
                selectedTeam.members.map((m) => (
                  <div key={m.studentId} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                    <div>
                      <span className="font-semibold text-[var(--text-ink)]">{m.fullName}</span>{' '}
                      {m.isLeader && <Badge tone="accent">Leader</Badge>}
                      <p className="text-[var(--text-muted)]">
                        {m.enrollment ?? '—'} {m.rollNumber ? `· ${m.rollNumber}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {m.assignedResponsibilities.map((r) => (
                        <Badge key={r} tone="success">{r}</Badge>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Read-only Project Detail & Version History Modal */}
      <Modal
        open={selectedProject !== null}
        onClose={() => setSelectedProject(null)}
        title={`${selectedProject?.projectCode ?? ''} · ${selectedProject?.title || 'Project Details'}`}
        description={
          selectedProject
            ? `${selectedProject.teamName} · Mentor: ${selectedProject.mentorName} · ${selectedProject.sessionLabel}`
            : ''
        }
      >
        {selectedProject && (
          <div className="space-y-4 text-xs">
            {selectedProject.approvedVersion && (
              <div className="rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] p-3">
                <p className="font-semibold text-[var(--text-ink)]">
                  Approved Version (v{selectedProject.approvedVersion.number})
                </p>
                <p className="mt-1 text-[var(--text-muted)]">
                  Domain: {selectedProject.approvedVersion.proposal.domain} · Tech:{' '}
                  {selectedProject.approvedVersion.proposal.technology}
                </p>
                <p className="mt-1 text-[var(--text-ink)]">{selectedProject.approvedVersion.proposal.abstract}</p>
              </div>
            )}
            <div className="space-y-2">
              <p className="font-semibold text-[var(--text-ink)]">
                Submitted Versions ({selectedProject.versions.length})
              </p>
              {selectedProject.versions.length === 0 ? (
                <p className="text-[var(--text-muted)]">No versions submitted yet.</p>
              ) : (
                <div className="divide-y divide-[var(--border-warm)] rounded-lg border border-[var(--border-warm)]">
                  {selectedProject.versions.map((v) => (
                    <div key={v.id} className="space-y-1 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--text-ink)]">
                          v{v.number} — {v.proposal.title}
                        </span>
                        <Badge tone={v.isApproved ? 'success' : 'neutral'}>{v.decision ?? 'pending'}</Badge>
                      </div>
                      <p className="text-[var(--text-muted)]">
                        Submitted by {v.submittedByName} · {new Date(v.submittedAt).toLocaleString()}
                      </p>
                      {v.feedback && <p className="text-[var(--text-ink)]">Feedback: {v.feedback}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
