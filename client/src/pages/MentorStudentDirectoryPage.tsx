import { useEffect, useState, type FormEvent } from 'react';
import { Check, ExternalLink, UserPlus, UsersRound } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { DirectoryListResponse, DirectoryStudentItem, MentorTeamDetail } from '../../../packages/contracts';
import {
  Avatar,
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
} from '../components/ui';
import { api, messageFor } from '../services/api';

const AVAILABILITY_META: Record<
  DirectoryStudentItem['availability'],
  { label: string; tone: 'success' | 'accent' | 'neutral' | 'danger' }
> = {
  available: { label: 'Available', tone: 'success' },
  pending_invite: { label: 'Invitation pending', tone: 'accent' },
  accepted_invite: { label: 'Accepted draft', tone: 'accent' },
  on_team: { label: 'On active team', tone: 'neutral' },
  ineligible: { label: 'Ineligible', tone: 'danger' },
};

const LEADERSHIP_LABELS: Record<string, string> = {
  prefer_leader: 'Prefers leader',
  prefer_member: 'Prefers member',
  either: 'Open to either',
};

export function MentorStudentDirectoryPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const targetTeamId = searchParams.get('teamId') ?? '';

  const [search, setSearch] = useState('');
  const [availability, setAvailability] = useState('');
  const [department, setDepartment] = useState('');
  const [skill, setSkill] = useState('');
  const [language, setLanguage] = useState('');
  const [semester, setSemester] = useState('');
  const [batch, setBatch] = useState('');
  const [leadership, setLeadership] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);

  const [data, setData] = useState<DirectoryListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [targetTeam, setTargetTeam] = useState<MentorTeamDetail | null>(null);
  const [inviteFeedback, setInviteFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [invitingStudentId, setInvitingStudentId] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [inspecting, setInspecting] = useState<DirectoryStudentItem | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [teamName, setTeamName] = useState('');
  const [targetSessionId, setTargetSessionId] = useState('');
  const [createError, setCreateError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const params = new URLSearchParams({
      search,
      availability,
      department,
      skill,
      language,
      semester,
      batch,
      leadership,
      sessionId,
      page: String(page),
    });
    const timer = window.setTimeout(() => {
      api
        .mentorDirectory(params, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            setData(res);
            if (!targetSessionId && res.sessions[0]?.id) {
              setTargetSessionId(res.sessions[0].id);
            }
          }
        })
        .catch((err) => {
          if (!controller.signal.aborted) setError(messageFor(err));
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, search ? 200 : 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [search, availability, department, skill, language, semester, batch, leadership, sessionId, page, revision, targetSessionId]);

  useEffect(() => {
    if (!targetTeamId) {
      setTargetTeam(null);
      return;
    }
    let active = true;
    api
      .mentorTeams()
      .then((teams) => {
        if (!active) return;
        const found = teams.find((t) => t.id === targetTeamId) ?? null;
        setTargetTeam(found);
      })
      .catch(() => {
        if (active) setTargetTeam(null);
      });
    return () => {
      active = false;
    };
  }, [targetTeamId, revision]);

  async function handleInviteToExistingTeam(student: DirectoryStudentItem) {
    if (!targetTeamId) return;
    setInvitingStudentId(student.id);
    setInviteFeedback(null);
    try {
      await api.mentorInviteStudent(targetTeamId, student.id);
      setInviteFeedback({
        tone: 'success',
        text: `Invitation sent to ${student.fullName} for ${targetTeam?.name ?? 'the team'}.`,
      });
      setRevision((r) => r + 1);
    } catch (err) {
      setInviteFeedback({ tone: 'error', text: messageFor(err) });
    } finally {
      setInvitingStudentId(null);
    }
  }

  function toggleSelect(student: DirectoryStudentItem) {
    if (student.availability !== 'available') return;
    setSelectedIds((prev) => {
      if (prev.includes(student.id)) return prev.filter((id) => id !== student.id);
      if (prev.length >= 4) return prev;
      return [...prev, student.id];
    });
  }

  async function handleInspect(student: DirectoryStudentItem) {
    try {
      const detail = await api.mentorStudentDetail(student.id);
      setInspecting(detail);
    } catch {
      setInspecting(student);
    }
  }

  async function handleCreateTeam(e: FormEvent) {
    e.preventDefault();
    if (!targetSessionId) {
      setCreateError('Select an active academic session.');
      return;
    }
    setBusy(true);
    setCreateError('');
    try {
      await api.mentorCreateTeam({
        sessionId: targetSessionId,
        name: teamName.trim() || 'Draft Project Team',
        studentIds: selectedIds,
      });
      setCreateOpen(false);
      setSelectedIds([]);
      setTeamName('');
      navigate('/mentor/teams');
    } catch (err) {
      setCreateError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[var(--text-ink)]">Student Directory</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Browse registered students, inspect profiles, and invite eligible students to a draft team.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!targetTeamId && selectedIds.length > 0 && (
            <Button onClick={() => { setCreateError(''); setCreateOpen(true); }}>
              <UserPlus size={16} aria-hidden />
              Form Draft Team ({selectedIds.length})
            </Button>
          )}
        </div>
      </div>

      {targetTeamId && (
        <Notice tone="info">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold">
                Adding student to {targetTeam ? targetTeam.name : 'existing team'}
              </p>
              <p>
                {targetTeam
                  ? `${targetTeam.sessionLabel} · ${targetTeam.readiness.availableSlots} open slot${
                      targetTeam.readiness.availableSlots === 1 ? '' : 's'
                    } remaining (${targetTeam.members.length}/4 active).`
                  : 'Select an eligible available student to send a team invitation.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => navigate('/mentor/teams')}>
                Back to My Teams
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  searchParams.delete('teamId');
                  setSearchParams(searchParams, { replace: true });
                }}
              >
                Exit Add Mode
              </Button>
            </div>
          </div>
        </Notice>
      )}

      {inviteFeedback && <Notice tone={inviteFeedback.tone}>{inviteFeedback.text}</Notice>}

      {/* Directory Statistics */}
      {data?.stats && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[
            ['Total Students', data.stats.total],
            ['Available', data.stats.available],
            ['Pending Invites', data.stats.pendingInvite],
            ['Accepted Draft', data.stats.acceptedDraft],
            ['On Active Team', data.stats.onTeam],
          ].map(([label, val]) => (
            <Card key={String(label)} className="px-3.5 py-2.5">
              <p className="text-xs text-[var(--text-muted)]">{label}</p>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text-ink)]">{val}</p>
            </Card>
          ))}
        </div>
      )}

      {/* Compact Filter Toolbar */}
      <Card className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <SearchField
              aria-label="Search students"
              placeholder="Search name, enrollment, roll, email, skills..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <Select
            aria-label="Filter by availability"
            value={availability}
            onChange={(e) => {
              setAvailability(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All availability</option>
            <option value="available">Available</option>
            <option value="pending_invite">Invitation pending</option>
            <option value="accepted_invite">Accepted draft</option>
            <option value="on_team">On active team</option>
          </Select>
          <Select
            aria-label="Filter by department"
            value={department}
            onChange={(e) => {
              setDepartment(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All departments</option>
            {data?.facets.departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by technical skill"
            value={skill}
            onChange={(e) => {
              setSkill(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All skills</option>
            {data?.facets.skills.map((sk) => (
              <option key={sk} value={sk}>
                {sk}
              </option>
            ))}
          </Select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Filter by academic session"
              value={sessionId}
              onChange={(e) => {
                setSessionId(e.target.value);
                setPage(1);
              }}
              className="h-8 w-auto text-xs"
            >
              <option value="">All sessions</option>
              {data?.sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Filter by leadership willingness"
              value={leadership}
              onChange={(e) => {
                setLeadership(e.target.value);
                setPage(1);
              }}
              className="h-8 w-auto text-xs"
            >
              <option value="">All leadership</option>
              <option value="yes">Leadership: Yes</option>
              <option value="maybe">Leadership: Maybe</option>
              <option value="no">Leadership: No</option>
            </Select>
            <Select
              aria-label="Filter by programming language"
              value={language}
              onChange={(e) => {
                setLanguage(e.target.value);
                setPage(1);
              }}
              className="h-8 w-auto text-xs"
            >
              <option value="">All languages</option>
              {data?.facets.languages.map((lg) => (
                <option key={lg} value={lg}>
                  {lg}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Filter by semester"
              value={semester}
              onChange={(e) => {
                setSemester(e.target.value);
                setPage(1);
              }}
              className="h-8 w-auto text-xs"
            >
              <option value="">All semesters</option>
              {data?.facets.semesters.map((sem) => (
                <option key={sem} value={sem}>
                  Sem {sem}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Filter by batch"
              value={batch}
              onChange={(e) => {
                setBatch(e.target.value);
                setPage(1);
              }}
              className="h-8 w-auto text-xs"
            >
              <option value="">All batches</option>
              {data?.facets.batches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </Select>
            {(search || availability || department || skill || language || semester || batch || leadership || sessionId) && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSearch('');
                  setAvailability('');
                  setDepartment('');
                  setSkill('');
                  setLanguage('');
                  setSemester('');
                  setBatch('');
                  setLeadership('');
                  setSessionId('');
                  setPage(1);
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
          <span className="tabular-nums flex items-center gap-1.5">
            <UsersRound size={14} aria-hidden />
            {data?.total ?? 0} matching students · {selectedIds.length}/4 selected
          </span>
        </div>
      </Card>

      {error ? (
        <ErrorState message={error} onRetry={() => setRevision((r) => r + 1)} />
      ) : loading && !data ? (
        <LoadingState label="Loading Student Directory..." />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          title="No students match your filters"
          description="Try clearing search or availability filters to discover eligible students."
        />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.items.map((student) => {
              const selected = selectedIds.includes(student.id);
              const meta = AVAILABILITY_META[student.availability];
              const canSelect = student.availability === 'available';

              return (
                <Card
                  key={student.id}
                  className={`flex flex-col justify-between gap-4 ${
                    selected ? 'border-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]' : ''
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        {student.hasAvatar && student.avatarUrl ? (
                          <img
                            src={student.avatarUrl}
                            alt={student.fullName}
                            className="h-10 w-10 shrink-0 rounded-full border border-[var(--border-warm)] object-cover"
                          />
                        ) : (
                          <Avatar name={student.fullName} />
                        )}
                        <div className="min-w-0">
                          <h2 className="truncate font-semibold text-[var(--text-ink)]">{student.fullName}</h2>
                          <p className="truncate text-xs text-[var(--text-muted)]">
                            {student.enrollment ?? 'No enrollment'}
                            {student.rollNumber ? ` · ${student.rollNumber}` : ''}
                          </p>
                        </div>
                      </div>
                      <Badge tone={meta.tone}>
                        {student.availability === 'available' ? 'Eligible' : student.eligibilityLabel || meta.label}
                      </Badge>
                    </div>

                    <p className="text-xs text-[var(--text-muted)]">
                      {[student.department, student.semester ? `Sem ${student.semester}` : null, student.batch]
                        .filter(Boolean)
                        .join(' · ') || 'Academic info pending'}
                    </p>
                    {student.ineligibilityReason && (
                      <p className="text-xs font-medium text-[#8B261D]">
                        Status: {student.ineligibilityReason}
                      </p>
                    )}
                    {student.currentTeam && (
                      <p className="text-xs font-medium text-[var(--text-ink)]">
                        Team: {student.currentTeam.groupNumber ? `${student.currentTeam.groupNumber} · ` : ''}
                        {student.currentTeam.name} ({student.currentTeam.mentorName})
                        {student.currentTeam.isLeader ? ' · Leader' : ''}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-1.5">
                      {[...student.technicalSkills, ...student.programmingLanguages].slice(0, 5).map((tag) => (
                        <Badge key={tag} tone="neutral">
                          {tag}
                        </Badge>
                      ))}
                      {!student.profileCompleted && (
                        <Badge tone="neutral">Profile incomplete</Badge>
                      )}
                    </div>

                    {student.leadershipPreference && (
                      <p className="text-xs text-[var(--text-muted)]">
                        Leadership: <span className="font-medium text-[var(--text-ink)]">{LEADERSHIP_LABELS[student.leadershipPreference]}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-[var(--border-warm)] pt-3">
                    <Button variant="secondary" size="sm" onClick={() => void handleInspect(student)}>
                      View Profile
                    </Button>
                    {targetTeamId ? (
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={
                          !canSelect ||
                          invitingStudentId === student.id ||
                          (targetTeam ? targetTeam.readiness.availableSlots <= 0 : false)
                        }
                        onClick={() => void handleInviteToExistingTeam(student)}
                      >
                        <UserPlus size={14} aria-hidden />
                        {invitingStudentId === student.id
                          ? 'Inviting...'
                          : canSelect
                            ? 'Invite to Team'
                            : 'Unavailable'}
                      </Button>
                    ) : (
                      <Button
                        variant={selected ? 'primary' : 'secondary'}
                        size="sm"
                        disabled={!canSelect || (!selected && selectedIds.length >= 4)}
                        onClick={() => toggleSelect(student)}
                      >
                        {selected && <Check size={14} aria-hidden />}
                        {selected ? 'Selected' : canSelect ? 'Select' : 'Unavailable'}
                      </Button>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>

          {(data.hasNext || page > 1) && (
            <div className="flex items-center justify-end gap-2">
              <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Previous
              </Button>
              <span className="text-xs tabular-nums text-[var(--text-muted)]">Page {page}</span>
              <Button variant="secondary" size="sm" disabled={!data.hasNext} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          )}
        </>
      )}

      {/* Student Profile Inspection Modal */}
      <Modal
        open={inspecting !== null}
        onClose={() => setInspecting(null)}
        size="lg"
        title={inspecting?.fullName ?? 'Student Profile'}
        description={inspecting?.email}
      >
        {inspecting && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3 rounded-lg bg-[var(--bg-canvas)] p-3">
              <div>
                <p className="text-xs text-[var(--text-muted)]">Enrollment</p>
                <p className="font-medium">{inspecting.enrollment ?? '—'}</p>
              </div>
              <div>
                <p className="text-xs text-[var(--text-muted)]">Roll Number</p>
                <p className="font-medium">{inspecting.rollNumber ?? '—'}</p>
              </div>
              <div>
                <p className="text-xs text-[var(--text-muted)]">Department</p>
                <p className="font-medium">{inspecting.department ?? '—'}</p>
              </div>
              <div>
                <p className="text-xs text-[var(--text-muted)]">Session / Batch</p>
                <p className="font-medium">
                  {inspecting.sessionLabel ?? '—'} {inspecting.batch ? `(${inspecting.batch})` : ''}
                </p>
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Technical Skills</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {inspecting.technicalSkills.length > 0 ? (
                  inspecting.technicalSkills.map((s) => (
                    <Badge key={s} tone="accent">{s}</Badge>
                  ))
                ) : (
                  <span className="text-xs text-[var(--text-muted)]">Not provided</span>
                )}
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Programming Languages</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {inspecting.programmingLanguages.length > 0 ? (
                  inspecting.programmingLanguages.map((l) => (
                    <Badge key={l} tone="neutral">{l}</Badge>
                  ))
                ) : (
                  <span className="text-xs text-[var(--text-muted)]">Not provided</span>
                )}
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Experience</p>
              <p className="mt-1 text-sm text-[var(--text-ink)]">{inspecting.experience || 'Not provided'}</p>
            </div>

            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Areas of Interest</p>
              <p className="mt-1 text-sm text-[var(--text-ink)]">{inspecting.interests || 'Not provided'}</p>
            </div>

            {(inspecting.githubUrl || inspecting.portfolioUrl) && (
              <div className="flex flex-wrap gap-3">
                {inspecting.githubUrl && (
                  <a href={inspecting.githubUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-primary)] hover:underline">
                    GitHub <ExternalLink size={12} />
                  </a>
                )}
                {inspecting.portfolioUrl && (
                  <a href={inspecting.portfolioUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-primary)] hover:underline">
                    Portfolio <ExternalLink size={12} />
                  </a>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setInspecting(null)}>
                Close
              </Button>
              {inspecting.availability === 'available' && (
                <Button
                  onClick={() => {
                    if (!selectedIds.includes(inspecting.id) && selectedIds.length < 4) {
                      setSelectedIds((prev) => [...prev, inspecting.id]);
                    }
                    setInspecting(null);
                  }}
                >
                  {selectedIds.includes(inspecting.id) ? 'Selected' : 'Select Student'}
                </Button>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Create Draft Team & Send Invitations Modal */}
      <Modal
        open={createOpen}
        onClose={() => { if (!busy) setCreateOpen(false); }}
        size="sm"
        title="Form Draft Team"
        description={`Send team invitations to ${selectedIds.length} selected eligible student(s).`}
      >
        <form onSubmit={handleCreateTeam} className="space-y-4">
          {createError && <Notice tone="error">{createError}</Notice>}
          <Field label="Draft team name" htmlFor="dt-name" required>
            <Input
              id="dt-name"
              required
              minLength={2}
              maxLength={80}
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              placeholder="e.g. Cloud Analytics Squad"
            />
          </Field>
          <Field label="Academic session" htmlFor="dt-session" required>
            <Select
              id="dt-session"
              required
              value={targetSessionId}
              onChange={(e) => setTargetSessionId(e.target.value)}
            >
              {data?.sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} ({s.code})
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Creating...' : 'Create & Send Invitations'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
