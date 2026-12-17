import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Crown, Mail, ShieldCheck, UsersRound, XCircle } from 'lucide-react';
import {
  RESPONSIBILITY_TAGS,
  type LeadershipWillingness,
  type StudentTeamWorkspaceResponse,
  type TeamInvitationItem,
} from '../../../packages/contracts';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  Notice,
} from '../components/ui';
import { useSession } from '../features/auth/session';
import { api, messageFor } from '../services/api';

const WILLINGNESS_LABELS: Record<LeadershipWillingness, string> = {
  yes: 'Yes — Interested in leading',
  no: 'No — Prefer member role',
  maybe: 'Maybe — Open to leading',
};

function mapProfilePrefToWillingness(pref: string | null | undefined): LeadershipWillingness | '' {
  if (pref === 'prefer_leader') return 'yes';
  if (pref === 'prefer_member') return 'no';
  if (pref === 'either') return 'maybe';
  return '';
}

export function StudentTeamPage() {
  const { current } = useSession();
  const [data, setData] = useState<StudentTeamWorkspaceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [revision, setRevision] = useState(0);

  // Acceptance + Role Preference modal
  const [acceptingInvite, setAcceptingInvite] = useState<TeamInvitationItem | null>(null);
  const [willingness, setWillingness] = useState<LeadershipWillingness | ''>('');
  const [selectedResponsibilities, setSelectedResponsibilities] = useState<string[]>([]);
  const [modalError, setModalError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadWorkspace = useCallback((signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    api
      .getStudentTeam(signal)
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
    const controller = new AbortController();
    loadWorkspace(controller.signal);
    return () => controller.abort();
  }, [loadWorkspace, revision]);

  async function openAcceptModal(inv: TeamInvitationItem) {
    setAcceptingInvite(inv);
    setModalError('');
    setSelectedResponsibilities([]);
    setWillingness('');
    try {
      const profileRes = await api.getMyProfile();
      setWillingness(mapProfilePrefToWillingness(profileRes.studentProfile?.leadershipPreference));
    } catch {
      /* ignore prefill failure */
    }
  }

  function toggleResponsibility(tag: string) {
    setSelectedResponsibilities((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
    );
  }

  async function handleAcceptSubmit(e: FormEvent) {
    e.preventDefault();
    if (!acceptingInvite) return;
    if (!willingness) {
      setModalError('Select your leadership willingness before submitting.');
      return;
    }
    setBusy(true);
    setModalError('');
    try {
      await api.respondToInvitation(acceptingInvite.id, {
        decision: 'accepted',
        leadershipWillingness: willingness,
        preferredResponsibilities: selectedResponsibilities,
      });
      setAcceptingInvite(null);
      setFlash(`Accepted invitation to ${acceptingInvite.teamName}.`);
      setRevision((r) => r + 1);
    } catch (err) {
      setModalError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDecline(inv: TeamInvitationItem) {
    setBusy(true);
    setError('');
    try {
      await api.respondToInvitation(inv.id, { decision: 'declined' });
      setFlash(`Declined invitation to ${inv.teamName}.`);
      setRevision((r) => r + 1);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) return <LoadingState label="Loading your team workspace..." />;
  if (error && !data) return <ErrorState message={error} onRetry={() => setRevision((r) => r + 1)} />;
  if (!data) return null;

  const pendingInvitations = data.invitations.filter((i) => i.state === 'pending');
  const pastInvitations = data.invitations.filter((i) => i.state !== 'pending');
  const activeTeam = data.activeTeam;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[var(--text-ink)]">Team & Invitations</h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          Respond to mentor team invitations, submit your role preferences, and view your finalized team roster.
        </p>
      </div>

      {flash && <Notice tone="success">{flash}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      {/* Active / Forming Team */}
      {activeTeam ? (
        <Card className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-warm)] pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-[var(--text-ink)]">{activeTeam.name}</h2>
                {activeTeam.groupNumber && <Badge tone="accent">{activeTeam.groupNumber}</Badge>}
                <Badge tone={activeTeam.state === 'approved' ? 'success' : 'accent'}>
                  {activeTeam.state === 'approved' ? 'Finalized Team' : 'Awaiting Mentor Finalization'}
                </Badge>
              </div>
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                Mentor: <span className="font-medium text-[var(--text-ink)]">{activeTeam.mentorName}</span> ·{' '}
                {activeTeam.sessionLabel}
              </p>
            </div>
          </div>

          {activeTeam.state === 'forming' && (
            <Notice tone="info">
              You have accepted this team invitation. Your team will become active once your mentor appoints a leader and
              finalizes 2–4 accepted members.
            </Notice>
          )}

          {/* Student's Submitted Preferences & Assigned Responsibilities */}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] p-3.5 text-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Your Submitted Preferences (Advisory)
              </p>
              <p className="mt-1.5 font-medium text-[var(--text-ink)]">
                {activeTeam.myPreferences.leadershipWillingness
                  ? WILLINGNESS_LABELS[activeTeam.myPreferences.leadershipWillingness]
                  : 'Not specified'}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {activeTeam.myPreferences.preferredResponsibilities.length > 0 ? (
                  activeTeam.myPreferences.preferredResponsibilities.map((r) => (
                    <Badge key={r} tone="neutral">{r}</Badge>
                  ))
                ) : (
                  <span className="text-xs text-[var(--text-muted)]">No specific responsibility preference</span>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] p-3.5 text-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Your Assigned Responsibilities
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {activeTeam.myResponsibilities.length > 0 ? (
                  activeTeam.myResponsibilities.map((r) => (
                    <Badge key={r} tone="success">{r}</Badge>
                  ))
                ) : (
                  <span className="text-xs text-[var(--text-muted)]">
                    {activeTeam.state === 'approved'
                      ? 'No responsibilities assigned by mentor yet.'
                      : 'Assigned by mentor upon team finalization.'}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Team Members Roster */}
          <div className="space-y-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-ink)]">
              <UsersRound size={16} aria-hidden className="text-[var(--accent-primary)]" />
              Team Roster ({activeTeam.members.length})
            </h3>
            <div className="divide-y divide-[var(--border-warm)] rounded-lg border border-[var(--border-warm)]">
              {activeTeam.members.map((m) => (
                <div key={m.studentId} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-[var(--text-ink)]">
                        {m.fullName}
                        {m.studentId === current.user?.id ? ' (You)' : ''}
                      </span>
                      {m.isLeader ? (
                        <Badge tone="accent" className="gap-1">
                          <Crown size={12} aria-hidden />
                          Team Leader
                        </Badge>
                      ) : activeTeam.state === 'approved' ? (
                        <Badge tone="neutral">Member</Badge>
                      ) : null}
                    </div>
                    <p className="text-xs text-[var(--text-muted)]">
                      {m.enrollment ?? m.email}
                      {m.rollNumber ? ` · ${m.rollNumber}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {m.assignedResponsibilities.map((r) => (
                      <Badge key={r} tone="success">{r}</Badge>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Card>
      ) : (
        <EmptyState
          title="Not part of an active team yet"
          description="Mentors initiate team formation by inviting eligible students. Pending invitations will appear below."
        />
      )}

      {/* Pending Invitations */}
      <Card className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text-ink)]">
            <Mail size={17} aria-hidden className="text-[var(--accent-primary)]" />
            Pending Invitations
          </h2>
          <Badge tone={pendingInvitations.length > 0 ? 'accent' : 'neutral'}>
            {pendingInvitations.length} pending
          </Badge>
        </div>

        {pendingInvitations.length === 0 ? (
          <p className="text-sm text-[var(--text-muted)]">You have no pending team invitations.</p>
        ) : (
          <div className="space-y-3">
            {pendingInvitations.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] p-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold text-[var(--text-ink)]">{inv.teamName}</h3>
                    <Badge tone="accent">Pending</Badge>
                  </div>
                  <p className="text-xs text-[var(--text-muted)]">
                    Invited by <span className="font-medium text-[var(--text-ink)]">{inv.mentorName}</span> ·{' '}
                    {inv.sessionLabel}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() => void handleDecline(inv)}
                  >
                    <XCircle size={15} aria-hidden />
                    Decline
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => void openAcceptModal(inv)}
                  >
                    <CheckCircle2 size={15} aria-hidden />
                    Accept
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        {pastInvitations.length > 0 && (
          <details className="pt-2 text-xs text-[var(--text-muted)]">
            <summary className="cursor-pointer font-medium">Invitation history ({pastInvitations.length})</summary>
            <ul className="mt-2 space-y-1.5">
              {pastInvitations.map((inv) => (
                <li key={inv.id} className="flex items-center justify-between rounded bg-[var(--bg-canvas)] px-3 py-2">
                  <span>{inv.teamName} · {inv.mentorName}</span>
                  <Badge tone="neutral">{inv.state}</Badge>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>

      {/* Role Preference Modal on Acceptance */}
      <Modal
        open={acceptingInvite !== null}
        onClose={() => { if (!busy) setAcceptingInvite(null); }}
        title={`Join ${acceptingInvite?.teamName ?? 'team'}`}
        description="Confirm your leadership willingness and preferred responsibilities before joining."
      >
        <form onSubmit={handleAcceptSubmit} className="space-y-5">
          {modalError && <Notice tone="error">{modalError}</Notice>}

          <fieldset className="space-y-2.5">
            <legend className="text-sm font-semibold text-[var(--text-ink)]">
              Are you interested in becoming the team leader?
            </legend>
            <div className="space-y-2">
              {(
                [
                  ['yes', 'Yes — I would like to lead the team.'],
                  ['no', 'No — I prefer being a team member.'],
                  ['maybe', 'Maybe — I am open to leading the team.'],
                ] as const
              ).map(([val, label]) => (
                <label
                  key={val}
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] px-3 py-2.5 text-sm hover:border-[var(--accent-primary)]"
                >
                  <input
                    type="radio"
                    name="leadershipWillingness"
                    value={val}
                    checked={willingness === val}
                    onChange={() => setWillingness(val)}
                    className="accent-[var(--accent-primary)]"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="space-y-2.5">
            <legend className="text-sm font-semibold text-[var(--text-ink)]">
              Preferred team responsibilities (optional)
            </legend>
            <p className="text-xs text-[var(--text-muted)]">
              Select one or more areas, or leave unchecked if you have no specific preference.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {RESPONSIBILITY_TAGS.map((tag) => (
                <label
                  key={tag}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] px-3 py-2 text-xs hover:border-[var(--accent-primary)]"
                >
                  <input
                    type="checkbox"
                    checked={selectedResponsibilities.includes(tag)}
                    onChange={() => toggleResponsibility(tag)}
                    className="accent-[var(--accent-primary)]"
                  />
                  <span>{tag}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <Notice tone="info">
            <span className="flex items-center gap-1.5 text-xs">
              <ShieldCheck size={14} aria-hidden />
              Preferences are advisory. Your mentor appoints the final leader and responsibilities.
            </span>
          </Notice>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setAcceptingInvite(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Submitting...' : 'Accept and submit preferences'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
