import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Crown,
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
} from '../components/ui';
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

  const draftTeams = (teams ?? []).filter((t) => t.state === 'forming');
  const finalizedTeams = (teams ?? []).filter((t) => t.state === 'approved');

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
              <Button type="submit" disabled={busy}>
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
              <Button type="submit" variant="danger" disabled={busy}>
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
              <Button type="submit" disabled={busy}>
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
              <Button type="submit" variant="danger" disabled={busy}>
                {busy ? 'Rejecting...' : 'Confirm Rejection'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
