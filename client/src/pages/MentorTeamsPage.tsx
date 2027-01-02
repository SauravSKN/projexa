import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Crown,
  Download,
  Eye,
  History,
  Pencil,
  RefreshCw,
  ShieldCheck,
  UserMinus,
  UserPlus,
  UsersRound,
  XCircle,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  RESPONSIBILITY_TAGS,
  type MentorTeamDetail,
  type MentorTeamMonitoringDetail,
  type TeamMemberItem,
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
  WeightedCompositionBar,
} from '../components/ui';
import {
  ProgressBreakdownModal,
  ProgressRing,
  type ProgressBreakdownSpec,
} from '../components/ProgressRing';
import { api, messageFor } from '../services/api';

const WILLINGNESS_DISPLAY: Record<string, { label: string; tone: 'success' | 'accent' | 'neutral' }> = {
  yes: { label: 'Wants to lead (Yes)', tone: 'accent' },
  no: { label: 'Prefers member (No)', tone: 'neutral' },
  maybe: { label: 'Open to leading (Maybe)', tone: 'success' },
};

export function MentorTeamsPage() {
  const [teams, setTeams] = useState<MentorTeamDetail[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Team search & filters
  const [teamSearch, setTeamSearch] = useState('');
  const [projectStatusFilter, setProjectStatusFilter] = useState('');
  const [pendingFilter, setPendingFilter] = useState<'all' | 'pending' | 'none'>('all');
  const [finalSubFilter, setFinalSubFilter] = useState('');

  // Team Details monitoring modal
  const [detailTeamId, setDetailTeamId] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<MentorTeamMonitoringDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [progressBreakdown, setProgressBreakdown] = useState<ProgressBreakdownSpec | null>(null);
  const [flash, setFlash] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);

  // Responsibility modal state
  const [editingMember, setEditingMember] = useState<{ team: MentorTeamDetail; member: TeamMemberItem } | null>(null);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [modalError, setModalError] = useState('');

  // Removal confirmation modal state
  const [removingMember, setRemovingMember] = useState<{ team: MentorTeamDetail; member: TeamMemberItem } | null>(null);
  const [removalReason, setRemovalReason] = useState('');
  const [removeError, setRemoveError] = useState('');

  // Rename team modal state
  const [renamingTeam, setRenamingTeam] = useState<MentorTeamDetail | null>(null);
  const [nextTeamName, setNextTeamName] = useState('');
  const [renameError, setRenameError] = useState('');

  // Request rejection modal state
  const [rejectingRequest, setRejectingRequest] = useState<{ teamId: string; requestId: string; studentName: string } | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState('');

  const loadTeams = useCallback((signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    api
      .mentorTeams(signal)
      .then((res) => {
        if (!signal?.aborted) setTeams(res);
      })
      .catch((err) => {
        if (!signal?.aborted) setError(messageFor(err));
      })
      .finally(() => {
        if (!signal?.aborted) setLoading(false);
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadTeams(controller.signal);
    return () => controller.abort();
  }, [loadTeams, revision]);

  async function runAction(fn: () => Promise<unknown>, successMessage: string) {
    setBusy(true);
    setError('');
    setFlash('');
    try {
      await fn();
      setFlash(successMessage);
      setRevision((r) => r + 1);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  function openResponsibilitiesModal(team: MentorTeamDetail, member: TeamMemberItem) {
    setEditingMember({ team, member });
    setSelectedTags(member.assignedResponsibilities);
    setModalError('');
  }

  async function handleSaveResponsibilities(e: FormEvent) {
    e.preventDefault();
    if (!editingMember) return;
    setBusy(true);
    setModalError('');
    try {
      await api.mentorAssignResponsibilities(
        editingMember.team.id,
        editingMember.member.studentId,
        selectedTags,
      );
      setFlash(`Assigned responsibilities to ${editingMember.member.fullName}.`);
      setEditingMember(null);
      setRevision((r) => r + 1);
    } catch (err) {
      setModalError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  function openRemoveModal(team: MentorTeamDetail, member: TeamMemberItem) {
    setRemovingMember({ team, member });
    setRemovalReason('');
    setRemoveError('');
  }

  async function handleConfirmRemove(e: FormEvent) {
    e.preventDefault();
    if (!removingMember) return;
    const trimmed = removalReason.trim();
    if (trimmed.length < 5) {
      setRemoveError('Please enter a removal reason (at least 5 characters).');
      return;
    }
    setBusy(true);
    setRemoveError('');
    try {
      await api.mentorRemoveMember(removingMember.team.id, removingMember.member.studentId, trimmed);
      setFlash(`Removed ${removingMember.member.fullName} from ${removingMember.team.name}.`);
      setRemovingMember(null);
      setRemovalReason('');
      setRevision((r) => r + 1);
    } catch (err) {
      setRemoveError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  function openRenameModal(team: MentorTeamDetail) {
    setRenamingTeam(team);
    setNextTeamName(team.name);
    setRenameError('');
  }

  async function handleConfirmRename(e: FormEvent) {
    e.preventDefault();
    if (!renamingTeam) return;
    const trimmed = nextTeamName.trim();
    if (trimmed.length < 2) {
      setRenameError('Team name must be at least 2 characters.');
      return;
    }
    setBusy(true);
    setRenameError('');
    try {
      await api.mentorRenameTeam(renamingTeam.id, trimmed);
      setFlash(`Renamed team to "${trimmed}".`);
      setRenamingTeam(null);
      setRevision((r) => r + 1);
    } catch (err) {
      setRenameError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmRejectRequest(e: FormEvent) {
    e.preventDefault();
    if (!rejectingRequest) return;
    setBusy(true);
    setRejectError('');
    try {
      await api.mentorDecideTeamRequest(
        rejectingRequest.teamId,
        rejectingRequest.requestId,
        'rejected',
        rejectReason.trim() || undefined,
      );
      setFlash(`Rejected request from ${rejectingRequest.studentName}.`);
      setRejectingRequest(null);
      setRejectReason('');
      setRevision((r) => r + 1);
    } catch (err) {
      setRejectError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  if (loading && !teams) return <LoadingState label="Loading Mentor Teams..." />;
  if (error && !teams) return <ErrorState message={error} onRetry={() => setRevision((r) => r + 1)} />;

  const matchesFilters = (t: MentorTeamDetail) => {
    const q = teamSearch.trim().toLowerCase();
    const mon = t.monitoring;
    if (q) {
      const hitName = t.name.toLowerCase().includes(q) || (t.groupNumber ?? '').toLowerCase().includes(q);
      const hitProj = (mon?.projectTitle ?? '').toLowerCase().includes(q);
      if (!hitName && !hitProj) return false;
    }
    if (projectStatusFilter && (mon?.projectStatus ?? 'not_started') !== projectStatusFilter) return false;
    if (pendingFilter === 'pending' && (mon?.pendingReviewCount ?? 0) === 0) return false;
    if (pendingFilter === 'none' && (mon?.pendingReviewCount ?? 0) > 0) return false;
    if (finalSubFilter && (mon?.finalSubmissionStatus ?? 'not_started') !== finalSubFilter) return false;
    return true;
  };

  const openTeamDetails = (teamId: string) => {
    setDetailTeamId(teamId);
    setDetailData(null);
    setDetailError('');
    setDetailLoading(true);
    api
      .getMentorTeamMonitoring(teamId)
      .then((res) => setDetailData(res))
      .catch((err) => setDetailError(messageFor(err)))
      .finally(() => setDetailLoading(false));
  };

  const filteredTeams = (teams ?? []).filter(matchesFilters);
  const draftTeams = filteredTeams.filter((t) => t.state === 'forming');
  const finalizedTeams = filteredTeams.filter((t) => t.state === 'approved');
  const hasFilters = Boolean(teamSearch || projectStatusFilter || pendingFilter !== 'all' || finalSubFilter);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[var(--text-ink)]">Teams & Proposals</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Manage draft team invitations, review student preferences, appoint leaders, assign responsibilities, and finalize teams.
          </p>
        </div>
        <Link to="/mentor/students">
          <Button>
            <UserPlus size={16} aria-hidden />
            Browse Student Directory
          </Button>
        </Link>
      </div>

      {flash && <Notice tone="success">{flash}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      {/* Team Search & Monitoring Filters */}
      <Card className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <SearchField
            value={teamSearch}
            onChange={(e) => setTeamSearch(e.target.value)}
            placeholder="Search by team name, group #, or project title..."
            aria-label="Search teams"
          />
        </div>
        <Select
          aria-label="Filter by project status"
          value={projectStatusFilter}
          onChange={(e) => setProjectStatusFilter(e.target.value)}
        >
          <option value="">All project statuses</option>
          <option value="not_started">Not started</option>
          <option value="draft">Draft</option>
          <option value="awaiting_review">Awaiting review</option>
          <option value="corrections">Corrections</option>
          <option value="approved">Approved</option>
        </Select>
        <Select
          aria-label="Filter by pending reviews"
          value={pendingFilter}
          onChange={(e) => setPendingFilter(e.target.value as 'all' | 'pending' | 'none')}
        >
          <option value="all">All pending states</option>
          <option value="pending">Has pending reviews</option>
          <option value="none">No pending reviews</option>
        </Select>
        <div className="flex items-center gap-2">
          <Select
            aria-label="Filter by final submission status"
            value={finalSubFilter}
            onChange={(e) => setFinalSubFilter(e.target.value)}
          >
            <option value="">All final submissions</option>
            <option value="not_started">Not started</option>
            <option value="draft">Draft</option>
            <option value="submitted">Submitted</option>
            <option value="corrections">Corrections</option>
            <option value="approved">Approved</option>
          </Select>
          {hasFilters && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setTeamSearch('');
                setProjectStatusFilter('');
                setPendingFilter('all');
                setFinalSubFilter('');
              }}
            >
              Reset
            </Button>
          )}
        </div>
      </Card>

      {/* Draft Teams (In Formation) */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-[var(--text-ink)]">In Formation ({draftTeams.length})</h2>
        </div>

        {draftTeams.length === 0 ? (
          <EmptyState
            title="No draft teams in formation"
            description="Select eligible students in the Student Directory to form a draft team and send invitations."
            action={
              <Link to="/mentor/students">
                <Button size="sm">Open Student Directory</Button>
              </Link>
            }
          />
        ) : (
          <div className="space-y-4">
            {draftTeams.map((team) => (
              <Card key={team.id} className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-warm)] pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-bold text-[var(--text-ink)]">{team.name}</h3>
                      <Badge tone="accent">Forming</Badge>
                      <Badge tone="neutral">{team.readiness.acceptedCount} / 4 accepted</Badge>
                      <Badge tone="neutral">{team.readiness.availableSlots} open slots</Badge>
                    </div>
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      {team.sessionLabel} · {team.department}
                      {team.division ? ` · Div ${team.division}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => openRenameModal(team)}>
                      <Pencil size={14} aria-hidden />
                      Rename
                    </Button>
                    {team.readiness.availableSlots > 0 && (
                      <Link to={`/mentor/students?teamId=${team.id}`}>
                        <Button variant="secondary" size="sm" disabled={busy}>
                          <UserPlus size={14} aria-hidden />
                          Add Student
                        </Button>
                      </Link>
                    )}
                    <Button
                      disabled={busy || !team.readiness.canFinalize}
                      onClick={() =>
                        void runAction(
                          () => api.mentorFinalizeTeam(team.id),
                          `${team.name} finalized successfully.`,
                        )
                      }
                    >
                      <CheckCircle2 size={16} aria-hidden />
                      Finalize Team
                    </Button>
                  </div>
                </div>

                {!team.readiness.canFinalize && (
                  <Notice tone="info">
                    <span className="text-xs">
                      Finalization requirements: {team.readiness.blockers.join(' ')}
                    </span>
                  </Notice>
                )}

                {/* Accepted Students & Role Allocation */}
                <div className="space-y-2">
                  <h4 className="text-sm font-semibold text-[var(--text-ink)]">
                    Accepted Students & Preferences ({team.members.length})
                  </h4>
                  {team.members.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)]">No students have accepted yet.</p>
                  ) : (
                    <div className="divide-y divide-[var(--border-warm)] rounded-lg border border-[var(--border-warm)]">
                      {team.members.map((m) => {
                        const wMeta = m.leadershipWillingness ? WILLINGNESS_DISPLAY[m.leadershipWillingness] : null;
                        return (
                          <div key={m.studentId} className="flex flex-wrap items-start justify-between gap-3 p-3.5 text-sm">
                            <div className="space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-[var(--text-ink)]">{m.fullName}</span>
                                {m.isLeader && (
                                  <Badge tone="accent" className="gap-1">
                                    <Crown size={12} aria-hidden />
                                    Appointed Leader
                                  </Badge>
                                )}
                                {wMeta && <Badge tone={wMeta.tone}>{wMeta.label}</Badge>}
                              </div>
                              <p className="text-xs text-[var(--text-muted)]">
                                {m.enrollment ?? m.email}
                                {m.rollNumber ? ` · ${m.rollNumber}` : ''}
                              </p>
                              <div className="flex flex-wrap gap-1.5 text-xs">
                                <span className="text-[var(--text-muted)]">Preferred:</span>
                                {m.preferredResponsibilities.length > 0 ? (
                                  m.preferredResponsibilities.map((r) => <Badge key={r} tone="neutral">{r}</Badge>)
                                ) : (
                                  <span className="text-[var(--text-muted)]">None</span>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-1.5 text-xs">
                                <span className="text-[var(--text-muted)]">Assigned:</span>
                                {m.assignedResponsibilities.length > 0 ? (
                                  m.assignedResponsibilities.map((r) => <Badge key={r} tone="success">{r}</Badge>)
                                ) : (
                                  <span className="text-[var(--text-muted)]">Not assigned</span>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap gap-2">
                              {!m.isLeader && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() =>
                                    void runAction(
                                      () => api.mentorAppointLeader(team.id, m.studentId),
                                      `${m.fullName} appointed as Team Leader.`,
                                    )
                                  }
                                >
                                  <Crown size={14} aria-hidden />
                                  Appoint Leader
                                </Button>
                              )}
                              <Button
                                variant="secondary"
                                size="sm"
                                disabled={busy}
                                onClick={() => openResponsibilitiesModal(team, m)}
                              >
                                Assign Responsibilities
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busy || m.isLeader}
                                title={
                                  m.isLeader
                                    ? 'Appoint another leader before removing the current leader'
                                    : 'Remove student from team'
                                }
                                onClick={() => openRemoveModal(team, m)}
                              >
                                <UserMinus size={14} aria-hidden />
                                Remove
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Pending / Declined / Other Invitations */}
                <div className="space-y-2">
                  <h4 className="text-sm font-semibold text-[var(--text-ink)]">
                    Invitations ({team.invitations.length})
                  </h4>
                  <div className="divide-y divide-[var(--border-warm)] rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] text-xs">
                    {team.invitations.map((inv) => (
                      <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                        <div>
                          <span className="font-medium text-[var(--text-ink)]">{inv.studentName}</span>
                          <span className="ml-2 text-[var(--text-muted)]">{inv.enrollment ?? inv.studentEmail}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge tone={inv.state === 'accepted' ? 'success' : inv.state === 'declined' ? 'danger' : 'accent'}>
                            {inv.state}
                          </Badge>
                          {inv.state === 'pending' && (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busy}
                                onClick={() =>
                                  void runAction(
                                    () => api.mentorManageInvitation(team.id, inv.studentId, 'remind'),
                                    `Sent reminder to ${inv.studentName}.`,
                                  )
                                }
                              >
                                <BellRing size={14} aria-hidden />
                                Remind
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busy}
                                onClick={() =>
                                  void runAction(
                                    () => api.mentorManageInvitation(team.id, inv.studentId, 'cancel'),
                                    `Cancelled invitation for ${inv.studentName}.`,
                                  )
                                }
                              >
                                <XCircle size={14} aria-hidden />
                                Cancel
                              </Button>
                            </>
                          )}
                          {['declined', 'cancelled', 'expired'].includes(inv.state) && (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busy}
                              onClick={() =>
                                void runAction(
                                  () => api.mentorManageInvitation(team.id, inv.studentId, 'resend'),
                                  `Re-sent invitation to ${inv.studentName}.`,
                                )
                              }
                            >
                              <RefreshCw size={14} aria-hidden />
                              Resend
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                {team.requests.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-sm font-semibold text-[var(--text-ink)]">
                      Student Requests ({team.requests.length})
                    </h4>
                    <div className="divide-y divide-[var(--border-warm)] rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] text-xs">
                      {team.requests.map((reqItem) => (
                        <div key={reqItem.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-[var(--text-ink)]">{reqItem.studentName}</span>
                              <Badge tone="accent">
                                {reqItem.requestType === 'leave_team' ? 'Leave Team' : 'Responsibility Change'}
                              </Badge>
                              <Badge
                                tone={
                                  reqItem.status === 'approved'
                                    ? 'success'
                                    : reqItem.status === 'rejected'
                                      ? 'danger'
                                      : 'neutral'
                                }
                              >
                                {reqItem.status}
                              </Badge>
                            </div>
                            <p className="text-[var(--text-muted)]">Reason: {reqItem.reason}</p>
                            {reqItem.requestType === 'responsibility_change' && (
                              <p className="text-[var(--text-muted)]">
                                Requested: {reqItem.requestedResponsibilities.join(', ') || 'None'}
                              </p>
                            )}
                          </div>
                          {reqItem.status === 'pending' && (
                            <div className="flex items-center gap-2">
                              <Button
                                size="sm"
                                disabled={busy}
                                onClick={() =>
                                  void runAction(
                                    () => api.mentorDecideTeamRequest(team.id, reqItem.id, 'approved'),
                                    `Approved ${reqItem.requestType === 'leave_team' ? 'leave' : 'responsibility'} request from ${reqItem.studentName}.`,
                                  )
                                }
                              >
                                Approve
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                disabled={busy}
                                onClick={() => {
                                  setRejectingRequest({
                                    teamId: team.id,
                                    requestId: reqItem.id,
                                    studentName: reqItem.studentName,
                                  });
                                  setRejectReason('');
                                  setRejectError('');
                                }}
                              >
                                Reject
                              </Button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {team.membershipHistory.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-ink)]">
                      <History size={14} aria-hidden />
                      Membership History ({team.membershipHistory.length})
                    </h4>
                    <div className="divide-y divide-[var(--border-warm)] rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] text-xs">
                      {team.membershipHistory.map((hist) => (
                        <div key={hist.id} className="space-y-0.5 px-3 py-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--text-ink)]">
                              {hist.fullName} {hist.enrollment ? `(${hist.enrollment})` : ''}
                            </span>
                            <span className="text-[var(--text-muted)]">
                              Joined {new Date(hist.joinedAt).toLocaleDateString()} · Ended{' '}
                              {new Date(hist.endedAt).toLocaleDateString()}
                            </span>
                          </div>
                          {hist.endedReason && (
                            <p className="text-[var(--text-muted)]">
                              Reason: {hist.endedReason}
                              {hist.removedByName ? ` · By ${hist.removedByName}` : ''}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Finalized Teams */}
      <section className="space-y-4">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-[var(--text-ink)]">
          <UsersRound size={18} aria-hidden className="text-[var(--accent-primary)]" />
          Finalized Teams ({finalizedTeams.length})
        </h2>

        {finalizedTeams.length === 0 ? (
          <Card className="text-sm text-[var(--text-muted)]">No finalized teams yet.</Card>
        ) : (
          <div className="space-y-4">
            {finalizedTeams.map((team) => (
              <Card key={team.id} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-warm)] pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-bold text-[var(--text-ink)]">{team.name}</h3>
                      {team.groupNumber && <Badge tone="accent">{team.groupNumber}</Badge>}
                      <Badge tone="success">Finalized</Badge>
                      {team.readiness.isIncomplete && (
                        <Badge tone="danger" className="gap-1">
                          <AlertTriangle size={12} aria-hidden />
                          Incomplete (&lt; 2)
                        </Badge>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      {team.sessionLabel} · {team.members.length} / 4 active · {team.readiness.availableSlots} open slot
                      {team.readiness.availableSlots === 1 ? '' : 's'}
                    </p>
                    {team.monitoring && (
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-medium text-[var(--text-ink)]">
                          Project: {team.monitoring.projectTitle || 'Not started'}
                        </span>
                        <Badge tone={team.monitoring.projectStatus === 'approved' ? 'success' : 'neutral'}>
                          Project: {team.monitoring.projectStatus}
                        </Badge>
                        <Badge tone={team.monitoring.overallProgress != null ? 'accent' : 'neutral'}>
                          Progress: {team.monitoring.overallProgress != null ? `${team.monitoring.overallProgress}%` : 'N/A'}
                        </Badge>
                        <Badge tone={team.monitoring.pendingReviewCount > 0 ? 'accent' : 'success'}>
                          {team.monitoring.pendingReviewCount} pending reviews
                        </Badge>
                        <Badge tone={team.monitoring.finalSubmissionStatus === 'approved' ? 'success' : 'neutral'}>
                          Final: {team.monitoring.finalSubmissionStatus}
                        </Badge>
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="secondary" size="sm" onClick={() => openTeamDetails(team.id)}>
                      <Eye size={14} aria-hidden />
                      View Team Details
                    </Button>
                    <Button variant="secondary" size="sm" disabled={busy} onClick={() => openRenameModal(team)}>
                      <Pencil size={14} aria-hidden />
                      Rename
                    </Button>
                    {team.readiness.availableSlots > 0 && (
                      <Link to={`/mentor/students?teamId=${team.id}`}>
                        <Button variant="secondary" size="sm" disabled={busy}>
                          <UserPlus size={14} aria-hidden />
                          Add Student
                        </Button>
                      </Link>
                    )}
                  </div>
                </div>

                {team.readiness.isIncomplete && (
                  <Notice tone="error">
                    <div className="text-xs">
                      <p className="font-semibold">Team below minimum size</p>
                      <p>
                        This team currently has fewer than 2 active members. Invite a replacement student to restore
                        valid team readiness.
                      </p>
                    </div>
                  </Notice>
                )}

                <div className="divide-y divide-[var(--border-warm)] rounded-lg border border-[var(--border-warm)]">
                  {team.members.map((m) => (
                    <div key={m.studentId} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-[var(--text-ink)]">{m.fullName}</span>
                          {m.isLeader ? (
                            <Badge tone="accent" className="gap-1">
                              <Crown size={12} aria-hidden />
                              Leader
                            </Badge>
                          ) : (
                            <Badge tone="neutral">Member</Badge>
                          )}
                        </div>
                        <p className="text-xs text-[var(--text-muted)]">
                          {m.enrollment ?? m.email}
                          {m.rollNumber ? ` · ${m.rollNumber}` : ''}
                        </p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {m.assignedResponsibilities.length > 0 ? (
                            m.assignedResponsibilities.map((r) => (
                              <Badge key={r} tone="success">{r}</Badge>
                            ))
                          ) : (
                            <span className="text-xs text-[var(--text-muted)]">No responsibilities assigned</span>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {!m.isLeader && (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void runAction(
                                () => api.mentorAppointLeader(team.id, m.studentId),
                                `${m.fullName} appointed as Team Leader.`,
                              )
                            }
                          >
                            Set Leader
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busy}
                          onClick={() => openResponsibilitiesModal(team, m)}
                        >
                          Edit Responsibilities
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy || m.isLeader}
                          title={
                            m.isLeader
                              ? 'Appoint another leader before removing the current leader'
                              : 'Remove student from team'
                          }
                          onClick={() => openRemoveModal(team, m)}
                        >
                          <UserMinus size={14} aria-hidden />
                          Remove
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>

                {team.invitations.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-sm font-semibold text-[var(--text-ink)]">
                      Invitations ({team.invitations.length})
                    </h4>
                    <div className="divide-y divide-[var(--border-warm)] rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] text-xs">
                      {team.invitations.map((inv) => (
                        <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                          <div>
                            <span className="font-medium text-[var(--text-ink)]">{inv.studentName}</span>
                            <span className="ml-2 text-[var(--text-muted)]">{inv.enrollment ?? inv.studentEmail}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge tone={inv.state === 'accepted' ? 'success' : inv.state === 'declined' ? 'danger' : 'accent'}>
                              {inv.state}
                            </Badge>
                            {inv.state === 'pending' && (
                              <>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() =>
                                    void runAction(
                                      () => api.mentorManageInvitation(team.id, inv.studentId, 'remind'),
                                      `Sent reminder to ${inv.studentName}.`,
                                    )
                                  }
                                >
                                  <BellRing size={14} aria-hidden />
                                  Remind
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() =>
                                    void runAction(
                                      () => api.mentorManageInvitation(team.id, inv.studentId, 'cancel'),
                                      `Cancelled invitation for ${inv.studentName}.`,
                                    )
                                  }
                                >
                                  <XCircle size={14} aria-hidden />
                                  Cancel
                                </Button>
                              </>
                            )}
                            {['declined', 'cancelled', 'expired'].includes(inv.state) && (
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busy}
                                onClick={() =>
                                  void runAction(
                                    () => api.mentorManageInvitation(team.id, inv.studentId, 'resend'),
                                    `Re-sent invitation to ${inv.studentName}.`,
                                  )
                                }
                              >
                                <RefreshCw size={14} aria-hidden />
                                Resend
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {team.requests.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-sm font-semibold text-[var(--text-ink)]">
                      Student Requests ({team.requests.length})
                    </h4>
                    <div className="divide-y divide-[var(--border-warm)] rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] text-xs">
                      {team.requests.map((reqItem) => (
                        <div key={reqItem.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-[var(--text-ink)]">{reqItem.studentName}</span>
                              <Badge tone="accent">
                                {reqItem.requestType === 'leave_team' ? 'Leave Team' : 'Responsibility Change'}
                              </Badge>
                              <Badge
                                tone={
                                  reqItem.status === 'approved'
                                    ? 'success'
                                    : reqItem.status === 'rejected'
                                      ? 'danger'
                                      : 'neutral'
                                }
                              >
                                {reqItem.status}
                              </Badge>
                            </div>
                            <p className="text-[var(--text-muted)]">Reason: {reqItem.reason}</p>
                            {reqItem.requestType === 'responsibility_change' && (
                              <p className="text-[var(--text-muted)]">
                                Requested: {reqItem.requestedResponsibilities.join(', ') || 'None'}
                              </p>
                            )}
                          </div>
                          {reqItem.status === 'pending' && (
                            <div className="flex items-center gap-2">
                              <Button
                                size="sm"
                                disabled={busy}
                                onClick={() =>
                                  void runAction(
                                    () => api.mentorDecideTeamRequest(team.id, reqItem.id, 'approved'),
                                    `Approved ${reqItem.requestType === 'leave_team' ? 'leave' : 'responsibility'} request from ${reqItem.studentName}.`,
                                  )
                                }
                              >
                                Approve
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                disabled={busy}
                                onClick={() => {
                                  setRejectingRequest({
                                    teamId: team.id,
                                    requestId: reqItem.id,
                                    studentName: reqItem.studentName,
                                  });
                                  setRejectReason('');
                                  setRejectError('');
                                }}
                              >
                                Reject
                              </Button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {team.membershipHistory.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-ink)]">
                      <History size={14} aria-hidden />
                      Membership History ({team.membershipHistory.length})
                    </h4>
                    <div className="divide-y divide-[var(--border-warm)] rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] text-xs">
                      {team.membershipHistory.map((hist) => (
                        <div key={hist.id} className="space-y-0.5 px-3 py-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--text-ink)]">
                              {hist.fullName} {hist.enrollment ? `(${hist.enrollment})` : ''}
                            </span>
                            <span className="text-[var(--text-muted)]">
                              Joined {new Date(hist.joinedAt).toLocaleDateString()} · Ended{' '}
                              {new Date(hist.endedAt).toLocaleDateString()}
                            </span>
                          </div>
                          {hist.endedReason && (
                            <p className="text-[var(--text-muted)]">
                              Reason: {hist.endedReason}
                              {hist.removedByName ? ` · By ${hist.removedByName}` : ''}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Assign Responsibilities Modal */}
      <Modal
        open={editingMember !== null}
        onClose={() => { if (!busy) setEditingMember(null); }}
        title={`Assign responsibilities — ${editingMember?.member.fullName ?? ''}`}
        description="Select one or more project responsibilities for this student."
      >
        {editingMember && (
          <form onSubmit={handleSaveResponsibilities} className="space-y-4">
            {modalError && <Notice tone="error">{modalError}</Notice>}

            <div className="rounded-lg bg-[var(--bg-canvas)] p-3 text-xs">
              <span className="font-semibold text-[var(--text-muted)]">Student preferred: </span>
              {editingMember.member.preferredResponsibilities.length > 0
                ? editingMember.member.preferredResponsibilities.join(', ')
                : 'No specific preference'}
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              {RESPONSIBILITY_TAGS.map((tag) => (
                <label
                  key={tag}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] px-3 py-2 text-xs hover:border-[var(--accent-primary)]"
                >
                  <input
                    type="checkbox"
                    checked={selectedTags.includes(tag)}
                    onChange={() =>
                      setSelectedTags((prev) =>
                        prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
                      )
                    }
                    className="accent-[var(--accent-primary)]"
                  />
                  <span>{tag}</span>
                </label>
              ))}
            </div>

            <Notice tone="info">
              <span className="flex items-center gap-1.5 text-xs">
                <ShieldCheck size={14} aria-hidden />
                Students can view their assigned responsibilities but cannot edit mentor assignments.
              </span>
            </Notice>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setEditingMember(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                {busy ? 'Saving...' : 'Save responsibilities'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Remove Student Confirmation Modal */}
      <Modal
        open={removingMember !== null}
        onClose={() => {
          if (!busy) setRemovingMember(null);
        }}
        size="sm"
        title={`Remove ${removingMember?.member.fullName ?? 'student'}`}
        description={
          removingMember ? `Confirm removal from ${removingMember.team.name} (${removingMember.team.sessionLabel})` : ''
        }
      >
        {removingMember && (
          <form onSubmit={handleConfirmRemove} className="space-y-4">
            {removeError && <Notice tone="error">{removeError}</Notice>}

            <Notice tone="info">
              <div className="text-xs">
                <p className="font-semibold">Consequences of removal</p>
                <p>
                  Removing {removingMember.member.fullName} ends their active membership and team workspace access,
                  deactivates their assigned team responsibilities, and frees their slot for a replacement student.
                  Historical membership records and the student&apos;s personal profile are preserved.
                </p>
              </div>
            </Notice>

            <Field label="Reason for removal" htmlFor="removal-reason" required>
              <Input
                id="removal-reason"
                value={removalReason}
                onChange={(e) => setRemovalReason(e.target.value)}
                placeholder="e.g., Reassigned to another project group"
                minLength={5}
                maxLength={500}
                required
              />
            </Field>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setRemovingMember(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" loading={busy}>
                {busy ? 'Removing...' : 'Confirm Removal'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
      {/* Rename Team Modal */}
      <Modal
        open={renamingTeam !== null}
        onClose={() => {
          if (!busy) setRenamingTeam(null);
        }}
        size="sm"
        title={`Rename ${renamingTeam?.groupNumber ?? renamingTeam?.name ?? 'team'}`}
        description="Update the human-readable display name. Official group identifiers remain unchanged."
      >
        {renamingTeam && (
          <form onSubmit={handleConfirmRename} className="space-y-4">
            {renameError && <Notice tone="error">{renameError}</Notice>}
            <Field label="Team display name" htmlFor="rename-team-input" required>
              <Input
                id="rename-team-input"
                value={nextTeamName}
                onChange={(e) => setNextTeamName(e.target.value)}
                minLength={2}
                maxLength={80}
                required
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setRenamingTeam(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                {busy ? 'Saving...' : 'Save Name'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Reject Student Request Modal */}
      <Modal
        open={rejectingRequest !== null}
        onClose={() => {
          if (!busy) setRejectingRequest(null);
        }}
        size="sm"
        title={`Reject request — ${rejectingRequest?.studentName ?? ''}`}
        description="Optionally provide feedback explaining why this request is rejected."
      >
        {rejectingRequest && (
          <form onSubmit={handleConfirmRejectRequest} className="space-y-4">
            {rejectError && <Notice tone="error">{rejectError}</Notice>}
            <Field label="Decision reason (optional)" htmlFor="reject-request-reason">
              <Input
                id="reject-request-reason"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g., Current role balance must stay intact"
                maxLength={500}
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setRejectingRequest(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" loading={busy}>
                {busy ? 'Rejecting...' : 'Confirm Rejection'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Detailed Team Monitoring & Reports Modal */}
      <Modal
        open={detailTeamId !== null}
        onClose={() => setDetailTeamId(null)}
        size="xl"
        title={detailData ? `${detailData.team.name} — Detailed Monitoring` : 'Team Monitoring Details'}
        description={
          detailData
            ? `${detailData.team.groupNumber ? `${detailData.team.groupNumber} · ` : ''}${detailData.team.sessionLabel} · ${detailData.team.department}`
            : ''
        }
      >
        {detailLoading ? (
          <LoadingState label="Loading team monitoring details..." />
        ) : detailError ? (
          <Notice tone="error">{detailError}</Notice>
        ) : detailData ? (
          <div className="space-y-5 text-sm">
            {/* Project & Quick Links */}
            <div className="rounded-xl border border-[var(--border-warm)] bg-[var(--bg-canvas)] p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Project</p>
                  <p className="font-semibold text-[var(--text-ink)]">
                    {detailData.project?.title || 'No approved project yet'}
                  </p>
                  {detailData.project?.approvedProposal?.domain && (
                    <p className="text-xs text-[var(--text-muted)]">
                      {detailData.project.approvedProposal.domain} · {detailData.project.approvedProposal.technology}
                    </p>
                  )}
                </div>
                <Badge tone={detailData.summary.projectStatus === 'approved' ? 'success' : 'neutral'}>
                  {detailData.summary.projectStatus}
                </Badge>
              </div>
              <div className="flex flex-wrap gap-2 pt-1 text-xs">
                <Link to="/mentor/reviews" className="text-[var(--accent-primary)] hover:underline">Reviews</Link>
                <Link to="/mentor/tasks" className="text-[var(--accent-primary)] hover:underline">Tasks &amp; Evidence</Link>
                <Link to="/mentor/meetings" className="text-[var(--accent-primary)] hover:underline">Meetings &amp; Attendance</Link>
                <Link to="/mentor/progress" className="text-[var(--accent-primary)] hover:underline">Progress Workspace</Link>
                <Link to="/mentor/final-submissions" className="text-[var(--accent-primary)] hover:underline">Final Submissions</Link>
              </div>
            </div>

            {/* Team Progress 40/40/20 */}
            <div className="rounded-2xl border border-[var(--border-warm)] bg-[var(--bg-canvas)]/60 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  {detailData.teamProgress && (
                    <ProgressRing
                      value={
                        detailData.teamProgress.calculationState === 'complete'
                          ? detailData.teamProgress.overallPercent
                          : null
                      }
                      label={`Team Progress: ${detailData.teamProgress.overallPercent != null ? `${detailData.teamProgress.overallPercent}%` : 'N/A'}`}
                      size={62}
                      strokeWidth={18}
                      onClick={() => {
                        const tp = detailData.teamProgress;
                        if (!tp) return;
                        const isComplete = tp.calculationState === 'complete' && tp.overallPercent !== null;
                        setProgressBreakdown({
                          title: `${detailData.team.name} — Team Progress`,
                          subtitle: detailData.project?.title ?? 'Project pending',
                          statusLabel:
                            tp.calculationState === 'complete'
                              ? 'Complete'
                              : tp.calculationState === 'provisional'
                                ? 'Provisional'
                                : 'Unavailable (N/A)',
                          statusTone: tp.calculationState === 'complete' ? 'success' : 'accent',
                          overallValue: isComplete ? tp.overallPercent : null,
                          overallLabel: isComplete
                            ? `${tp.overallPercent}%`
                            : tp.calculationState === 'provisional'
                              ? `${tp.earnedAvailablePoints} / ${tp.assessableWeight} pts`
                              : 'N/A',
                          disclaimer: 'Provisional 40/40/20 model — not an official grade. N/A weights are never redistributed.',
                          rows: [
                            {
                              label: 'Tasks (40%)',
                              value: tp.components.task.percent != null ? `${tp.components.task.percent}%` : 'N/A',
                              sublabel: `${tp.components.task.earned} / ${tp.components.task.possible} pts`,
                              percent: tp.components.task.percent,
                            },
                            {
                              label: 'Evidence (40%)',
                              value: tp.components.evidence.percent != null ? `${tp.components.evidence.percent}%` : 'N/A',
                              sublabel: `${tp.components.evidence.earned} / ${tp.components.evidence.possible} pts`,
                              percent: tp.components.evidence.percent,
                            },
                            {
                              label: 'Attendance (20%)',
                              value: tp.components.attendance.percent != null ? `${tp.components.attendance.percent}%` : 'N/A',
                              sublabel: `${tp.counts.presentMeetings} Present · ${tp.counts.absentMeetings} Absent`,
                              percent: tp.components.attendance.percent,
                            },
                          ],
                          note:
                            tp.missingComponents.length > 0
                              ? `Missing component(s): ${tp.missingComponents.join(', ')}.`
                              : `Calculation version: ${tp.calculationVersion}.`,
                          progressPageHref: '/mentor/progress',
                          progressPageLabel: 'Open Progress Workspace',
                        });
                      }}
                    />
                  )}
                  <div>
                    <h4 className="font-semibold text-[var(--text-ink)]">Team Progress (Provisional 40/40/20)</h4>
                    <p className="text-xs text-[var(--accent-text)]">Click ring or bar for full breakdown</p>
                  </div>
                </div>
                <Badge tone={detailData.teamProgress?.calculationState === 'complete' ? 'success' : 'accent'}>
                  {detailData.teamProgress?.overallPercent != null
                    ? `${detailData.teamProgress.overallPercent}%`
                    : 'N/A'}
                </Badge>
              </div>
              {detailData.teamProgress && (
                <WeightedCompositionBar
                  onClick={() => {
                    const tp = detailData.teamProgress;
                    if (!tp) return;
                    const isComplete = tp.calculationState === 'complete' && tp.overallPercent !== null;
                    setProgressBreakdown({
                      title: `${detailData.team.name} — Team Progress`,
                      subtitle: detailData.project?.title ?? 'Project pending',
                      statusLabel:
                        tp.calculationState === 'complete'
                          ? 'Complete'
                          : tp.calculationState === 'provisional'
                            ? 'Provisional'
                            : 'Unavailable (N/A)',
                      statusTone: tp.calculationState === 'complete' ? 'success' : 'accent',
                      overallValue: isComplete ? tp.overallPercent : null,
                      overallLabel: isComplete
                        ? `${tp.overallPercent}%`
                        : tp.calculationState === 'provisional'
                          ? `${tp.earnedAvailablePoints} / ${tp.assessableWeight} pts`
                          : 'N/A',
                      disclaimer: 'Provisional 40/40/20 model — not an official grade. N/A weights are never redistributed.',
                      rows: [
                        {
                          label: 'Tasks (40%)',
                          value: tp.components.task.percent != null ? `${tp.components.task.percent}%` : 'N/A',
                          sublabel: `${tp.components.task.earned} / ${tp.components.task.possible} pts`,
                          percent: tp.components.task.percent,
                        },
                        {
                          label: 'Evidence (40%)',
                          value: tp.components.evidence.percent != null ? `${tp.components.evidence.percent}%` : 'N/A',
                          sublabel: `${tp.components.evidence.earned} / ${tp.components.evidence.possible} pts`,
                          percent: tp.components.evidence.percent,
                        },
                        {
                          label: 'Attendance (20%)',
                          value: tp.components.attendance.percent != null ? `${tp.components.attendance.percent}%` : 'N/A',
                          sublabel: `${tp.counts.presentMeetings} Present · ${tp.counts.absentMeetings} Absent`,
                          percent: tp.components.attendance.percent,
                        },
                      ],
                      note:
                        tp.missingComponents.length > 0
                          ? `Missing component(s): ${tp.missingComponents.join(', ')}.`
                          : `Calculation version: ${tp.calculationVersion}.`,
                      progressPageHref: '/mentor/progress',
                      progressPageLabel: 'Open Progress Workspace',
                    });
                  }}
                  segments={[
                    { key: 'task', label: 'Tasks', weight: 40, percent: detailData.teamProgress.components.task.percent },
                    { key: 'evidence', label: 'Evidence', weight: 40, percent: detailData.teamProgress.components.evidence.percent },
                    { key: 'attendance', label: 'Attendance', weight: 20, percent: detailData.teamProgress.components.attendance.percent },
                  ]}
                />
              )}
              <ProgressBreakdownModal
                open={Boolean(progressBreakdown)}
                onClose={() => setProgressBreakdown(null)}
                spec={progressBreakdown}
              />
            </div>

            {/* Team Report Downloads */}
            <div className="rounded-xl border border-[var(--border-warm)] bg-[var(--bg-canvas)] p-4 space-y-2.5">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Export Team &amp; Project Reports
              </h4>
              <div className="flex flex-wrap gap-2">
                <a href={api.mentorReportUrl('team', detailData.team.id, 'pdf')}>
                  <Button variant="secondary" size="sm">
                    <Download size={13} aria-hidden /> Team Progress (PDF)
                  </Button>
                </a>
                <a href={api.mentorReportUrl('team', detailData.team.id, 'xlsx')}>
                  <Button variant="secondary" size="sm">
                    <Download size={13} aria-hidden /> Team Progress (Excel)
                  </Button>
                </a>
                <a href={api.mentorReportUrl('attendance', detailData.team.id, 'pdf')}>
                  <Button variant="secondary" size="sm">
                    <Download size={13} aria-hidden /> Attendance (PDF)
                  </Button>
                </a>
                <a href={api.mentorReportUrl('attendance', detailData.team.id, 'xlsx')}>
                  <Button variant="secondary" size="sm">
                    <Download size={13} aria-hidden /> Attendance (Excel)
                  </Button>
                </a>
                <a href={api.mentorReportUrl('project', detailData.team.id, 'pdf')}>
                  <Button variant="secondary" size="sm">
                    <Download size={13} aria-hidden /> Project Summary (PDF)
                  </Button>
                </a>
                <a href={api.mentorReportUrl('project', detailData.team.id, 'xlsx')}>
                  <Button variant="secondary" size="sm">
                    <Download size={13} aria-hidden /> Project Summary (Excel)
                  </Button>
                </a>
              </div>
            </div>

            {/* Individual Contributions */}
            <div className="space-y-2">
              <h4 className="font-semibold text-[var(--text-ink)]">Individual Member Contributions</h4>
              <div className="divide-y divide-[var(--border-warm)] rounded-xl border border-[var(--border-warm)]">
                {detailData.members.map((m) => {
                  const tp = detailData.teammatesProgress.find((p) => p.studentId === m.studentId);
                  return (
                    <div key={m.studentId} className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[var(--text-ink)]">{m.fullName}</span>
                          {m.isLeader && <Badge tone="accent">Leader</Badge>}
                          <span className="text-[var(--text-muted)]">{m.enrollment ?? '—'}</span>
                        </div>
                        <p className="text-[var(--text-muted)]">
                          Responsibilities: {m.assignedResponsibilities.join(', ') || 'None assigned'}
                        </p>
                        <p className="tabular-nums text-[var(--text-ink)]">
                          Overall: <strong>{tp?.overallPercent != null ? `${tp.overallPercent}%` : 'N/A'}</strong> ·
                          Tasks: {tp?.earnedTaskPoints ?? 0}/{tp?.allocatedPoints ?? 0} pts ({tp?.taskPercent != null ? `${tp.taskPercent}%` : 'N/A'}) ·
                          Evidence: {tp?.evidencePercent != null ? `${tp.evidencePercent}%` : 'N/A'} ·
                          Attendance: {tp?.attendancePercent != null ? `${tp.attendancePercent}%` : 'N/A'}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <a href={api.mentorReportUrl('student', detailData.team.id, 'pdf', m.studentId)}>
                          <Button variant="secondary" size="sm">PDF</Button>
                        </a>
                        <a href={api.mentorReportUrl('student', detailData.team.id, 'xlsx', m.studentId)}>
                          <Button variant="secondary" size="sm">Excel</Button>
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Academic Activity Summary */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
              <div className="rounded-xl border border-[var(--border-warm)] p-3">
                <p className="text-[var(--text-muted)]">Official Tasks</p>
                <p className="mt-1 font-semibold text-[var(--text-ink)]">
                  {detailData.summary.taskSummary.completed} / {detailData.summary.taskSummary.total} completed
                </p>
                <p className="text-[var(--text-muted)]">
                  {detailData.summary.taskSummary.certifiedPoints} / {detailData.summary.taskSummary.totalPoints} pts
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border-warm)] p-3">
                <p className="text-[var(--text-muted)]">Evidence</p>
                <p className="mt-1 font-semibold text-[var(--text-ink)]">
                  {detailData.summary.evidenceSummary.verified} / {detailData.summary.evidenceSummary.total} verified
                </p>
                <p className="text-[var(--text-muted)]">{detailData.summary.evidenceSummary.pending} pending</p>
              </div>
              <div className="rounded-xl border border-[var(--border-warm)] p-3">
                <p className="text-[var(--text-muted)]">Meetings</p>
                <p className="mt-1 font-semibold text-[var(--text-ink)]">
                  {detailData.summary.meetingSummary.completed} completed
                </p>
                <p className="text-[var(--text-muted)]">{detailData.summary.meetingSummary.upcoming} upcoming</p>
              </div>
              <div className="rounded-xl border border-[var(--border-warm)] p-3">
                <p className="text-[var(--text-muted)]">Final Submission</p>
                <p className="mt-1 font-semibold text-[var(--text-ink)]">{detailData.summary.finalSubmissionStatus}</p>
                <p className="text-[var(--text-muted)]">
                  {detailData.summary.finalSubmissionApprovedVersion
                    ? `Approved v${detailData.summary.finalSubmissionApprovedVersion}`
                    : 'Not yet approved'}
                </p>
              </div>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
