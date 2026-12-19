import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Flag,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import type {
  MilestoneBody,
  MilestoneExtensionRequest,
  MilestoneProjectSummary,
  MilestoneProposal,
  MilestoneWorkspace,
  OfficialMilestone,
  Role,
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
  Select,
  Textarea,
} from '../components/ui';
import { api, messageFor } from '../services/api';

const MS_STATE_LABEL: Record<string, string> = {
  upcoming: 'Upcoming',
  in_progress: 'In Progress',
  in_review: 'Awaiting Mentor Review',
  corrections: 'Corrections Required',
  completed: 'Completed',
  reopened: 'Reopened',
};

const MS_STATE_TONE: Record<string, 'neutral' | 'accent' | 'success' | 'danger'> = {
  upcoming: 'neutral',
  in_progress: 'accent',
  in_review: 'accent',
  corrections: 'danger',
  completed: 'success',
  reopened: 'danger',
};

const PROP_LABEL: Record<string, string> = {
  draft: 'Draft',
  submitted: 'Pending Mentor Review',
  corrections: 'Corrections Required',
  approved: 'Approved',
  rejected: 'Denied',
  cancelled: 'Cancelled',
};

const EMPTY_BODY: MilestoneBody = {
  title: '',
  description: '',
  outcomes: '',
  startsOn: '',
  dueOn: '',
  position: 1,
  taskIds: [],
  dependencyIds: [],
};

function formatDate(d?: string | null) {
  return d ? d.slice(0, 10) : 'No date';
}

function formatDateTime(d?: string | null) {
  return d ? new Date(d).toLocaleString() : '';
}

export function MilestoneWorkspacePage({ role }: { role: Role }) {
  const { projectId } = useParams();
  if (!projectId) {
    return <MilestoneProjectsIndex role={role} />;
  }
  return <ProjectMilestoneBoard key={projectId} projectId={projectId} role={role} />;
}

function MilestoneProjectsIndex({ role }: { role: Role }) {
  const [projects, setProjects] = useState<MilestoneProjectSummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback((signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    api
      .milestoneProjects(signal)
      .then((res) => {
        if (!signal?.aborted) setProjects(res);
      })
      .catch((err) => {
        if (!signal?.aborted) setError(messageFor(err));
      })
      .finally(() => {
        if (!signal?.aborted) setLoading(false);
      });
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  if (loading) return <LoadingState label="Loading project milestone roadmaps..." />;
  if (error) return <ErrorState message={error} onRetry={() => load()} />;

  const basePath =
    role === 'student' ? '/student/milestones' : role === 'mentor' ? '/mentor/milestones' : '/admin/milestones';

  if (role === 'student' && projects && projects.length === 1) {
    return <Navigate to={`${basePath}/${projects[0].id}`} replace />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Milestones &amp; Planning</h1>
        <p className="text-sm text-[var(--muted)]">
          Organize approved project tasks into roadmap stages with automatic progress tracking and mentor reviews.
        </p>
      </div>

      {!projects || projects.length === 0 ? (
        <EmptyState
          title="No approved projects available"
          description="Milestone planning opens once a project proposal is approved by the mentor."
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {projects.map((p) => (
            <Card key={p.id} className="flex flex-col justify-between gap-4 p-5">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Badge tone="accent">{p.projectCode || 'PRJ'}</Badge>
                  <span className="text-xs text-[var(--muted)]">
                    {p.team} {p.groupNumber ? `· Group ${p.groupNumber}` : ''} · {p.session}
                  </span>
                </div>
                <h2 className="font-display text-lg font-bold text-[var(--ink)]">{p.title}</h2>
                <div className="flex flex-wrap gap-2 pt-1 text-xs">
                  <Badge tone="neutral">{p.totalMilestones} milestones</Badge>
                  <Badge tone="success">{p.completedMilestones} completed</Badge>
                  {p.pendingProposals > 0 && <Badge tone="accent">{p.pendingProposals} proposal reviews</Badge>}
                  {p.inReviewMilestones > 0 && <Badge tone="accent">{p.inReviewMilestones} completion reviews</Badge>}
                  {p.pendingExtensions > 0 && <Badge tone="accent">{p.pendingExtensions} extension requests</Badge>}
                  {p.overdueMilestones > 0 && <Badge tone="danger">{p.overdueMilestones} overdue</Badge>}
                </div>
              </div>
              <div className="flex items-center justify-between border-t border-[var(--border)] pt-3">
                <span className="text-xs text-[var(--muted)]">Mentor: {p.mentorName}</span>
                <Link
                  to={`${basePath}/${p.id}`}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                >
                  Open Roadmap
                </Link>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

type MsTab = 'roadmap' | 'timeline' | 'proposals' | 'completions' | 'extensions' | 'history';

function ProjectMilestoneBoard({ projectId, role }: { projectId: string; role: Role }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [ws, setWs] = useState<MilestoneWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [busy, setBusy] = useState(false);

  const isStudent = role === 'student';
  const isMentor = role === 'mentor';
  const isAdmin = role === 'admin';

  const [tab, setTab] = useState<MsTab>(() => {
    const q = searchParams.get('tab');
    if (q === 'timeline' || q === 'proposals' || q === 'completions' || q === 'extensions' || q === 'history') {
      return q;
    }
    return 'roadmap';
  });
  const [stateFilter, setStateFilter] = useState('');

  // Selected official milestone detail modal
  const [selectedMsId, setSelectedMsId] = useState<string>(() => searchParams.get('item') ?? '');

  // Proposal / Mentor Create / Modification Editor modal
  const [editorMode, setEditorMode] = useState<'createProposal' | 'mentorCreate' | 'proposal' | null>(null);
  const [editorRecord, setEditorRecord] = useState<{ id?: string; revision?: number; targetMilestoneId?: string | null }>({});
  const [editorBody, setEditorBody] = useState<MilestoneBody>(EMPTY_BODY);
  const [editorReason, setEditorReason] = useState('');
  const [modalError, setModalError] = useState('');

  // Completion submission modal (Leader)
  const [compSubMs, setCompSubMs] = useState<OfficialMilestone | null>(null);
  const [compSummary, setCompSummary] = useState('');
  const [compOutcomes, setCompOutcomes] = useState('');
  const [compLimitations, setCompLimitations] = useState('');

  // Completion review modal (Mentor)
  const [compRevMs, setCompRevMs] = useState<OfficialMilestone | null>(null);
  const [compFeedback, setCompFeedback] = useState('');

  // Extension request modal (Student)
  const [extMs, setExtMs] = useState<OfficialMilestone | null>(null);
  const [extDue, setExtDue] = useState('');
  const [extReason, setExtReason] = useState('');

  // Extension review modal (Mentor)
  const [extRev, setExtRev] = useState<MilestoneExtensionRequest | null>(null);
  const [extRevDue, setExtRevDue] = useState('');
  const [extRevReason, setExtRevReason] = useState('');

  // Reopen / Unlink reason modal (Mentor)
  const [reasonModal, setReasonModal] = useState<{
    title: string;
    description: string;
    payload: Record<string, unknown>;
    confirmLabel: string;
  } | null>(null);
  const [reasonText, setReasonText] = useState('');

  // Mentor quick link task
  const [linkTaskId, setLinkTaskId] = useState('');

  const load = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      api
        .milestoneWorkspace(projectId, signal)
        .then((res) => {
          if (!signal?.aborted) setWs(res);
        })
        .catch((err) => {
          if (!signal?.aborted) setError(messageFor(err));
        })
        .finally(() => {
          if (!signal?.aborted) setLoading(false);
        });
    },
    [projectId],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  const runAction = async (payload: Record<string, unknown>, msg: string, closeAll = true) => {
    setBusy(true);
    setModalError('');
    setFlash('');
    setError('');
    try {
      await api.milestoneAction(projectId, payload);
      setFlash(msg);
      if (closeAll) {
        setEditorMode(null);
        setCompSubMs(null);
        setCompRevMs(null);
        setExtMs(null);
        setExtRev(null);
        setReasonModal(null);
      }
      load();
    } catch (err) {
      const m = messageFor(err);
      setModalError(m);
      setError(m);
    } finally {
      setBusy(false);
    }
  };

  const selectedMs = useMemo(
    () => ws?.milestones.find((m) => m.id === selectedMsId) ?? null,
    [ws, selectedMsId],
  );

  const selectedProposal = useMemo(
    () => ws?.proposals.find((p) => p.id === editorRecord.id) ?? null,
    [ws, editorRecord.id],
  );

  if (loading && !ws) return <LoadingState label="Loading project roadmap..." />;
  if (error && !ws) return <ErrorState message={error} onRetry={() => load()} />;
  if (!ws) return null;

  const filteredMilestones = ws.milestones.filter((m) => !stateFilter || m.state === stateFilter);
  const pendingProposals = ws.proposals.filter((p) => p.state === 'submitted');
  const pendingCompletions = ws.milestones.filter((m) => m.state === 'in_review');
  const allExtensions = ws.milestones.flatMap((m) => m.extensions);
  const pendingExtensions = allExtensions.filter((e) => e.state === 'pending');

  const openCreateProposal = (targetMs?: OfficialMilestone) => {
    if (targetMs) {
      setEditorBody({
        title: targetMs.title,
        description: targetMs.description,
        outcomes: targetMs.outcomes,
        startsOn: targetMs.startsOn ?? '',
        dueOn: targetMs.dueOn ?? '',
        position: targetMs.position,
        taskIds: targetMs.tasks.map((t) => t.id),
        dependencyIds: targetMs.prerequisites.map((p) => p.id),
      });
      setEditorRecord({ targetMilestoneId: targetMs.id });
    } else {
      setEditorBody({
        ...EMPTY_BODY,
        position: ws.milestones.length + 1,
      });
      setEditorRecord({ targetMilestoneId: null });
    }
    setEditorReason('');
    setModalError('');
    setEditorMode('createProposal');
  };

  const openMentorCreate = () => {
    const nextWeek = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
    setEditorBody({
      ...EMPTY_BODY,
      startsOn: ws.institutionDate,
      dueOn: nextWeek,
      position: ws.milestones.length + 1,
    });
    setEditorRecord({});
    setEditorReason('');
    setModalError('');
    setEditorMode('mentorCreate');
  };

  const openProposalModal = (p: MilestoneProposal) => {
    setEditorBody({ ...EMPTY_BODY, ...p.draft });
    setEditorRecord({ id: p.id, revision: p.revision, targetMilestoneId: p.targetMilestoneId });
    setEditorReason('');
    setModalError('');
    setEditorMode('proposal');
  };

  const latestVersionFor = (p: MilestoneProposal) =>
    p.versions.find((v) => v.revision === p.revision);

  const backHref = isStudent ? '/student/project' : isMentor ? '/mentor/milestones' : '/admin/projects';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
            <Link to={backHref} className="inline-flex items-center gap-1 hover:text-[var(--ink)]">
              <ArrowLeft className="h-3.5 w-3.5" /> Back
            </Link>
            <span>·</span>
            <span>{ws.projectCode || 'PRJ'}</span>
            <span>·</span>
            <span>{ws.team}</span>
          </div>
          <h1 className="font-display text-2xl font-bold text-[var(--ink)]">
            {ws.title} — Milestones &amp; Planning
          </h1>
          <p className="text-sm text-[var(--muted)]">
            {ws.sessionLabel} · {ws.department} · Mentor: {ws.mentorName}
            {isAdmin && ' · Read-only Institutional Monitoring'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {isStudent && (
            <Button onClick={() => openCreateProposal()}>
              <Plus className="h-4 w-4" /> Propose Milestone
            </Button>
          )}
          {isMentor && (
            <Button onClick={openMentorCreate}>
              <Plus className="h-4 w-4" /> Create Milestone
            </Button>
          )}
        </div>
      </div>

      {flash && <Notice tone="success">{flash}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {[
          ['Official', ws.milestones.length],
          ['Upcoming', ws.milestones.filter((m) => m.state === 'upcoming').length],
          ['In Progress', ws.milestones.filter((m) => ['in_progress', 'reopened', 'corrections'].includes(m.state)).length],
          ['Completed', ws.milestones.filter((m) => m.state === 'completed').length],
          ['In Review', pendingCompletions.length],
          ['Overdue', ws.milestones.filter((m) => m.overdue).length],
          ['Blocked', ws.milestones.filter((m) => m.blocked).length],
        ].map(([label, val]) => (
          <Card key={String(label)} className="px-3 py-2.5">
            <div className="text-[11px] text-[var(--muted)]">{label}</div>
            <div className="mt-0.5 text-lg font-bold tabular-nums text-[var(--ink)]">{val}</div>
          </Card>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={tab === 'roadmap' ? 'primary' : 'ghost'} onClick={() => setTab('roadmap')}>
            Roadmap ({ws.milestones.length})
          </Button>
          <Button size="sm" variant={tab === 'timeline' ? 'primary' : 'ghost'} onClick={() => setTab('timeline')}>
            Timeline
          </Button>
          <Button size="sm" variant={tab === 'proposals' ? 'primary' : 'ghost'} onClick={() => setTab('proposals')}>
            {isMentor ? `Proposal Reviews (${pendingProposals.length})` : `Proposals (${ws.proposals.length})`}
          </Button>
          {isMentor && (
            <Button size="sm" variant={tab === 'completions' ? 'primary' : 'ghost'} onClick={() => setTab('completions')}>
              Completion Reviews ({pendingCompletions.length})
            </Button>
          )}
          <Button size="sm" variant={tab === 'extensions' ? 'primary' : 'ghost'} onClick={() => setTab('extensions')}>
            Extensions ({pendingExtensions.length})
          </Button>
          <Button size="sm" variant={tab === 'history' ? 'primary' : 'ghost'} onClick={() => setTab('history')}>
            History
          </Button>
        </div>

        {tab === 'roadmap' && (
          <Select
            aria-label="Filter milestones by status"
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            className="w-44"
          >
            <option value="">All statuses</option>
            <option value="upcoming">Upcoming</option>
            <option value="in_progress">In Progress</option>
            <option value="in_review">Awaiting Review</option>
            <option value="corrections">Corrections Required</option>
            <option value="completed">Completed</option>
            <option value="reopened">Reopened</option>
          </Select>
        )}
      </div>

      {/* TAB 1: ROADMAP */}
      {tab === 'roadmap' && (
        <div className="space-y-3">
          {filteredMilestones.length === 0 ? (
            <EmptyState
              title="No official milestones yet"
              description={
                isStudent
                  ? 'Propose a milestone for mentor approval to structure your project roadmap.'
                  : 'Create an official milestone or approve a student milestone proposal.'
              }
            />
          ) : (
            filteredMilestones.map((ms) => (
              <Card key={ms.id} className="space-y-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="neutral">Stage #{ms.position}</Badge>
                      <Badge tone={MS_STATE_TONE[ms.state]}>{MS_STATE_LABEL[ms.state]}</Badge>
                      {ms.readyForCompletion && <Badge tone="success">Ready for Completion Review</Badge>}
                      {ms.overdue && <Badge tone="danger">Overdue</Badge>}
                      {ms.blocked && <Badge tone="danger">Blocked by prerequisite</Badge>}
                      {ms.needsReassessment && <Badge tone="danger">Needs Reassessment</Badge>}
                    </div>
                    <h3 className="font-display text-lg font-bold text-[var(--ink)]">{ms.title}</h3>
                    {ms.description && <p className="text-sm text-[var(--muted)]">{ms.description}</p>}
                  </div>
                  <div className="text-right text-xs text-[var(--muted)]">
                    <div className="inline-flex items-center gap-1 font-semibold text-[var(--ink)]">
                      <CalendarDays className="h-3.5 w-3.5" /> {formatDate(ms.startsOn)} → {formatDate(ms.dueOn)}
                    </div>
                    <div>Origin: {ms.origin === 'mentor_created' ? 'Mentor Created' : 'Student Proposed'}</div>
                  </div>
                </div>

                {/* Automatic Progress Bar */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--muted)]">
                      {ms.taskCount === 0
                        ? 'Not Yet Planned (No tasks linked)'
                        : `${ms.certifiedTaskCount}/${ms.taskCount} tasks certified · ${ms.certifiedPoints}/${ms.totalPoints} pts`}
                    </span>
                    <span className="font-semibold tabular-nums">
                      {ms.progressPercent === null ? '—' : `${ms.progressPercent}%`}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                    <div
                      className="h-full bg-[var(--accent)] transition-all"
                      style={{ width: `${ms.progressPercent ?? 0}%` }}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3 text-xs">
                  <span className="text-[var(--muted)]">
                    {ms.prerequisites.length > 0
                      ? `Prerequisites: ${ms.prerequisites.map((p) => `${p.title} (${p.state})`).join(', ')}`
                      : 'No prerequisite milestones'}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSelectedMsId(ms.id);
                        setSearchParams({ item: ms.id }, { replace: true });
                      }}
                    >
                      Milestone Details
                    </Button>
                    {isStudent && ws.isLeader && ms.readyForCompletion && (
                      <Button
                        size="sm"
                        onClick={() => {
                          setCompSubMs(ms);
                          setCompSummary('');
                          setCompOutcomes('');
                          setCompLimitations('');
                          setModalError('');
                        }}
                      >
                        Submit Completion
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* TAB 2: TIMELINE */}
      {tab === 'timeline' && (
        <div className="space-y-3">
          <Notice tone="info">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-4 w-4" /> Institution Date (Asia/Kolkata): <strong>{ws.institutionDate}</strong>
            </span>
          </Notice>
          {ws.milestones.length === 0 ? (
            <EmptyState title="Timeline empty" description="Approved milestones will appear on the project schedule." />
          ) : (
            <div className="space-y-3">
              {[...ws.milestones]
                .sort((a, b) => (a.startsOn ?? a.dueOn ?? '').localeCompare(b.startsOn ?? b.dueOn ?? ''))
                .map((ms) => (
                  <Card key={ms.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Flag className="h-3.5 w-3.5 text-[var(--accent)]" />
                        <span className="font-semibold text-[var(--ink)]">{ms.title}</span>
                        <Badge tone={MS_STATE_TONE[ms.state]}>{MS_STATE_LABEL[ms.state]}</Badge>
                        {ms.overdue && <Badge tone="danger">Overdue</Badge>}
                      </div>
                      <div className="text-xs text-[var(--muted)]">
                        {formatDate(ms.startsOn)} → {formatDate(ms.dueOn)} ·{' '}
                        {ms.progressPercent === null ? 'Not Yet Planned' : `${ms.progressPercent}% certified`}
                      </div>
                    </div>
                    <Button size="sm" variant="secondary" onClick={() => setSelectedMsId(ms.id)}>
                      Inspect
                    </Button>
                  </Card>
                ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PROPOSALS & MODIFICATIONS */}
      {tab === 'proposals' && (
        <div className="space-y-3">
          {ws.proposals.length === 0 ? (
            <EmptyState title="No milestone proposals" description="Students can propose new milestones or modifications to approved milestones." />
          ) : (
            ws.proposals.map((p) => (
              <Card key={p.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={p.state === 'approved' ? 'success' : p.state === 'submitted' ? 'accent' : 'neutral'}>
                      {PROP_LABEL[p.state] ?? p.state}
                    </Badge>
                    <Badge tone="neutral">{p.targetMilestoneId ? 'Modification Request' : 'New Proposal'}</Badge>
                    <span className="text-xs text-[var(--muted)]">
                      By {p.authorName} · Rev {p.revision}
                    </span>
                  </div>
                  <h3 className="font-semibold text-[var(--ink)]">{p.draft.title || 'Untitled Draft'}</h3>
                  <p className="text-xs text-[var(--muted)]">
                    {formatDate(p.draft.startsOn)} → {formatDate(p.draft.dueOn)} · {p.draft.taskIds.length} task(s)
                  </p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => openProposalModal(p)}>
                  {isMentor && p.state === 'submitted' ? 'Review Proposal' : 'Inspect'}
                </Button>
              </Card>
            ))
          )}
        </div>
      )}

      {/* TAB 4: COMPLETION REVIEWS (Mentor) */}
      {tab === 'completions' && isMentor && (
        <div className="space-y-3">
          {pendingCompletions.length === 0 ? (
            <EmptyState title="No milestones awaiting completion review" description="When a Team Leader submits a completed milestone, it appears here." />
          ) : (
            pendingCompletions.map((ms) => {
              const latestSub = ms.completions[0];
              return (
                <Card key={ms.id} className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <Badge tone="accent">Awaiting Completion Approval</Badge>
                      <h3 className="mt-1 font-display text-lg font-bold text-[var(--ink)]">{ms.title}</h3>
                      {latestSub && (
                        <p className="text-xs text-[var(--muted)]">
                          Submitted by {latestSub.submittedByName} · {formatDateTime(latestSub.submittedAt)}
                        </p>
                      )}
                    </div>
                    <Button
                      size="sm"
                      onClick={() => {
                        setCompRevMs(ms);
                        setCompFeedback('');
                        setModalError('');
                      }}
                    >
                      <ClipboardCheck className="h-4 w-4" /> Review Completion
                    </Button>
                  </div>
                  {latestSub && <p className="text-sm text-[var(--muted)]">{latestSub.summary}</p>}
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* TAB 5: EXTENSIONS */}
      {tab === 'extensions' && (
        <div className="space-y-3">
          {allExtensions.length === 0 ? (
            <EmptyState title="No deadline extension requests" description="Students can request milestone deadline extensions from Milestone Details." />
          ) : (
            allExtensions.map((ext) => (
              <Card key={ext.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={ext.state === 'approved' ? 'success' : ext.state === 'pending' ? 'accent' : 'danger'}>
                      {ext.state}
                    </Badge>
                    <span className="font-semibold text-[var(--ink)]">{ext.milestoneTitle}</span>
                  </div>
                  <div className="text-xs text-[var(--muted)]">
                    Current: {formatDate(ext.currentDueOn)} → Requested: {formatDate(ext.requestedDueOn)}
                    {ext.approvedDueOn ? ` · Approved: ${formatDate(ext.approvedDueOn)}` : ''} · By {ext.requestedByName}
                  </div>
                  <div className="text-xs text-[var(--muted)]">Reason: {ext.reason}</div>
                </div>
                {isMentor && ext.state === 'pending' && (
                  <Button
                    size="sm"
                    onClick={() => {
                      setExtRev(ext);
                      setExtRevDue(ext.requestedDueOn);
                      setExtRevReason('');
                      setModalError('');
                    }}
                  >
                    Review Request
                  </Button>
                )}
              </Card>
            ))
          )}
        </div>
      )}

      {/* TAB 6: HISTORY */}
      {tab === 'history' && (
        <div className="space-y-2">
          {ws.history.length === 0 && ws.linkHistory.length === 0 ? (
            <EmptyState title="No milestone history yet" description="Milestone actions and link changes will appear here." />
          ) : (
            ws.history.map((h, i) => (
              <Card key={i} className="p-3 text-xs">
                <div className="font-semibold text-[var(--ink)]">{h.summary}</div>
                {h.reason && <div className="text-[var(--muted)]">Reason: {h.reason}</div>}
                <div className="text-[var(--muted)]">
                  {h.actor} · {formatDateTime(h.createdAt)}
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* Official Milestone Detail Modal */}
      <Modal
        open={Boolean(selectedMs)}
        onClose={() => {
          setSelectedMsId('');
          setSearchParams({}, { replace: true });
        }}
        title={selectedMs?.title ?? 'Milestone Details'}
        description={
          selectedMs
            ? `${MS_STATE_LABEL[selectedMs.state]} · ${formatDate(selectedMs.startsOn)} → ${formatDate(selectedMs.dueOn)}`
            : ''
        }
      >
        {selectedMs && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-2">
              <Badge tone={MS_STATE_TONE[selectedMs.state]}>{MS_STATE_LABEL[selectedMs.state]}</Badge>
              <Badge tone="neutral">
                {selectedMs.progressPercent === null ? 'Not Yet Planned' : `${selectedMs.progressPercent}% certified`}
              </Badge>
              {selectedMs.overdue && <Badge tone="danger">Overdue</Badge>}
              {selectedMs.blocked && <Badge tone="danger">Blocked</Badge>}
              {selectedMs.needsReassessment && <Badge tone="danger">Needs Reassessment</Badge>}
            </div>

            {selectedMs.description && <p className="text-[var(--muted)]">{selectedMs.description}</p>}
            {selectedMs.outcomes && (
              <div className="rounded-xl border border-[var(--border)] p-3 text-xs">
                <strong>Expected Outcomes:</strong> {selectedMs.outcomes}
              </div>
            )}

            {/* Linked Official Tasks */}
            <div className="space-y-2 rounded-xl border border-[var(--border)] p-3">
              <div className="flex items-center justify-between">
                <strong className="text-xs">Linked Official Tasks ({selectedMs.tasks.length})</strong>
                {isMentor && (
                  <div className="flex items-center gap-2">
                    <Select
                      aria-label="Select task to link"
                      value={linkTaskId}
                      onChange={(e) => setLinkTaskId(e.target.value)}
                      className="w-44 text-xs"
                    >
                      <option value="">Link task...</option>
                      {ws.availableTasks
                        .filter((t) => !t.milestoneId)
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.title} ({t.points} pts)
                          </option>
                        ))}
                    </Select>
                    <Button
                      size="sm"
                      disabled={busy || !linkTaskId}
                      onClick={() =>
                        void runAction(
                          { action: 'linkTask', id: selectedMs.id, revision: selectedMs.revision, taskId: linkTaskId },
                          'Task linked to milestone.',
                          false,
                        ).then(() => setLinkTaskId(''))
                      }
                    >
                      Link
                    </Button>
                  </div>
                )}
              </div>
              {selectedMs.tasks.length === 0 ? (
                <p className="text-xs text-[var(--muted)]">No official tasks linked yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {selectedMs.tasks.map((t) => (
                    <div key={t.id} className="flex items-center justify-between rounded-lg bg-[var(--surface-muted)] px-2.5 py-1.5 text-xs">
                      <div>
                        <span className="font-semibold">{t.title}</span> · {t.points} pts · {t.state}
                        {t.evidenceCount > 0 && ` · ${t.verifiedEvidenceCount}/${t.evidenceCount} evidence verified`}
                      </div>
                      {isMentor && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setReasonText('');
                            setReasonModal({
                              title: 'Remove Linked Task',
                              description: `Remove "${t.title}" from "${selectedMs.title}"? The underlying official task will be preserved.`,
                              payload: { action: 'unlinkTask', id: selectedMs.id, revision: selectedMs.revision, taskId: t.id },
                              confirmLabel: 'Remove Link',
                            });
                          }}
                        >
                          Unlink
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--border)] pt-3">
              {isStudent && selectedMs.state !== 'completed' && (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setExtMs(selectedMs);
                      setExtDue(selectedMs.dueOn ?? ws.institutionDate);
                      setExtReason('');
                      setModalError('');
                    }}
                  >
                    Request Extension
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setSelectedMsId('');
                      openCreateProposal(selectedMs);
                    }}
                  >
                    Propose Modification
                  </Button>
                </>
              )}
              {isStudent && ws.isLeader && selectedMs.readyForCompletion && (
                <Button
                  size="sm"
                  onClick={() => {
                    setCompSubMs(selectedMs);
                    setCompSummary('');
                    setCompOutcomes('');
                    setCompLimitations('');
                    setModalError('');
                  }}
                >
                  Submit Milestone Completion
                </Button>
              )}
              {isMentor && selectedMs.state === 'completed' && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setReasonText('');
                    setReasonModal({
                      title: 'Reopen Completed Milestone',
                      description: `Reopen "${selectedMs.title}"? Historical completion records are preserved.`,
                      payload: { action: 'reopen', id: selectedMs.id, revision: selectedMs.revision },
                      confirmLabel: 'Reopen Milestone',
                    });
                  }}
                >
                  <RotateCcw className="h-4 w-4" /> Reopen Milestone
                </Button>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Proposal / Mentor Create / Review Modal */}
      <Modal
        open={Boolean(editorMode)}
        onClose={() => {
          if (!busy) setEditorMode(null);
        }}
        title={
          editorMode === 'mentorCreate'
            ? 'Create Official Milestone'
            : editorMode === 'createProposal'
              ? editorRecord.targetMilestoneId
                ? 'Propose Milestone Modification'
                : 'Propose New Milestone'
              : 'Milestone Proposal'
        }
        description={`${ws.team} · ${ws.title}`}
      >
        {editorMode && (
          <div className="space-y-4">
            {modalError && <Notice tone="error">{modalError}</Notice>}
            <fieldset
              disabled={
                busy ||
                isAdmin ||
                (editorMode === 'proposal' &&
                  (selectedProposal?.state === 'approved' ||
                    selectedProposal?.state === 'cancelled' ||
                    (selectedProposal?.state === 'submitted' && isStudent)))
              }
              className="space-y-3"
            >
              <Field label="Milestone Title">
                <Input
                  value={editorBody.title}
                  onChange={(e) => setEditorBody({ ...editorBody, title: e.target.value })}
                />
              </Field>
              <Field label="Description">
                <Textarea
                  rows={2}
                  value={editorBody.description}
                  onChange={(e) => setEditorBody({ ...editorBody, description: e.target.value })}
                />
              </Field>
              <Field label="Expected Outcomes">
                <Textarea
                  rows={2}
                  value={editorBody.outcomes}
                  onChange={(e) => setEditorBody({ ...editorBody, outcomes: e.target.value })}
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Start Date">
                  <Input
                    type="date"
                    value={editorBody.startsOn}
                    onChange={(e) => setEditorBody({ ...editorBody, startsOn: e.target.value })}
                  />
                </Field>
                <Field label="Target Deadline">
                  <Input
                    type="date"
                    value={editorBody.dueOn}
                    onChange={(e) => setEditorBody({ ...editorBody, dueOn: e.target.value })}
                  />
                </Field>
                <Field label="Roadmap Order">
                  <Input
                    type="number"
                    min={1}
                    max={1000}
                    value={editorBody.position}
                    onChange={(e) => setEditorBody({ ...editorBody, position: Number(e.target.value) || 1 })}
                  />
                </Field>
              </div>

              {ws.availableTasks.length > 0 && (
                <div className="space-y-1.5 rounded-xl border border-[var(--border)] p-3">
                  <span className="text-xs font-semibold">Link Approved Official Tasks</span>
                  <div className="max-h-28 space-y-1 overflow-y-auto">
                    {ws.availableTasks
                      .filter((t) => !t.milestoneId || t.milestoneId === editorRecord.targetMilestoneId || editorBody.taskIds.includes(t.id))
                      .map((t) => (
                        <label key={t.id} className="flex items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={editorBody.taskIds.includes(t.id)}
                            onChange={(e) =>
                              setEditorBody((prev) => ({
                                ...prev,
                                taskIds: e.target.checked
                                  ? [...prev.taskIds, t.id]
                                  : prev.taskIds.filter((id) => id !== t.id),
                              }))
                            }
                          />
                          <span>
                            {t.title} ({t.points} pts · {t.state})
                          </span>
                        </label>
                      ))}
                  </div>
                </div>
              )}

              {ws.milestones.filter((m) => m.id !== editorRecord.targetMilestoneId).length > 0 && (
                <div className="space-y-1.5 rounded-xl border border-[var(--border)] p-3">
                  <span className="text-xs font-semibold">Prerequisite Milestones</span>
                  <div className="max-h-24 space-y-1 overflow-y-auto">
                    {ws.milestones
                      .filter((m) => m.id !== editorRecord.targetMilestoneId)
                      .map((m) => (
                        <label key={m.id} className="flex items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={editorBody.dependencyIds.includes(m.id)}
                            onChange={(e) =>
                              setEditorBody((prev) => ({
                                ...prev,
                                dependencyIds: e.target.checked
                                  ? [...prev.dependencyIds, m.id]
                                  : prev.dependencyIds.filter((id) => id !== m.id),
                              }))
                            }
                          />
                          <span>{m.title}</span>
                        </label>
                      ))}
                  </div>
                </div>
              )}
            </fieldset>

            {editorMode === 'createProposal' && editorRecord.targetMilestoneId && (
              <Field label="Modification Reason (minimum 3 characters)">
                <Textarea rows={2} value={editorReason} onChange={(e) => setEditorReason(e.target.value)} />
              </Field>
            )}

            {editorMode === 'createProposal' && isStudent && (
              <div className="flex justify-end">
                <Button
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      {
                        action: 'createProposal',
                        targetMilestoneId: editorRecord.targetMilestoneId,
                        body: editorBody,
                        reason: editorReason,
                      },
                      'Milestone draft created.',
                    )
                  }
                >
                  Save Draft
                </Button>
              </div>
            )}

            {editorMode === 'mentorCreate' && isMentor && (
              <div className="flex justify-end">
                <Button
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      { action: 'mentorCreate', body: editorBody },
                      'Official milestone created.',
                    )
                  }
                >
                  Create Official Milestone
                </Button>
              </div>
            )}

            {editorMode === 'proposal' && selectedProposal && (
              <div className="space-y-3">
                {isStudent && ['draft', 'corrections', 'rejected'].includes(selectedProposal.state) && (
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          { action: 'cancelProposal', id: selectedProposal.id, revision: selectedProposal.revision },
                          'Proposal cancelled.',
                        )
                      }
                    >
                      Cancel Draft
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          { action: 'saveProposal', id: selectedProposal.id, revision: selectedProposal.revision, body: editorBody },
                          'Draft saved.',
                        )
                      }
                    >
                      Save Draft
                    </Button>
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          { action: 'submitProposal', id: selectedProposal.id, revision: selectedProposal.revision, body: editorBody },
                          'Milestone proposal submitted for mentor review.',
                        )
                      }
                    >
                      Submit for Review
                    </Button>
                  </div>
                )}

                {isMentor && selectedProposal.state === 'submitted' && (
                  <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-3">
                    <Field label="Review Reason / Change Summary (required for Modify & Approve, Request Changes, and Deny)">
                      <Textarea rows={2} value={editorReason} onChange={(e) => setEditorReason(e.target.value)} />
                    </Field>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          void runAction(
                            {
                              action: 'reviewProposal',
                              id: selectedProposal.id,
                              revision: selectedProposal.revision,
                              versionId: latestVersionFor(selectedProposal)?.id,
                              decision: 'rejected',
                              reason: editorReason,
                            },
                            'Milestone proposal denied.',
                          )
                        }
                      >
                        Deny
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          void runAction(
                            {
                              action: 'reviewProposal',
                              id: selectedProposal.id,
                              revision: selectedProposal.revision,
                              versionId: latestVersionFor(selectedProposal)?.id,
                              decision: 'corrections',
                              reason: editorReason,
                            },
                            'Changes requested from student.',
                          )
                        }
                      >
                        Request Changes
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          void runAction(
                            {
                              action: 'reviewProposal',
                              id: selectedProposal.id,
                              revision: selectedProposal.revision,
                              versionId: latestVersionFor(selectedProposal)?.id,
                              decision: 'modify_approve',
                              reason: editorReason,
                              body: editorBody,
                            },
                            'Milestone proposal modified and approved.',
                          )
                        }
                      >
                        Modify &amp; Approve
                      </Button>
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void runAction(
                            {
                              action: 'reviewProposal',
                              id: selectedProposal.id,
                              revision: selectedProposal.revision,
                              versionId: latestVersionFor(selectedProposal)?.id,
                              decision: 'approve',
                              reason: editorReason,
                            },
                            'Milestone proposal approved.',
                          )
                        }
                      >
                        Approve
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Completion Submission Modal (Team Leader) */}
      <Modal
        open={Boolean(compSubMs)}
        onClose={() => {
          if (!busy) setCompSubMs(null);
        }}
        title="Submit Milestone Completion"
        description={compSubMs ? `Submit "${compSubMs.title}" for mentor completion approval.` : ''}
      >
        {compSubMs && (
          <form
            className="space-y-3"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void runAction(
                {
                  action: 'submitCompletion',
                  id: compSubMs.id,
                  revision: compSubMs.revision,
                  summary: compSummary,
                  outcomesAchieved: compOutcomes,
                  limitations: compLimitations,
                },
                'Milestone completion submitted for mentor review.',
              );
            }}
          >
            {modalError && <Notice tone="error">{modalError}</Notice>}
            <Field label="Completion Summary">
              <Textarea required rows={3} value={compSummary} onChange={(e) => setCompSummary(e.target.value)} />
            </Field>
            <Field label="Outcomes Achieved">
              <Textarea rows={2} value={compOutcomes} onChange={(e) => setCompOutcomes(e.target.value)} />
            </Field>
            <Field label="Remaining Limitations (optional)">
              <Textarea rows={2} value={compLimitations} onChange={(e) => setCompLimitations(e.target.value)} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setCompSubMs(null)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || compSummary.trim().length < 3}>
                Submit Completion
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Mentor Completion Review Modal */}
      <Modal
        open={Boolean(compRevMs)}
        onClose={() => {
          if (!busy) setCompRevMs(null);
        }}
        title="Review Milestone Completion"
        description={compRevMs ? `Approve completion or request corrections for "${compRevMs.title}".` : ''}
      >
        {compRevMs && (
          <div className="space-y-4">
            {modalError && <Notice tone="error">{modalError}</Notice>}
            {compRevMs.completions[0] && (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-3 text-xs space-y-1">
                <div>
                  <strong>Submitted by:</strong> {compRevMs.completions[0].submittedByName} ·{' '}
                  {formatDateTime(compRevMs.completions[0].submittedAt)}
                </div>
                <div>
                  <strong>Summary:</strong> {compRevMs.completions[0].summary}
                </div>
                <div>
                  <strong>Tasks Certified:</strong> {compRevMs.certifiedTaskCount}/{compRevMs.taskCount} ({compRevMs.certifiedPoints} pts)
                </div>
              </div>
            )}
            <Field label="Mentor Feedback (required to request corrections)">
              <Textarea rows={3} value={compFeedback} onChange={(e) => setCompFeedback(e.target.value)} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void runAction(
                    {
                      action: 'reviewCompletion',
                      id: compRevMs.id,
                      revision: compRevMs.revision,
                      decision: 'corrections',
                      feedback: compFeedback,
                    },
                    'Completion corrections requested.',
                  )
                }
              >
                Request Corrections
              </Button>
              <Button
                disabled={busy}
                onClick={() =>
                  void runAction(
                    {
                      action: 'reviewCompletion',
                      id: compRevMs.id,
                      revision: compRevMs.revision,
                      decision: 'approved',
                      feedback: compFeedback,
                    },
                    'Milestone completion approved.',
                  )
                }
              >
                <CheckCircle2 className="h-4 w-4" /> Approve Completion
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Extension Request Modal (Student) */}
      <Modal
        open={Boolean(extMs)}
        onClose={() => {
          if (!busy) setExtMs(null);
        }}
        title="Request Deadline Extension"
        description={extMs ? `Current deadline for "${extMs.title}": ${formatDate(extMs.dueOn)}` : ''}
      >
        {extMs && (
          <form
            className="space-y-3"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void runAction(
                {
                  action: 'requestExtension',
                  id: extMs.id,
                  revision: extMs.revision,
                  requestedDueOn: extDue,
                  reason: extReason,
                },
                'Deadline extension requested.',
              );
            }}
          >
            {modalError && <Notice tone="error">{modalError}</Notice>}
            <Field label="Requested New Deadline">
              <Input type="date" required value={extDue} onChange={(e) => setExtDue(e.target.value)} />
            </Field>
            <Field label="Reason">
              <Textarea required rows={3} value={extReason} onChange={(e) => setExtReason(e.target.value)} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setExtMs(null)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                Submit Request
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Extension Review Modal (Mentor) */}
      <Modal
        open={Boolean(extRev)}
        onClose={() => {
          if (!busy) setExtRev(null);
        }}
        title="Review Deadline Extension"
        description={extRev ? `${extRev.milestoneTitle} · Requested: ${formatDate(extRev.requestedDueOn)}` : ''}
      >
        {extRev && (
          <div className="space-y-3">
            {modalError && <Notice tone="error">{modalError}</Notice>}
            <div className="rounded-xl border border-[var(--border)] p-3 text-xs">
              <strong>Student Reason:</strong> {extRev.reason}
            </div>
            <Field label="Approved Deadline (editable for modified deadline)">
              <Input type="date" value={extRevDue} onChange={(e) => setExtRevDue(e.target.value)} />
            </Field>
            <Field label="Decision Reason (required for modified deadline or denial)">
              <Textarea rows={2} value={extRevReason} onChange={(e) => setExtRevReason(e.target.value)} />
            </Field>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void runAction(
                    { action: 'reviewExtension', extensionId: extRev.id, decision: 'rejected', reason: extRevReason },
                    'Extension request denied.',
                  )
                }
              >
                Deny
              </Button>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void runAction(
                    {
                      action: 'reviewExtension',
                      extensionId: extRev.id,
                      decision: 'modify_approve',
                      approvedDueOn: extRevDue,
                      reason: extRevReason,
                    },
                    'Approved modified deadline.',
                  )
                }
              >
                Approve Modified Date
              </Button>
              <Button
                disabled={busy}
                onClick={() =>
                  void runAction(
                    { action: 'reviewExtension', extensionId: extRev.id, decision: 'approve', reason: extRevReason },
                    'Deadline extension approved.',
                  )
                }
              >
                Approve Requested Date
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Reason Modal (Reopen / Unlink) */}
      <Modal
        open={Boolean(reasonModal)}
        onClose={() => {
          if (!busy) setReasonModal(null);
        }}
        title={reasonModal?.title ?? 'Reason Required'}
        description={reasonModal?.description ?? ''}
      >
        {reasonModal && (
          <form
            className="space-y-3"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void runAction({ ...reasonModal.payload, reason: reasonText.trim() }, 'Updated.');
            }}
          >
            {modalError && <Notice tone="error">{modalError}</Notice>}
            <Field label="Reason (minimum 3 characters)">
              <Textarea required minLength={3} rows={3} value={reasonText} onChange={(e) => setReasonText(e.target.value)} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setReasonModal(null)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || reasonText.trim().length < 3}>
                {reasonModal.confirmLabel}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
