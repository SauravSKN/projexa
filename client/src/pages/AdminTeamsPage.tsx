import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, CalendarDays, ChartNoAxesCombined, ClipboardList, Download, Eye, FileCheck2, FolderOpen, History, Plus, RefreshCw, ShieldCheck, UsersRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import type {
  AdminAuditEventItem,
  AdminAuditLogsResponse,
  AdminEvidenceMonitoringResponse,
  AdminFinalSubmissionsMonitoringResponse,
  AdminMeetingsMonitoringResponse,
  AdminMentorWorkloadItem,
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
  Field,
  Input,
  LoadingState,
  Modal,
  Notice,
  SearchField,
  Select,
  TabButton,
} from '../components/ui';
import { api, messageFor } from '../services/api';
import { OtherTeamsProgressSection } from './ProgressWorkspacePage';

type AdminTab = 'teams' | 'workload' | 'projects' | 'tasks' | 'evidence' | 'meetings' | 'progress' | 'final_submissions' | 'unassigned' | 'incomplete' | 'audit';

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
  const [division, setDivision] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [batch, setBatch] = useState('');
  const [stateFilter, setStateFilter] = useState('');

  // Monitoring data
  const [data, setData] = useState<AdminTeamsMonitoringResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedTeam, setSelectedTeam] = useState<AdminTeamOverviewItem | null>(null);

  // Audit history (server-side filtered & exportable)
  const [auditSearch, setAuditSearch] = useState('');
  const [auditRole, setAuditRole] = useState('');
  const [auditAction, setAuditAction] = useState('');
  const [auditEntity, setAuditEntity] = useState('');
  const [auditFrom, setAuditFrom] = useState('');
  const [auditTo, setAuditTo] = useState('');
  const [auditPage, setAuditPage] = useState(1);
  const [auditData, setAuditData] = useState<AdminAuditLogsResponse | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState('');
  const [selectedAudit, setSelectedAudit] = useState<AdminAuditEventItem | null>(null);

  // Mentor Workload tab
  const [workloadData, setWorkloadData] = useState<AdminMentorWorkloadItem[]>([]);
  const [workloadLoading, setWorkloadLoading] = useState(false);
  const [workloadError, setWorkloadError] = useState('');
  const [wlAssignFilter, setWlAssignFilter] = useState('');
  const [wlPendingFilter, setWlPendingFilter] = useState('');

  // Admin-assisted team formation & mentor reassignment
  const [actionFlash, setActionFlash] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [createTeamOpen, setCreateTeamOpen] = useState(false);
  const [ctSessionId, setCtSessionId] = useState('');
  const [ctMentorId, setCtMentorId] = useState('');
  const [ctName, setCtName] = useState('');
  const [ctStudentIds, setCtStudentIds] = useState<string[]>([]);
  const [ctError, setCtError] = useState('');

  const [reassignTeam, setReassignTeam] = useState<AdminTeamOverviewItem | null>(null);
  const [rmMentorId, setRmMentorId] = useState('');
  const [rmReason, setRmReason] = useState('');
  const [rmError, setRmError] = useState('');

  const [historyTeam, setHistoryTeam] = useState<AdminTeamOverviewItem | null>(null);
  const [mentorHistory, setMentorHistory] = useState<Array<{ id: string; previousMentorName: string | null; newMentorName: string; assignedByName: string; reason: string; createdAt: string }>>([]);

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

  // Meetings monitoring
  const [meetingsData, setMeetingsData] = useState<AdminMeetingsMonitoringResponse | null>(null);
  const [meetingsLoading, setMeetingsLoading] = useState(false);
  const [meetingsError, setMeetingsError] = useState('');

  // Progress monitoring
  const [progressData, setProgressData] = useState<AdminProgressMonitoringResponse | null>(null);
  const [progressLoading, setProgressLoading] = useState(false);
  const [progressError, setProgressError] = useState('');

  // Final submissions monitoring
  const [finalSubData, setFinalSubData] = useState<AdminFinalSubmissionsMonitoringResponse | null>(null);
  const [finalSubLoading, setFinalSubLoading] = useState(false);
  const [finalSubError, setFinalSubError] = useState('');

  const loadMonitoring = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      const params = new URLSearchParams({
        search,
        mentorId,
        department,
        division,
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
    [search, mentorId, department, division, sessionId, batch, stateFilter],
  );

  const loadAudit = useCallback(
    (signal?: AbortSignal) => {
      setAuditLoading(true);
      setAuditError('');
      const params = new URLSearchParams({ page: String(auditPage) });
      if (auditSearch.trim()) params.set('search', auditSearch.trim());
      if (auditRole) params.set('role', auditRole);
      if (auditAction) params.set('action', auditAction);
      if (auditEntity) params.set('entityType', auditEntity);
      if (auditFrom) params.set('fromDate', auditFrom);
      if (auditTo) params.set('toDate', auditTo);
      api
        .adminAuditLogs(params, signal)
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
    [auditSearch, auditRole, auditAction, auditEntity, auditFrom, auditTo, auditPage],
  );

  const loadWorkload = useCallback(
    (signal?: AbortSignal) => {
      setWorkloadLoading(true);
      setWorkloadError('');
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (department) params.set('department', department);
      if (sessionId) params.set('sessionId', sessionId);
      if (wlAssignFilter) params.set('assignmentStatus', wlAssignFilter);
      if (wlPendingFilter) params.set('pendingStatus', wlPendingFilter);
      api
        .adminMentorWorkload(params, signal)
        .then((res) => {
          if (!signal?.aborted) setWorkloadData(res);
        })
        .catch((err) => {
          if (!signal?.aborted) setWorkloadError(messageFor(err));
        })
        .finally(() => {
          if (!signal?.aborted) setWorkloadLoading(false);
        });
    },
    [search, department, sessionId, wlAssignFilter, wlPendingFilter],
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

  useEffect(() => {
    if (tab !== 'workload') return;
    const controller = new AbortController();
    loadWorkload(controller.signal);
    return () => controller.abort();
  }, [tab, loadWorkload]);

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

  const loadFinalSubmissions = useCallback(
    (signal?: AbortSignal) => {
      setFinalSubLoading(true);
      setFinalSubError('');
      const params = new URLSearchParams({
        search,
        mentorId,
        department,
        sessionId,
        state: stateFilter,
      });
      api
        .adminFinalSubmissionsMonitoring(params, signal)
        .then((res) => {
          if (!signal?.aborted) setFinalSubData(res);
        })
        .catch((err) => {
          if (!signal?.aborted) setFinalSubError(messageFor(err));
        })
        .finally(() => {
          if (!signal?.aborted) setFinalSubLoading(false);
        });
    },
    [search, mentorId, department, sessionId, stateFilter],
  );

  useEffect(() => {
    if (tab !== 'final_submissions') return;
    const controller = new AbortController();
    loadFinalSubmissions(controller.signal);
    return () => controller.abort();
  }, [tab, loadFinalSubmissions]);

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

      {actionFlash && <Notice tone="success">{actionFlash}</Notice>}

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-warm)] pb-3">
      <div role="tablist" aria-label="Admin monitoring sections" className="flex flex-wrap gap-2">
        <TabButton active={tab === 'teams'} onClick={() => setTab('teams')}>
          <UsersRound size={14} aria-hidden />
          All Teams ({data?.teams.length ?? 0})
        </TabButton>
        <TabButton active={tab === 'workload'} onClick={() => setTab('workload')}>
          <ChartNoAxesCombined size={14} aria-hidden />
          Mentor Workload
        </TabButton>
        <TabButton active={tab === 'projects'} onClick={() => setTab('projects')}>
          <FolderOpen size={14} aria-hidden />
          Projects ({projectsData?.items.length ?? 0})
        </TabButton>
        <TabButton active={tab === 'tasks'} onClick={() => setTab('tasks')}>
          <ClipboardList size={14} aria-hidden />
          Tasks ({tasksData?.stats.totalCertified ?? 0})
        </TabButton>
        <TabButton active={tab === 'evidence'} onClick={() => setTab('evidence')}>
          <ShieldCheck size={14} aria-hidden />
          Evidence ({evidenceData?.stats.submitted ?? 0})
        </TabButton>
        <TabButton active={tab === 'meetings'} onClick={() => setTab('meetings')}>
          <CalendarDays size={14} aria-hidden />
          Meetings ({meetingsData?.stats.totalMeetings ?? 0})
        </TabButton>
        <TabButton active={tab === 'progress'} onClick={() => setTab('progress')}>
          <ChartNoAxesCombined size={14} aria-hidden />
          Progress ({progressData?.stats.totalTeams ?? 0})
        </TabButton>
        <TabButton active={tab === 'final_submissions'} onClick={() => setTab('final_submissions')}>
          <FileCheck2 size={14} aria-hidden />
          Final Submissions ({finalSubData?.stats.totalProjects ?? 0})
        </TabButton>
        <TabButton active={tab === 'unassigned'} onClick={() => setTab('unassigned')}>
          Unassigned Students ({data?.unassignedStudents.length ?? 0})
        </TabButton>
        <TabButton active={tab === 'incomplete'} onClick={() => setTab('incomplete')}>
          <AlertTriangle size={14} aria-hidden />
          Incomplete Teams ({data?.incompleteTeams.length ?? 0})
        </TabButton>
        <TabButton active={tab === 'audit'} onClick={() => setTab('audit')}>
          <History size={14} aria-hidden />
          Audit History
        </TabButton>
      </div>
      <Button
        size="sm"
        onClick={() => {
          setCtSessionId(data?.facets.sessions[0]?.id ?? '');
          setCtMentorId(data?.facets.mentors[0]?.id ?? '');
          setCtName('');
          setCtStudentIds([]);
          setCtError('');
          setCreateTeamOpen(true);
        }}
      >
        <Plus size={14} aria-hidden />
        Form Draft Team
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
            {Array.from(new Set(['CO', 'IT', 'EJ', ...(data?.facets.departments ?? [])])).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>
          <Select aria-label="Filter by division" value={division} onChange={(e) => setDivision(e.target.value)}>
            <option value="">All divisions</option>
            {Array.from(new Set(['A', 'B', 'C', ...(data?.facets.divisions ?? [])])).map((dv) => (
              <option key={dv} value={dv}>
                Division {dv}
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
              <option value="disbanded">Disbanded</option>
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
                      {t.department}
                      {t.division ? ` · Div ${t.division}` : ''} · {t.sessionLabel}
                    </td>
                    <td className="px-4 py-3 text-[var(--text-ink)]">{t.leaderName ?? 'Unassigned'}</td>
                    <td className="px-4 py-3 tabular-nums">
                      {t.activeMemberCount} / {t.maxSize}
                    </td>
                    <td className="px-4 py-3">
                      {t.state === 'disbanded' ? (
                        <Badge tone="neutral">Disbanded</Badge>
                      ) : t.isIncomplete ? (
                        <Badge tone="danger">Incomplete (&lt; 2)</Badge>
                      ) : t.state === 'approved' ? (
                        <Badge tone="success">Finalized</Badge>
                      ) : (
                        <Badge tone="accent">Forming</Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button variant="secondary" size="sm" onClick={() => setSelectedTeam(t)}>
                          <Eye size={14} aria-hidden />
                          View
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setReassignTeam(t);
                            setRmMentorId('');
                            setRmReason('');
                            setRmError('');
                          }}
                        >
                          <RefreshCw size={14} aria-hidden />
                          Reassign
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setHistoryTeam(t);
                            setMentorHistory([]);
                            void api.adminTeamMentorHistory(t.id).then(setMentorHistory).catch(() => {});
                          }}
                        >
                          <History size={14} aria-hidden />
                        </Button>
                      </div>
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

      {tab === 'workload' && (
        <div className="space-y-4">
          <Card className="flex flex-wrap gap-3">
            <Select
              aria-label="Filter by assignment status"
              value={wlAssignFilter}
              onChange={(e) => setWlAssignFilter(e.target.value)}
              className="w-auto"
            >
              <option value="">All mentors</option>
              <option value="assigned">Has assigned teams</option>
              <option value="unassigned">Unassigned</option>
            </Select>
            <Select
              aria-label="Filter by pending reviews"
              value={wlPendingFilter}
              onChange={(e) => setWlPendingFilter(e.target.value)}
              className="w-auto"
            >
              <option value="">All review states</option>
              <option value="has_pending">Has pending reviews</option>
              <option value="none">No pending reviews</option>
            </Select>
          </Card>

          {workloadError ? (
            <ErrorState message={workloadError} onRetry={() => loadWorkload()} />
          ) : workloadLoading ? (
            <LoadingState label="Loading mentor workload..." />
          ) : workloadData.length === 0 ? (
            <EmptyState title="No mentors match filters" description="Try clearing search or workload filters." />
          ) : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-warm)] bg-[var(--bg-canvas)] text-xs text-[var(--text-muted)]">
                  <tr>
                    <th className="px-4 py-3">Mentor</th>
                    <th className="px-4 py-3">Department &amp; Specialization</th>
                    <th className="px-4 py-3">Assigned Teams</th>
                    <th className="px-4 py-3">Students</th>
                    <th className="px-4 py-3">Pending Reviews</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-warm)]">
                  {workloadData.map((m) => (
                    <tr key={m.id}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[var(--text-ink)]">{m.fullName}</div>
                        <div className="text-xs text-[var(--text-muted)]">{m.email}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div>{m.department ?? 'Institutional'}</div>
                        <div className="text-[var(--text-muted)]">{m.specialization || m.designation || '—'}</div>
                      </td>
                      <td className="px-4 py-3 tabular-nums">{m.assignedTeamsCount}</td>
                      <td className="px-4 py-3 tabular-nums">{m.assignedStudentsCount}</td>
                      <td className="px-4 py-3 text-xs">
                        <Badge tone={m.totalPending > 0 ? 'accent' : 'success'}>
                          {m.totalPending} pending
                        </Badge>
                        {m.totalPending > 0 && (
                          <div className="mt-1 text-[var(--text-muted)]">
                            Proj: {m.pending.projectProposals + m.pending.projectModifications} · Tasks: {m.pending.taskProposals + m.pending.taskCompletions} · Ev: {m.pending.evidenceReviews} · Meet: {m.pending.meetingRequests + m.pending.attendanceCorrections} · Final: {m.pending.finalSubmissions}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      )}

      {tab === 'audit' && (
        <div className="space-y-4">
          <Card className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div className="lg:col-span-2">
              <SearchField
                aria-label="Search audit logs"
                placeholder="Search actor, action, reason, entity..."
                value={auditSearch}
                onChange={(e) => {
                  setAuditSearch(e.target.value);
                  setAuditPage(1);
                }}
              />
            </div>
            <Select
              aria-label="Filter by role"
              value={auditRole}
              onChange={(e) => {
                setAuditRole(e.target.value);
                setAuditPage(1);
              }}
            >
              <option value="">All roles</option>
              <option value="admin">Admin</option>
              <option value="mentor">Mentor</option>
              <option value="student">Student</option>
            </Select>
            <Select
              aria-label="Filter by audit action"
              value={auditAction}
              onChange={(e) => {
                setAuditAction(e.target.value);
                setAuditPage(1);
              }}
            >
              <option value="">All actions</option>
              {(auditData?.facets.actions ?? []).map((act) => (
                <option key={act} value={act}>
                  {act}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Filter by entity type"
              value={auditEntity}
              onChange={(e) => {
                setAuditEntity(e.target.value);
                setAuditPage(1);
              }}
            >
              <option value="">All entities</option>
              {(auditData?.facets.entityTypes ?? []).map((et) => (
                <option key={et} value={et}>
                  {et}
                </option>
              ))}
            </Select>
            <div className="flex items-center justify-end gap-2">
              <a
                href={api.adminAuditExportUrl(
                  new URLSearchParams({
                    ...(auditSearch ? { search: auditSearch } : {}),
                    ...(auditRole ? { role: auditRole } : {}),
                    ...(auditAction ? { action: auditAction } : {}),
                    ...(auditEntity ? { entityType: auditEntity } : {}),
                    ...(auditFrom ? { fromDate: auditFrom } : {}),
                    ...(auditTo ? { toDate: auditTo } : {}),
                  }),
                  'pdf',
                )}
              >
                <Button variant="secondary" size="sm">
                  <Download size={13} aria-hidden /> PDF
                </Button>
              </a>
              <a
                href={api.adminAuditExportUrl(
                  new URLSearchParams({
                    ...(auditSearch ? { search: auditSearch } : {}),
                    ...(auditRole ? { role: auditRole } : {}),
                    ...(auditAction ? { action: auditAction } : {}),
                    ...(auditEntity ? { entityType: auditEntity } : {}),
                    ...(auditFrom ? { fromDate: auditFrom } : {}),
                    ...(auditTo ? { toDate: auditTo } : {}),
                  }),
                  'xlsx',
                )}
              >
                <Button variant="secondary" size="sm">
                  <Download size={13} aria-hidden /> Excel
                </Button>
              </a>
            </div>
            <div className="flex items-center gap-2 lg:col-span-3">
              <Input type="date" aria-label="From date" value={auditFrom} onChange={(e) => { setAuditFrom(e.target.value); setAuditPage(1); }} />
              <span className="text-xs text-[var(--text-muted)]">to</span>
              <Input type="date" aria-label="To date" value={auditTo} onChange={(e) => { setAuditTo(e.target.value); setAuditPage(1); }} />
            </div>
            <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] lg:col-span-3">
              <ShieldCheck size={14} aria-hidden />
              Append-only audit trail ({auditData?.total ?? 0} records)
            </div>
          </Card>

          {auditError ? (
            <ErrorState message={auditError} onRetry={() => loadAudit()} />
          ) : auditLoading && !auditData ? (
            <LoadingState label="Loading audit history..." />
          ) : !auditData || auditData.items.length === 0 ? (
            <EmptyState title="No audit events found" description="Try clearing your audit search or filters." />
          ) : (
            <>
              <Card className="divide-y divide-[var(--border-warm)] p-0">
                {auditData.items.map((ev) => (
                  <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-xs">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="accent">{ev.action}</Badge>
                        <span className="font-semibold text-[var(--text-ink)]">
                          {ev.actorName ?? 'System'} {ev.actorRole ? `(${ev.actorRole})` : ''}
                        </span>
                        {ev.entityType && <span className="text-[var(--text-muted)]">· {ev.entityType}</span>}
                        {ev.targetName && <span className="text-[var(--text-muted)]">→ {ev.targetName}</span>}
                      </div>
                      {ev.reason && <p className="text-[var(--text-muted)]">Reason: {ev.reason}</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[var(--text-muted)]">{new Date(ev.createdAt).toLocaleString()}</span>
                      <Button variant="secondary" size="sm" onClick={() => setSelectedAudit(ev)}>
                        Details
                      </Button>
                    </div>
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
            size="lg"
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

      {tab === 'final_submissions' && (
        <div className="space-y-4">
          {finalSubData?.stats && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
              {[
                ['Approved Projects', finalSubData.stats.totalProjects],
                ['Not Started', finalSubData.stats.notStarted],
                ['Draft', finalSubData.stats.draft],
                ['Pending Review', finalSubData.stats.submitted],
                ['Corrections', finalSubData.stats.corrections],
                ['Approved', finalSubData.stats.approved],
              ].map(([label, val]) => (
                <Card key={String(label)} className="px-3 py-2.5">
                  <p className="text-[11px] text-[var(--text-muted)]">{label}</p>
                  <p className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text-ink)]">{val}</p>
                </Card>
              ))}
            </div>
          )}

          {finalSubError ? (
            <ErrorState message={finalSubError} onRetry={() => loadFinalSubmissions()} />
          ) : finalSubLoading && !finalSubData ? (
            <LoadingState label="Loading final submissions..." />
          ) : !finalSubData || finalSubData.items.length === 0 ? (
            <EmptyState
              title="No final submissions found"
              description="Approved projects and their final submission status appear here for read-only oversight."
            />
          ) : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-warm)] bg-[var(--bg-canvas)] text-xs text-[var(--text-muted)]">
                  <tr>
                    <th className="px-4 py-3">Project &amp; Team</th>
                    <th className="px-4 py-3">Mentor</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Versions</th>
                    <th className="px-4 py-3 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-warm)]">
                  {finalSubData.items.map((item) => (
                    <tr key={item.projectId}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[var(--text-ink)]">
                          {item.projectCode} · {item.projectTitle}
                        </div>
                        <div className="text-xs text-[var(--text-muted)]">
                          {item.groupNumber ? `${item.groupNumber} · ` : ''}
                          {item.teamName} · {item.department}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--text-muted)]">{item.mentorName ?? 'Unassigned'}</td>
                      <td className="px-4 py-3">
                        <Badge
                          tone={
                            item.state === 'approved'
                              ? 'success'
                              : item.state === 'corrections'
                                ? 'danger'
                                : item.state === 'submitted'
                                  ? 'accent'
                                  : 'neutral'
                          }
                        >
                          {item.state.replace('_', ' ')}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--text-muted)]">
                        {item.versionCount} version(s)
                        {item.approvedVersionNumber ? ` · Approved v${item.approvedVersionNumber}` : ''}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          to={`/admin/final-submissions/${item.projectId}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-warm)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--bg-canvas)]"
                        >
                          <Eye size={14} aria-hidden /> View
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
                          <Badge
                            tone={
                              m.verificationStatus === 'verified' || m.state === 'completed'
                                ? m.verificationStatus === 'awaiting_verification'
                                  ? 'accent'
                                  : 'success'
                                : m.state === 'cancelled'
                                  ? 'danger'
                                  : 'accent'
                            }
                          >
                            {m.verificationStatus === 'verified'
                              ? 'Verified'
                              : m.verificationStatus === 'awaiting_verification'
                                ? 'Awaiting Verification'
                                : m.state === 'scheduled'
                                  ? 'Confirmed'
                                  : m.state}
                          </Badge>
                          {m.attendancePending && <Badge tone="accent">Pending Attendance</Badge>}
                        </div>
                        {m.completionDescription && (
                          <div className="mt-1 text-xs text-[var(--text-muted)] tabular-nums">
                            {m.verificationProgress.submitted} of {m.verificationProgress.total} summaries
                          </div>
                        )}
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
        size="lg"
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
        size="lg"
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

      {/* Admin-Assisted Draft Team Formation Modal */}
      <Modal
        open={createTeamOpen}
        onClose={() => { if (!actionBusy) setCreateTeamOpen(false); }}
        size="lg"
        title="Form Draft Team (Admin-Assisted)"
        description="Invites 1–4 eligible students with consent. Assigned mentor retains academic approval authority."
      >
        <form
          onSubmit={async (e: FormEvent) => {
            e.preventDefault();
            setCtError('');
            if (!ctSessionId || !ctMentorId || ctName.trim().length < 2 || ctStudentIds.length === 0) {
              setCtError('Select session, mentor, team name (min 2 chars), and 1–4 eligible students.');
              return;
            }
            setActionBusy(true);
            try {
              await api.adminCreateTeam({
                sessionId: ctSessionId,
                mentorId: ctMentorId,
                name: ctName.trim(),
                studentIds: ctStudentIds,
              });
              setActionFlash('Draft team created and invitations sent.');
              setCreateTeamOpen(false);
              loadMonitoring();
            } catch (err) {
              setCtError(messageFor(err));
            } finally {
              setActionBusy(false);
            }
          }}
          className="space-y-4"
        >
          {ctError && <Notice tone="error">{ctError}</Notice>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Academic Session" htmlFor="ct-session" required>
              <Select id="ct-session" value={ctSessionId} onChange={(e) => { setCtSessionId(e.target.value); setCtStudentIds([]); }}>
                <option value="">Select session...</option>
                {(data?.facets.sessions ?? []).map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </Select>
            </Field>
            <Field label="Assigned Mentor" htmlFor="ct-mentor" required>
              <Select id="ct-mentor" value={ctMentorId} onChange={(e) => setCtMentorId(e.target.value)}>
                <option value="">Select mentor...</option>
                {(data?.facets.mentors ?? []).map((m) => (
                  <option key={m.id} value={m.id}>{m.fullName}</option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Team Name" htmlFor="ct-name" required>
            <Input id="ct-name" value={ctName} onChange={(e) => setCtName(e.target.value)} placeholder="e.g., Systems Squad" required />
          </Field>
          <Field label="Eligible Unassigned Students (select 1–4)" required>
            <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-[var(--border-warm)] p-2 text-xs">
              {(data?.unassignedStudents ?? [])
                .filter((st) => !ctSessionId || st.sessionId === ctSessionId)
                .map((st) => {
                  const checked = ctStudentIds.includes(st.id);
                  return (
                    <label key={st.id} className="flex items-center justify-between gap-2 rounded p-1.5 hover:bg-[var(--bg-canvas)]">
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!checked && ctStudentIds.length >= 4}
                          onChange={(e) =>
                            setCtStudentIds((prev) =>
                              e.target.checked ? [...prev, st.id] : prev.filter((id) => id !== st.id),
                            )
                          }
                        />
                        <span className="font-medium text-[var(--text-ink)]">{st.fullName}</span>
                        <span className="text-[var(--text-muted)]">({st.enrollment ?? st.email})</span>
                      </span>
                      <Badge tone="neutral">{st.batch ?? '—'}</Badge>
                    </label>
                  );
                })}
            </div>
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" disabled={actionBusy} onClick={() => setCreateTeamOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={actionBusy}>
              {actionBusy ? 'Creating...' : 'Create & Send Invitations'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Mentor Reassignment Modal */}
      <Modal
        open={reassignTeam !== null}
        onClose={() => { if (!actionBusy) setReassignTeam(null); }}
        size="sm"
        title={`Reassign Mentor — ${reassignTeam?.name ?? ''}`}
        description={`Current mentor: ${reassignTeam?.mentorName ?? ''}`}
      >
        {reassignTeam && (
          <form
            onSubmit={async (e: FormEvent) => {
              e.preventDefault();
              setRmError('');
              if (!rmMentorId || rmReason.trim().length < 3) {
                setRmError('Select a replacement mentor and provide a reason (min 3 chars).');
                return;
              }
              setActionBusy(true);
              try {
                await api.adminReassignMentor(reassignTeam.id, {
                  mentorId: rmMentorId,
                  reason: rmReason.trim(),
                });
                setActionFlash(`Mentor reassigned for ${reassignTeam.name}.`);
                setReassignTeam(null);
                loadMonitoring();
              } catch (err) {
                setRmError(messageFor(err));
              } finally {
                setActionBusy(false);
              }
            }}
            className="space-y-3"
          >
            {rmError && <Notice tone="error">{rmError}</Notice>}
            <Field label="Replacement Mentor" htmlFor="rm-mentor" required>
              <Select id="rm-mentor" value={rmMentorId} onChange={(e) => setRmMentorId(e.target.value)} required>
                <option value="">Select replacement mentor...</option>
                {(data?.facets.mentors ?? [])
                  .filter((m) => m.id !== reassignTeam.mentorId)
                  .map((m) => (
                    <option key={m.id} value={m.id}>{m.fullName}</option>
                  ))}
              </Select>
            </Field>
            <Field label="Reason for Reassignment" htmlFor="rm-reason" required>
              <Input
                id="rm-reason"
                value={rmReason}
                onChange={(e) => setRmReason(e.target.value)}
                minLength={3}
                required
                placeholder="State administrative reason..."
              />
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" disabled={actionBusy} onClick={() => setReassignTeam(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={actionBusy}>
                {actionBusy ? 'Reassigning...' : 'Confirm Reassignment'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Mentor Assignment History Modal */}
      <Modal
        open={historyTeam !== null}
        onClose={() => setHistoryTeam(null)}
        size="lg"
        title={`Mentor Assignment History — ${historyTeam?.name ?? ''}`}
      >
        <div className="space-y-2 text-xs">
          {mentorHistory.length === 0 ? (
            <p className="text-[var(--text-muted)]">No mentor reassignments recorded for this team.</p>
          ) : (
            mentorHistory.map((h) => (
              <div key={h.id} className="rounded-lg border border-[var(--border-warm)] p-3 space-y-1">
                <div className="flex justify-between font-semibold text-[var(--text-ink)]">
                  <span>{h.previousMentorName ? `${h.previousMentorName} → ${h.newMentorName}` : `Assigned: ${h.newMentorName}`}</span>
                  <span className="text-[var(--text-muted)]">{new Date(h.createdAt).toLocaleString()}</span>
                </div>
                <p className="text-[var(--text-muted)]">By {h.assignedByName} · Reason: {h.reason}</p>
              </div>
            ))
          )}
        </div>
      </Modal>

      {/* Audit Event Detail Modal */}
      <Modal
        open={selectedAudit !== null}
        onClose={() => setSelectedAudit(null)}
        size="md"
        title={selectedAudit?.action ?? 'Audit Event'}
      >
        {selectedAudit && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2 rounded-lg bg-[var(--bg-canvas)] p-3">
              <div>
                <p className="text-[var(--text-muted)]">Actor</p>
                <p className="font-semibold">{selectedAudit.actorName ?? 'System'} ({selectedAudit.actorRole ?? '—'})</p>
              </div>
              <div>
                <p className="text-[var(--text-muted)]">Timestamp</p>
                <p className="font-semibold">{new Date(selectedAudit.createdAt).toLocaleString()}</p>
              </div>
              <div>
                <p className="text-[var(--text-muted)]">Entity</p>
                <p className="font-semibold">{selectedAudit.entityType ?? '—'} {selectedAudit.entityId ? `(${selectedAudit.entityId})` : ''}</p>
              </div>
              <div>
                <p className="text-[var(--text-muted)]">Target</p>
                <p className="font-semibold">{selectedAudit.targetName ?? '—'}</p>
              </div>
            </div>
            {selectedAudit.reason && (
              <div>
                <p className="font-semibold text-[var(--text-muted)]">Reason</p>
                <p className="mt-1 text-[var(--text-ink)]">{selectedAudit.reason}</p>
              </div>
            )}
            {selectedAudit.details && (
              <div>
                <p className="font-semibold text-[var(--text-muted)]">Safe Event Metadata</p>
                <pre className="mt-1 overflow-x-auto rounded-lg bg-[var(--bg-canvas)] p-2 text-[11px]">
                  {JSON.stringify(selectedAudit.details, null, 2)}
                </pre>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
