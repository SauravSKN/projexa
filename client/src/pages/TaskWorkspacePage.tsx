import { useCallback, useEffect, useMemo, useState, type DragEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Lock,
  MessageSquare,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import type {
  EvidenceItem,
  OfficialTask,
  PersonalTodo,
  Role,
  TaskBody,
  TaskPriority,
  TaskProjectSummary,
  TaskProposal,
  TaskStage,
  TaskWorkspace,
} from '../../../packages/contracts';
import { EvidenceLibraryView, TaskEvidenceSection } from '../features/evidence/EvidenceComponents';
import {
  Avatar,
  Badge,
  Button,
  Card,
  DataTable,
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
  Textarea,
} from '../components/ui';
import { api, messageFor } from '../services/api';

const STAGES: TaskStage[] = ['todo', 'in_progress', 'in_review', 'completed'];

const STAGE_LABEL: Record<string, string> = {
  todo: 'To Do',
  in_progress: 'In Progress',
  in_review: 'In Review',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

const STAGE_TONE: Record<string, 'neutral' | 'accent' | 'success' | 'danger'> = {
  todo: 'neutral',
  in_progress: 'accent',
  in_review: 'accent',
  completed: 'success',
  cancelled: 'danger',
};

const PRIORITY_TONE: Record<TaskPriority, 'neutral' | 'accent' | 'danger'> = {
  low: 'neutral',
  normal: 'neutral',
  high: 'accent',
  urgent: 'danger',
};

const PROPOSAL_LABEL: Record<string, string> = {
  draft: 'Draft',
  submitted: 'Pending Mentor Review',
  corrections: 'Changes Requested',
  rejected: 'Denied',
  certified: 'Approved',
  cancelled: 'Cancelled',
};

const PROPOSAL_TONE: Record<string, 'neutral' | 'accent' | 'success' | 'danger'> = {
  draft: 'neutral',
  submitted: 'accent',
  corrections: 'danger',
  rejected: 'danger',
  certified: 'success',
  cancelled: 'neutral',
};

const EMPTY_BODY: TaskBody = {
  title: '',
  description: '',
  outcome: '',
  effort: '',
  deliverables: '',
  evidence: '',
  priority: 'normal',
  start: '',
  due: '',
  points: 10,
  owners: [],
  dependencies: [],
};

const ACADEMIC_FIELD_LABELS: Array<[keyof TaskBody, string]> = [
  ['description', 'Description'],
  ['outcome', 'Expected Outcome'],
  ['effort', 'Estimated Effort / Acceptance Criteria'],
  ['deliverables', 'Expected Deliverables'],
  ['evidence', 'Evidence Requirements'],
];

function formatDateTime(d?: string | null) {
  if (!d) return '';
  return new Date(d).toLocaleString();
}

export function TaskWorkspacePage({ role }: { role: Role }) {
  const { projectId } = useParams();
  if (!projectId) {
    return <TaskProjectsIndex role={role} />;
  }
  return <ProjectTaskBoard key={projectId} projectId={projectId} role={role} />;
}

function TaskProjectsIndex({ role }: { role: Role }) {
  const [projects, setProjects] = useState<TaskProjectSummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback((signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    api
      .taskProjects(signal)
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

  if (loading) return <LoadingState label="Loading project task workspaces..." />;
  if (error) return <ErrorState message={error} onRetry={() => load()} />;

  const basePath = role === 'student' ? '/student/work' : role === 'mentor' ? '/mentor/tasks' : '/admin/tasks';

  if (role === 'student' && projects && projects.length === 1) {
    return <Navigate to={`${basePath}/${projects[0].id}${window.location.search}`} replace />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[var(--ink)]">
          {role === 'student' ? 'Tasks & My To-Do' : 'Project Tasks & Review Queues'}
        </h1>
        <p className="text-sm text-[var(--muted)]">
          {role === 'student'
            ? 'Task planning opens once your project proposal is approved by your mentor.'
            : 'Select an approved project to review task proposals, certify completions, or monitor Kanban progress.'}
        </p>
      </div>

      {!projects || projects.length === 0 ? (
        <EmptyState
          title="No approved projects available"
          description={
            role === 'student'
              ? 'Once your team proposal is approved, your My To-Do list and Team Kanban will appear here.'
              : 'Approved projects assigned to you will appear here for task proposal and completion reviews.'
          }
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
                  <Badge tone="neutral">{p.total} official tasks</Badge>
                  <Badge tone="success">{p.completed} certified</Badge>
                  {p.pending + p.changes > 0 && (
                    <Badge tone="accent">{p.pending + p.changes} proposal reviews</Badge>
                  )}
                  {p.inReview > 0 && <Badge tone="accent">{p.inReview} completion reviews</Badge>}
                  {p.needsReassignment > 0 && <Badge tone="danger">{p.needsReassignment} needs reassignment</Badge>}
                </div>
              </div>
              <div className="flex items-center justify-between border-t border-[var(--border)] pt-3">
                <span className="text-xs text-[var(--muted)]">Mentor: {p.mentorName}</span>
                <Link
                  to={`${basePath}/${p.id}`}
                  className="arrow-cta inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-primary)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:-translate-y-[1px] hover:bg-[var(--accent-hover)] hover:shadow-[var(--shadow-btn-hover)]"
                >
                  Open Workspace
                </Link>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

type WorkspaceTab = 'mytodo' | 'kanban' | 'proposals' | 'evidence' | 'reviews';

function ProjectTaskBoard({ projectId, role }: { projectId: string; role: Role }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [workspace, setWorkspace] = useState<TaskWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [busy, setBusy] = useState(false);

  const isStudent = role === 'student';
  const isMentor = role === 'mentor';
  const isAdmin = role === 'admin';

  const [evidenceScope, setEvidenceScope] = useState<'personal' | 'team'>(() =>
    searchParams.get('tab') === 'team_evidence' || !isStudent ? 'team' : 'personal',
  );
  const [reviewSubTab, setReviewSubTab] = useState<'completions' | 'evidence'>(() =>
    searchParams.get('tab') === 'evidence_reviews' ? 'evidence' : 'completions',
  );
  const [privateExpanded, setPrivateExpanded] = useState(() => searchParams.get('tab') === 'private');

  const [activeTab, setActiveTab] = useState<WorkspaceTab>(() => {
    const qTab = searchParams.get('tab');
    if (qTab === 'evidence' || qTab === 'personal_evidence' || qTab === 'team_evidence') {
      return isMentor ? 'reviews' : 'evidence';
    }
    if (qTab === 'evidence_reviews' || qTab === 'completions' || qTab === 'reviews') {
      return isMentor ? 'reviews' : 'mytodo';
    }
    if (qTab === 'private') return isStudent ? 'mytodo' : 'kanban';
    if (qTab === 'proposals' || qTab === 'kanban') return qTab;
    return isStudent ? 'mytodo' : isMentor ? 'proposals' : 'kanban';
  });
  const [displayMode, setDisplayMode] = useState<'board' | 'list'>('board');
  const [showCancelled, setShowCancelled] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [proposalFilter, setProposalFilter] = useState(() => (role === 'mentor' ? 'submitted' : ''));

  // Selected task detail modal
  const [selectedTaskId, setSelectedTaskId] = useState<string>(() => searchParams.get('item') ?? '');
  const [detailTab, setDetailTab] = useState<'info' | 'evidence' | 'subtasks' | 'comments' | 'history'>('info');
  const [newSubtask, setNewSubtask] = useState('');
  const [newComment, setNewComment] = useState('');

  // Completion submission modal (Student — Option C evidence selection)
  const [completionModalTask, setCompletionModalTask] = useState<OfficialTask | null>(null);
  const [completionSummary, setCompletionSummary] = useState('');
  const [completionEvidenceList, setCompletionEvidenceList] = useState<EvidenceItem[]>([]);
  const [completionEvidenceLoading, setCompletionEvidenceLoading] = useState(false);
  const [selectedEvidenceVersionIds, setSelectedEvidenceVersionIds] = useState<string[]>([]);

  // Completion review modal (Mentor)
  const [completionReviewTask, setCompletionReviewTask] = useState<OfficialTask | null>(null);
  const [completionFeedback, setCompletionFeedback] = useState('');

  // Reasoned action modals (blocked move / reopen / cancel)
  const [reasonModal, setReasonModal] = useState<{
    title: string;
    description: string;
    payload: Record<string, unknown>;
    confirmLabel: string;
  } | null>(null);
  const [reasonText, setReasonText] = useState('');

  // Editor modal (create draft, edit/review proposal, mentorAssign, todoSave)
  const [editorMode, setEditorMode] = useState<'create' | 'proposal' | 'mentorAssign' | 'todoSave' | null>(null);
  const [editorRecord, setEditorRecord] = useState<{ id?: string; revision?: number; completed?: boolean }>({});
  const [editorBody, setEditorBody] = useState<TaskBody>(EMPTY_BODY);
  const [mentorSubtasksText, setMentorSubtasksText] = useState('');
  const [reviewReason, setReviewReason] = useState('');
  const [modalError, setModalError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const loadWorkspace = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      api
        .taskWorkspace(projectId, signal)
        .then((res) => {
          if (!signal?.aborted) setWorkspace(res);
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
    loadWorkspace(ctrl.signal);
    return () => ctrl.abort();
  }, [loadWorkspace]);

  const runAction = async (payload: Record<string, unknown>, successMessage: string, closeEditor = true) => {
    setBusy(true);
    setModalError('');
    setFlash('');
    setError('');
    try {
      await api.taskAction(projectId, payload);
      setFlash(successMessage);
      if (closeEditor) setEditorMode(null);
      setReasonModal(null);
      setReasonText('');
      setCompletionModalTask(null);
      setCompletionSummary('');
      setSelectedEvidenceVersionIds([]);
      setCompletionReviewTask(null);
      setCompletionFeedback('');
      loadWorkspace();
    } catch (err) {
      const msg = messageFor(err);
      const hasActiveModal = Boolean(editorMode || reasonModal || completionModalTask || completionReviewTask);
      if (hasActiveModal) {
        setModalError(msg);
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const selectedTask = useMemo(
    () => workspace?.tasks.find((t) => t.id === selectedTaskId) ?? null,
    [workspace, selectedTaskId],
  );

  const selectedProposal = useMemo(
    () => workspace?.proposals.find((p) => p.id === editorRecord.id) ?? null,
    [workspace, editorRecord.id],
  );

  const memberName = useCallback(
    (id: string) => workspace?.members.find((m) => m.id === id)?.name ?? 'Former member',
    [workspace],
  );

  const myAssignedTasks = useMemo(() => {
    if (!workspace) return [];
    return workspace.tasks.filter(
      (t) => t.state !== 'cancelled' && t.taskOwners.some((o) => o.id === workspace.actor && o.share > 0),
    );
  }, [workspace]);

  const filteredTasks = useMemo(() => {
    if (!workspace) return [];
    const q = search.trim().toLowerCase();
    return workspace.tasks.filter((t) => {
      if (!showCancelled && t.state === 'cancelled') return false;
      if (stageFilter && t.state !== stageFilter) return false;
      if (q && !t.body.title.toLowerCase().includes(q) && !t.body.description.toLowerCase().includes(q)) return false;
      if (priorityFilter && t.body.priority !== priorityFilter) return false;
      if (ownerFilter && !t.body.owners.some((o) => o.id === ownerFilter)) return false;
      return true;
    });
  }, [workspace, showCancelled, stageFilter, search, priorityFilter, ownerFilter]);

  const filteredProposals = useMemo(() => {
    if (!workspace) return [];
    return workspace.proposals.filter((p) => !proposalFilter || p.state === proposalFilter);
  }, [workspace, proposalFilter]);

  const pendingProposals = useMemo(
    () => (workspace?.proposals ?? []).filter((p) => p.state === 'submitted'),
    [workspace],
  );

  const pendingCompletions = useMemo(
    () => (workspace?.tasks ?? []).filter((t) => t.state === 'in_review'),
    [workspace],
  );

  if (loading && !workspace) return <LoadingState label="Loading task workspace..." />;
  if (error && !workspace) return <ErrorState message={error} onRetry={() => loadWorkspace()} />;
  if (!workspace) return null;

  const shareTotal = editorBody.owners.reduce((sum, o) => sum + o.share, 0);
  const completionCorrectionTasks = myAssignedTasks.filter(
    (t) => t.state === 'in_progress' && Boolean(t.completion_feedback),
  );
  const returnedProposals = workspace.proposals.filter((p) => ['corrections', 'rejected'].includes(p.state));

  const validateEditor = (opts: {
    requireDescription?: boolean;
    requireMentorScoring?: boolean;
    requireReviewReason?: boolean;
  }) => {
    const errs: Record<string, string> = {};
    if (editorBody.title.trim().length < 3) {
      errs.title = 'Task title must be at least 3 characters.';
    }
    if (opts.requireDescription && editorBody.description.trim().length < 3) {
      errs.description = 'Short description must be at least 3 characters.';
    }
    if (opts.requireMentorScoring) {
      const pts = Number(editorBody.points);
      if (!Number.isInteger(pts) || pts < 1 || pts > 10000) {
        errs.points = 'Task points must be a whole number between 1 and 10,000.';
      }
      if (editorBody.owners.length === 0 || shareTotal !== 100) {
        errs.owners = 'Assigned member shares must total exactly 100%.';
      }
    }
    if (opts.requireReviewReason && reviewReason.trim().length < 3) {
      errs.reviewReason = 'Mentor remarks (at least 3 characters) are required for this action.';
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const openCreateDraft = () => {
    setEditorBody({
      ...EMPTY_BODY,
      owners: [{ id: workspace.actor, share: 100 }],
    });
    setEditorRecord({});
    setModalError('');
    setFieldErrors({});
    setEditorMode('create');
  };

  const openMentorAssign = () => {
    const members = workspace.members;
    const base = members.length ? Math.floor(100 / members.length) : 0;
    const rem = members.length ? 100 - base * members.length : 0;
    setEditorBody({
      ...EMPTY_BODY,
      points: 10,
      owners: members.map((m, idx) => ({ id: m.id, share: base + (idx === 0 ? rem : 0) })),
    });
    setEditorRecord({});
    setReviewReason('');
    setModalError('');
    setFieldErrors({});
    setEditorMode('mentorAssign');
  };

  const openProposalEditor = (p: TaskProposal) => {
    setEditorBody({
      ...EMPTY_BODY,
      ...p.draft,
      points: p.draft.points > 0 ? p.draft.points : (isMentor ? 10 : 0),
    });
    setEditorRecord({ id: p.id, revision: p.revision });
    setMentorSubtasksText('');
    setReviewReason('');
    setModalError('');
    setFieldErrors({});
    setEditorMode('proposal');
  };

  const openTodoEditor = (todo?: PersonalTodo) => {
    setEditorBody({
      ...EMPTY_BODY,
      title: todo?.title ?? '',
      description: todo?.description ?? '',
      due: todo?.due_date ?? '',
      priority: todo?.priority ?? 'normal',
    });
    setEditorRecord(todo ? { id: todo.id, revision: todo.revision, completed: todo.completed } : {});
    setModalError('');
    setFieldErrors({});
    setEditorMode('todoSave');
  };

  const splitEvenly = () => {
    const members = workspace.members;
    if (!members.length) return;
    const base = Math.floor(100 / members.length);
    const rem = 100 - base * members.length;
    setEditorBody((prev) => ({
      ...prev,
      owners: members.map((m, idx) => ({ id: m.id, share: base + (idx === 0 ? rem : 0) })),
    }));
  };

  const canMoveTask = (t: OfficialTask) => {
    if (isAdmin || t.state === 'cancelled') return false;
    if (isStudent) return t.body.owners.some((o) => o.id === workspace.actor);
    return isMentor;
  };

  const openCompletionModal = (t: OfficialTask) => {
    setCompletionModalTask(t);
    setCompletionSummary(t.completion_summary ?? '');
    setSelectedEvidenceVersionIds([]);
    setModalError('');
    setCompletionEvidenceLoading(true);
    api
      .evidenceList(new URLSearchParams({ taskId: t.id, scope: 'team' }))
      .then((res) => {
        setCompletionEvidenceList(res.items);
      })
      .catch((err) => {
        setModalError(messageFor(err));
      })
      .finally(() => {
        setCompletionEvidenceLoading(false);
      });
  };

  const requestMoveTask = (t: OfficialTask, dest: TaskStage, beforeId?: string) => {
    if (isStudent && dest === 'completed') {
      setError('Students cannot mark tasks completed directly. Submit work to In Review for mentor certification.');
      return;
    }
    if (isStudent && dest === 'in_review' && t.state !== 'in_review') {
      openCompletionModal(t);
      return;
    }
    const needsReason =
      isMentor && t.blocked.length > 0 && STAGES.indexOf(dest) > STAGES.indexOf(t.state as TaskStage);
    if (needsReason) {
      setReasonText('');
      setModalError('');
      setReasonModal({
        title: 'Blocked Task Exception Reason',
        description: `Moving "${t.body.title}" to ${STAGE_LABEL[dest]} requires a recorded mentor exception reason.`,
        payload: { action: 'move', id: t.id, revision: t.revision, state: dest, beforeId },
        confirmLabel: 'Confirm Move',
      });
      return;
    }
    void runAction(
      { action: 'move', id: t.id, revision: t.revision, state: dest, beforeId, reason: '' },
      `Task moved to ${STAGE_LABEL[dest]}.`,
      false,
    );
  };

  const handleDropOnColumn = (e: DragEvent, dest: TaskStage, beforeId?: string) => {
    e.preventDefault();
    e.stopPropagation();
    const draggedId = e.dataTransfer.getData('text/plain');
    const t = workspace.tasks.find((item) => item.id === draggedId);
    if (!t || t.id === beforeId || !canMoveTask(t)) return;
    requestMoveTask(t, dest, beforeId);
  };

  const latestVersionFor = (proposalId: string, revision: number) =>
    workspace.versions.find((v) => v.proposal_id === proposalId && v.revision === revision);

  const backHref = isStudent ? '/student/project' : isMentor ? '/mentor/tasks' : '/admin/projects';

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
            <span>{workspace.projectCode || 'PRJ'}</span>
            <span>·</span>
            <span>
              {workspace.team} {workspace.groupNumber ? `(Group ${workspace.groupNumber})` : ''}
            </span>
          </div>
          <h1 className="font-display text-2xl font-bold text-[var(--ink)]">{workspace.title}</h1>
          <p className="text-sm text-[var(--muted)]">
            {workspace.sessionLabel} · {workspace.department} · Mentor: {workspace.mentorName}
            {isAdmin && ' · Read-only Institutional Monitoring'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isStudent && (
            <Button onClick={openCreateDraft}>
              <Plus className="h-4 w-4" /> Propose New Task
            </Button>
          )}
          {isMentor && (
            <Button variant="secondary" onClick={openMentorAssign}>
              <Plus className="h-4 w-4" /> Mentor Assigned Task
            </Button>
          )}
        </div>
      </div>

      {flash && <Notice tone="success">{flash}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      {!workspace.readiness.isReady && (
        <Notice tone="info">
          Team readiness alert: {workspace.readiness.blockers.join(' ')} Existing official tasks remain visible.
        </Notice>
      )}

      {isStudent && (completionCorrectionTasks.length > 0 || returnedProposals.length > 0) && (
        <Notice tone="info">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            {completionCorrectionTasks.length > 0 && (
              <button type="button" className="font-semibold underline" onClick={() => setActiveTab('mytodo')}>
                {completionCorrectionTasks.length} task(s) need completion corrections
              </button>
            )}
            {returnedProposals.length > 0 && (
              <button type="button" className="font-semibold underline" onClick={() => setActiveTab('proposals')}>
                {returnedProposals.length} task proposal(s) returned
              </button>
            )}
          </div>
        </Notice>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-warm)] pb-3">
        <div role="tablist" aria-label="Task workspace sections" className="flex flex-wrap gap-2">
          {isStudent && (
            <TabButton active={activeTab === 'mytodo'} onClick={() => setActiveTab('mytodo')}>
              My Tasks ({myAssignedTasks.filter((t) => t.state !== 'completed').length})
            </TabButton>
          )}
          {isMentor && (
            <TabButton active={activeTab === 'proposals'} onClick={() => setActiveTab('proposals')}>
              Task Requests ({pendingProposals.length})
            </TabButton>
          )}
          <TabButton active={activeTab === 'kanban'} onClick={() => setActiveTab('kanban')}>
            Team Tasks ({workspace.tasks.filter((t) => t.state !== 'cancelled').length})
          </TabButton>
          {isMentor && (
            <TabButton active={activeTab === 'reviews'} onClick={() => setActiveTab('reviews')}>
              Work Reviews ({pendingCompletions.length})
            </TabButton>
          )}
          {!isMentor && (
            <TabButton active={activeTab === 'proposals'} onClick={() => setActiveTab('proposals')}>
              Task Proposals ({workspace.proposals.length})
            </TabButton>
          )}
          {!isMentor && (
            <TabButton active={activeTab === 'evidence'} onClick={() => setActiveTab('evidence')}>
              Evidence
            </TabButton>
          )}
        </div>

        {activeTab === 'kanban' && (
          <div role="tablist" aria-label="Kanban display mode" className="flex items-center gap-2">
            <TabButton active={displayMode === 'board'} onClick={() => setDisplayMode('board')}>
              Kanban Board
            </TabButton>
            <TabButton active={displayMode === 'list'} onClick={() => setDisplayMode('list')}>
              List View
            </TabButton>
          </div>
        )}
      </div>

      {/* TAB 1 (Student): MY TO-DO (Derived Official Approved Tasks Assigned to Student) */}
      {activeTab === 'mytodo' && isStudent && (
        <div className="space-y-3">
          {myAssignedTasks.length === 0 ? (
            <EmptyState
              title="No official tasks assigned to you yet"
              description="Propose a new task for mentor approval, or wait for your mentor to approve a team proposal."
              action={
                <Button onClick={openCreateDraft}>
                  <Plus className="h-4 w-4" /> Propose New Task
                </Button>
              }
            />
          ) : (
            myAssignedTasks.map((t) => {
              const myShare = t.taskOwners.find((o) => o.id === workspace.actor)?.share ?? 0;
              const doneSubs = t.subtasks.filter((s) => s.completed).length;
              return (
                <Card key={t.id} className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={STAGE_TONE[t.state]}>{STAGE_LABEL[t.state]}</Badge>
                        <Badge tone={PRIORITY_TONE[t.body.priority]}>{t.body.priority}</Badge>
                        <Badge tone="accent">Your share: {myShare}%</Badge>
                        {t.origin === 'mentor_assigned' && <Badge tone="neutral">Mentor Assigned</Badge>}
                        {t.blocked.length > 0 && <Badge tone="danger">Blocked</Badge>}
                      </div>
                      <h3 className="font-display text-lg font-bold text-[var(--ink)]">{t.body.title}</h3>
                      <p className="text-sm text-[var(--muted)]">{t.body.description}</p>
                    </div>
                    <div className="text-right text-xs text-[var(--muted)]">
                      <div className="font-semibold tabular-nums text-[var(--ink)]">{t.body.points} pts</div>
                    </div>
                  </div>

                  {t.completion_feedback && t.state === 'in_progress' && (
                    <Notice tone="error">
                      Completion corrections requested by {t.completion_reviewed_by_name}: {t.completion_feedback}
                    </Notice>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3 text-xs text-[var(--muted)]">
                    <div className="flex flex-wrap items-center gap-3">
                      <span>
                        Collaborators: {t.taskOwners.map((o) => `${memberName(o.id)} (${o.share}%)`).join(', ')}
                      </span>
                      <span>
                        Subtasks: {doneSubs}/{t.subtasks.length}
                      </span>
                      {t.body.dependencies.length > 0 && <span>{t.body.dependencies.length} dependency(ies)</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {t.state === 'todo' && t.blocked.length === 0 && (
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => requestMoveTask(t, 'in_progress')}
                        >
                          Start Work
                        </Button>
                      )}
                      {t.state === 'in_progress' && t.blocked.length === 0 && (
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => openCompletionModal(t)}
                        >
                          Submit Work
                        </Button>
                      )}
                      {t.state === 'in_review' && <Badge tone="accent">Awaiting Completion Approval</Badge>}
                      {t.state === 'completed' && (
                        <Badge tone="success">
                          <CheckCircle2 className="mr-1 inline h-3.5 w-3.5" /> Completion Approved
                        </Badge>
                      )}
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setSelectedTaskId(t.id);
                          setDetailTab('info');
                        }}
                      >
                        Details &amp; Subtasks
                      </Button>
                    </div>
                  </div>
                </Card>
              );
            })
          )}

          {/* Secondary Expandable Private Checklist */}
          <details
            open={privateExpanded}
            onToggle={(e) => setPrivateExpanded((e.currentTarget as HTMLDetailsElement).open)}
            className="rounded-xl border border-[var(--border-warm)] bg-[var(--bg-surface)] p-4"
          >
            <summary className="flex cursor-pointer items-center justify-between gap-2 text-sm font-semibold text-[var(--text-ink)]">
              <span className="inline-flex items-center gap-2">
                <Lock className="h-4 w-4 text-[var(--text-muted)]" />
                Private Checklist ({workspace.todos.length})
              </span>
              <span className="text-xs font-normal text-[var(--text-muted)]">Personal notes · never scored</span>
            </summary>
            <div className="mt-3 space-y-3 border-t border-[var(--border-warm)] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-[var(--text-muted)]">
                  Personal notes visible only to you. Convert a note to a team task proposal anytime.
                </p>
                <Button size="sm" variant="secondary" onClick={() => openTodoEditor()}>
                  <Plus className="h-4 w-4" /> Add Private Note
                </Button>
              </div>
              {workspace.todos.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">No private checklist notes yet.</p>
              ) : (
                workspace.todos.map((todo) => (
                  <Card key={todo.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                    <label className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        checked={todo.completed}
                        onChange={() =>
                          void runAction(
                            {
                              action: 'todoSave',
                              id: todo.id,
                              revision: todo.revision,
                              completed: !todo.completed,
                              body: {
                                title: todo.title,
                                description: todo.description,
                                due: todo.due_date ?? '',
                                priority: todo.priority,
                              },
                            },
                            'Private checklist updated.',
                            false,
                          )
                        }
                        className="mt-1"
                      />
                      <div>
                        <div className={`text-sm font-semibold ${todo.completed ? 'line-through text-[var(--muted)]' : 'text-[var(--ink)]'}`}>
                          {todo.title}
                        </div>
                        <div className="text-xs text-[var(--muted)]">
                          {todo.due_date ? `${todo.due_date} · ` : ''}{todo.priority}
                        </div>
                      </div>
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" variant="secondary" onClick={() => openTodoEditor(todo)}>
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void runAction(
                            { action: 'convert', id: todo.id, revision: todo.revision },
                            'Converted to task proposal draft in Task Proposals.',
                            false,
                          )
                        }
                      >
                        Convert to Proposal
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void runAction(
                            { action: 'todoDelete', id: todo.id, revision: todo.revision },
                            'Private item removed.',
                            false,
                          )
                        }
                      >
                        Remove
                      </Button>
                    </div>
                  </Card>
                ))
              )}
            </div>
          </details>
        </div>
      )}

      {/* TAB 3 (Mentor): WORK REVIEWS (Completion Reviews & Evidence Reviews) */}
      {activeTab === 'reviews' && isMentor && (
        <div className="space-y-4">
          <div role="tablist" aria-label="Work review categories" className="flex flex-wrap gap-2">
            <TabButton active={reviewSubTab === 'completions'} onClick={() => setReviewSubTab('completions')}>
              Completion Reviews ({pendingCompletions.length})
            </TabButton>
            <TabButton active={reviewSubTab === 'evidence'} onClick={() => setReviewSubTab('evidence')}>
              Evidence Reviews
            </TabButton>
          </div>

          {reviewSubTab === 'evidence' ? (
            <EvidenceLibraryView
              projectId={projectId}
              role={role}
              scope="queue"
              tasks={workspace.tasks}
              members={workspace.members}
              onSelectTask={(tId) => {
                setSelectedTaskId(tId);
                setDetailTab('evidence');
              }}
            />
          ) : (
            <div className="space-y-3">
              {pendingCompletions.length === 0 ? (
                <EmptyState
                  title="No tasks awaiting completion review"
                  description="When students submit completed work to In Review, those tasks appear here for completion certification."
                />
              ) : (
                pendingCompletions.map((t) => {
              const doneSubs = t.subtasks.filter((s) => s.completed).length;
              return (
                <Card key={t.id} className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="accent">Awaiting Completion Certification</Badge>
                        <Badge tone={PRIORITY_TONE[t.body.priority]}>{t.body.priority}</Badge>
                        <span className="text-xs text-[var(--muted)]">
                          Submitted by {t.completion_submitted_by_name} · {formatDateTime(t.completion_submitted_at)}
                        </span>
                      </div>
                      <h3 className="font-display text-lg font-bold text-[var(--ink)]">{t.body.title}</h3>
                      <p className="text-sm text-[var(--muted)]">
                        <strong>Completion Summary:</strong> {t.completion_summary || 'No summary provided.'}
                      </p>
                    </div>
                    <div className="text-right text-xs">
                      <div className="font-semibold tabular-nums">{t.body.points} pts</div>
                      <div className="text-[var(--muted)]">
                        Subtasks: {doneSubs}/{t.subtasks.length}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3 text-xs">
                    <span className="text-[var(--muted)]">
                      Assignees: {t.taskOwners.map((o) => `${memberName(o.id)} (${o.share}%)`).join(', ')}
                    </span>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setSelectedTaskId(t.id);
                          setDetailTab('info');
                        }}
                      >
                        Inspect Task
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => {
                          setCompletionReviewTask(t);
                          setCompletionFeedback('');
                          setModalError('');
                        }}
                      >
                        <ClipboardCheck className="h-4 w-4" /> Review Completion
                      </Button>
                    </div>
                  </div>
                </Card>
              );
            })
          )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: TEAM KANBAN */}
      {activeTab === 'kanban' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-[200px] flex-1">
              <SearchField
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search official tasks..."
                aria-label="Search official tasks"
              />
            </div>
            <Select
              aria-label="Filter by stage"
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              className="w-36"
            >
              <option value="">All stages</option>
              <option value="todo">To Do</option>
              <option value="in_progress">In Progress</option>
              <option value="in_review">In Review</option>
              <option value="completed">Completed</option>
            </Select>
            <Select
              aria-label="Filter by priority"
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="w-36"
            >
              <option value="">All priorities</option>
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </Select>
            <Select
              aria-label="Filter by member"
              value={ownerFilter}
              onChange={(e) => setOwnerFilter(e.target.value)}
              className="w-44"
            >
              <option value="">All members</option>
              {workspace.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
            <label className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)]">
              <input
                type="checkbox"
                checked={showCancelled}
                onChange={(e) => setShowCancelled(e.target.checked)}
              />
              Show cancelled
            </label>
          </div>

          {displayMode === 'board' ? (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              {STAGES.map((stage) => {
                const laneTasks = filteredTasks.filter((t) => t.state === stage);
                return (
                  <div
                    key={stage}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => handleDropOnColumn(e, stage)}
                    className="flex min-h-[300px] flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface-muted)]/60 p-3"
                  >
                    <div className="flex items-center justify-between px-1">
                      <h2 className="font-display text-sm font-bold text-[var(--ink)]">{STAGE_LABEL[stage]}</h2>
                      <Badge tone={STAGE_TONE[stage]}>{laneTasks.length}</Badge>
                    </div>

                    {laneTasks.length === 0 ? (
                      <p className="rounded-xl border border-dashed border-[var(--border)] p-4 text-center text-xs text-[var(--muted)]">
                        No tasks in {STAGE_LABEL[stage]}
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {laneTasks.map((t) => {
                          const doneSubs = t.subtasks.filter((s) => s.completed).length;
                          const isMine = t.taskOwners.some((o) => o.id === workspace.actor);
                          return (
                            <button
                              key={t.id}
                              type="button"
                              draggable={canMoveTask(t) && !busy}
                              onDragStart={(e) => e.dataTransfer.setData('text/plain', t.id)}
                              onDragOver={(e) => e.preventDefault()}
                              onDrop={(e) => handleDropOnColumn(e, t.state as TaskStage, t.id)}
                              onClick={() => {
                                setSelectedTaskId(t.id);
                                setDetailTab('info');
                                setSearchParams({ item: t.id }, { replace: true });
                              }}
                              className="card-interactive w-full rounded-xl border border-[var(--border-warm)] bg-[var(--bg-surface)] p-3 text-left shadow-sm"
                            >
                              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1">
                                <Badge tone={PRIORITY_TONE[t.body.priority]}>{t.body.priority}</Badge>
                                <div className="flex items-center gap-1">
                                  {isStudent && isMine && <Badge tone="accent">Yours</Badge>}
                                  {t.needs_reassignment && <Badge tone="danger">Reassign</Badge>}
                                  {t.blocked.length > 0 && <Badge tone="danger">Blocked</Badge>}
                                </div>
                              </div>
                              <p className="text-sm font-semibold text-[var(--ink)]">{t.body.title}</p>
                              <div className="mt-2 flex items-center justify-end text-xs text-[var(--muted)]">
                                <span className="font-semibold tabular-nums text-[var(--ink)]">{t.body.points} pts</span>
                              </div>
                              <div className="mt-2.5 flex items-center justify-between border-t border-[var(--border)] pt-2">
                                <div className="flex -space-x-1.5">
                                  {t.taskOwners.map((o) => (
                                    <Avatar key={o.id} name={memberName(o.id)} />
                                  ))}
                                </div>
                                <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
                                  {t.subtasks.length > 0 && (
                                    <span>
                                      {doneSubs}/{t.subtasks.length} steps
                                    </span>
                                  )}
                                  {t.comments.length > 0 && (
                                    <span className="inline-flex items-center gap-0.5">
                                      <MessageSquare className="h-3 w-3" /> {t.comments.length}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : filteredTasks.length === 0 ? (
            <EmptyState
              title="No matching official tasks"
              description="Approved tasks appear in Team Kanban once reviewed by your mentor."
            />
          ) : (
            <DataTable
              label="Official tasks list"
              headers={['Task', 'Stage', 'Points', 'Subtasks', 'Action']}
            >
              {filteredTasks.map((t) => (
                <tr key={t.id}>
                  <td>
                    <div className="font-semibold text-[var(--ink)]">{t.body.title}</div>
                    <div className="text-xs text-[var(--muted)]">
                      {t.taskOwners.map((o) => `${memberName(o.id)} (${o.share}%)`).join(', ')}
                    </div>
                  </td>
                  <td>
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge tone={STAGE_TONE[t.state]}>{STAGE_LABEL[t.state]}</Badge>
                      {t.blocked.length > 0 && <Badge tone="danger">Blocked</Badge>}
                    </div>
                  </td>
                  <td className="tabular-nums font-semibold">{t.body.points} pts</td>
                  <td className="text-xs text-[var(--muted)]">
                    {t.subtasks.filter((s) => s.completed).length}/{t.subtasks.length}
                  </td>
                  <td>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSelectedTaskId(t.id);
                        setDetailTab('info');
                      }}
                    >
                      Inspect
                    </Button>
                  </td>
                </tr>
              ))}
            </DataTable>
          )}
        </div>
      )}

      {/* TAB 4: TASK PROPOSALS & MENTOR PROPOSAL REVIEW QUEUE */}
      {activeTab === 'proposals' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Select
              aria-label="Filter proposals by status"
              value={proposalFilter}
              onChange={(e) => setProposalFilter(e.target.value)}
              className="w-52"
            >
              <option value="">All proposal statuses</option>
              <option value="draft">Drafts</option>
              <option value="submitted">Pending Mentor Review</option>
              <option value="corrections">Changes Requested</option>
              <option value="certified">Approved</option>
              <option value="rejected">Denied</option>
            </Select>
            {isStudent && (
              <Button size="sm" onClick={openCreateDraft}>
                <Plus className="h-4 w-4" /> Propose New Task
              </Button>
            )}
          </div>

          {filteredProposals.length === 0 ? (
            <EmptyState
              title="No task proposals match this filter"
              description="Students can propose new tasks or request updates to approved tasks."
            />
          ) : (
            filteredProposals.map((p) => (
              <Card key={p.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={PROPOSAL_TONE[p.state]}>{PROPOSAL_LABEL[p.state] ?? p.state}</Badge>
                    <Badge tone="neutral">{p.target_id ? 'Update Request' : 'New Task Proposal'}</Badge>
                    <span className="text-xs text-[var(--muted)]">
                      Proposed by {p.author_name} · Rev {p.revision} · Updated {formatDateTime(p.updated_at)}
                    </span>
                  </div>
                  <h3 className="font-semibold text-[var(--ink)]">{p.draft.title || 'Untitled Task Proposal'}</h3>
                  <p className="text-xs text-[var(--muted)]">
                    {p.draft.points > 0 ? `${p.draft.points} pts · ` : ''}
                    Members: {p.draft.owners.map((o) => memberName(o.id)).join(', ') || 'Unassigned'}
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={() => openProposalEditor(p)}>
                  {isMentor && p.state === 'submitted' ? 'Review Proposal' : 'Inspect'}
                </Button>
              </Card>
            ))
          )}
        </div>
      )}

      {/* TAB 4: UNIFIED EVIDENCE (Personal & Team Deliverables) */}
      {activeTab === 'evidence' && !isMentor && (
        <div className="space-y-4">
          {isStudent && (
            <div role="tablist" aria-label="Evidence scope" className="flex flex-wrap gap-2">
              <TabButton active={evidenceScope === 'personal'} onClick={() => setEvidenceScope('personal')}>
                Personal Evidence
              </TabButton>
              <TabButton active={evidenceScope === 'team'} onClick={() => setEvidenceScope('team')}>
                Team Deliverables
              </TabButton>
            </div>
          )}
          <EvidenceLibraryView
            projectId={projectId}
            role={role}
            scope={isStudent ? evidenceScope : 'team'}
            tasks={workspace.tasks}
            members={workspace.members}
            onSelectTask={(tId) => {
              setSelectedTaskId(tId);
              setDetailTab('evidence');
            }}
          />
        </div>
      )}

      {/* Official Task Detail Modal */}
      <Modal
        open={Boolean(selectedTask)}
        size="lg"
        onClose={() => {
          setSelectedTaskId('');
          setSearchParams({}, { replace: true });
        }}
        title={selectedTask?.body.title ?? 'Task Details'}
        description={
          selectedTask
            ? `${STAGE_LABEL[selectedTask.state]} · ${selectedTask.body.points} pts`
            : ''
        }
      >
        {selectedTask && (
          <div className="space-y-4">
            <div role="tablist" aria-label="Task detail sections" className="flex flex-wrap gap-2 border-b border-[var(--border-warm)] pb-2">
              {(['info', 'evidence', 'subtasks', 'comments', 'history'] as const).map((t) => (
                <TabButton key={t} active={detailTab === t} onClick={() => setDetailTab(t)}>
                  {t === 'info'
                    ? 'Task Info'
                    : t === 'evidence'
                      ? 'Evidence'
                      : t === 'subtasks'
                        ? `Subtasks (${selectedTask.subtasks.length})`
                        : t === 'comments'
                          ? `Comments (${selectedTask.comments.length})`
                          : 'History'}
                </TabButton>
              ))}
            </div>

            {detailTab === 'evidence' && (
              <TaskEvidenceSection
                task={selectedTask}
                role={role}
                members={workspace.members}
                onChanged={() => loadWorkspace()}
              />
            )}

            {detailTab === 'info' && (
              <div className="space-y-4 text-sm">
                {/* Compact Lifecycle Indicator */}
                <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--border-warm)] bg-[var(--bg-subtle)]/50 px-3 py-2 text-xs">
                  {STAGES.map((stage, idx) => {
                    const currentIdx = STAGES.indexOf(selectedTask.state as TaskStage);
                    const active = selectedTask.state === stage;
                    const done = currentIdx > idx;
                    return (
                      <div key={stage} className="flex items-center gap-1.5">
                        <span
                          className={`rounded-md px-2 py-0.5 font-medium ${
                            active
                              ? 'bg-[var(--accent-primary)] text-[var(--accent-ink)]'
                              : done
                                ? 'bg-[var(--color-success-bg)] text-[var(--color-success)]'
                                : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {STAGE_LABEL[stage]}
                        </span>
                        {idx < STAGES.length - 1 && <span className="text-[var(--text-muted)]">→</span>}
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={STAGE_TONE[selectedTask.state]}>{STAGE_LABEL[selectedTask.state]}</Badge>
                  <Badge tone="neutral">
                    <ShieldCheck className="mr-1 inline h-3.5 w-3.5" /> Approved by {selectedTask.reviewer_name}
                  </Badge>
                  {selectedTask.completion_certification && (
                    <Badge tone="success">Completion Certified ({formatDateTime(selectedTask.completion_certified_at)})</Badge>
                  )}
                  {selectedTask.needs_reassignment && <Badge tone="danger">Needs Reassignment</Badge>}
                  {selectedTask.blocked.length > 0 && <Badge tone="danger">Blocked by prerequisite</Badge>}
                </div>

                {selectedTask.completion_feedback && selectedTask.state === 'in_progress' && (
                  <Notice tone="error">
                    Completion corrections requested by {selectedTask.completion_reviewed_by_name}:{' '}
                    {selectedTask.completion_feedback}
                  </Notice>
                )}

                {selectedTask.state === 'cancelled' && (
                  <Notice tone="error">
                    Cancelled by {selectedTask.cancelled_by_name} on {formatDateTime(selectedTask.cancelled_at)}. Reason:{' '}
                    {selectedTask.cancel_reason}
                  </Notice>
                )}

                {selectedTask.reopen_reason && (
                  <Notice tone="info">
                    Reopened by {selectedTask.reopened_by_name} ({formatDateTime(selectedTask.reopened_at)}):{' '}
                    {selectedTask.reopen_reason}
                  </Notice>
                )}

                {/* Role-Based Next Actions */}
                {isStudent && selectedTask.taskOwners.some((o) => o.id === workspace.actor) && selectedTask.state !== 'cancelled' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg-subtle)] p-3">
                    <span className="text-xs font-medium text-[var(--text-ink)]">
                      {selectedTask.state === 'todo'
                        ? 'Ready to begin this task?'
                        : selectedTask.state === 'in_progress'
                          ? selectedTask.completion_feedback
                            ? 'Address mentor feedback and resubmit work.'
                            : 'Upload evidence and submit completed work for mentor review.'
                          : selectedTask.state === 'in_review'
                            ? 'Awaiting mentor completion certification.'
                            : 'Completed and certified by mentor.'}
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {selectedTask.state === 'todo' && (
                        <Button
                          size="sm"
                          disabled={busy || selectedTask.blocked.length > 0}
                          onClick={() => requestMoveTask(selectedTask, 'in_progress')}
                        >
                          Start Task
                        </Button>
                      )}
                      {selectedTask.state === 'in_progress' && (
                        <>
                          <Button size="sm" variant="secondary" onClick={() => setDetailTab('evidence')}>
                            Add Evidence
                          </Button>
                          <Button
                            size="sm"
                            disabled={busy || selectedTask.blocked.length > 0}
                            onClick={() => openCompletionModal(selectedTask)}
                          >
                            {selectedTask.completion_feedback ? 'Resubmit Work' : 'Submit Work'}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {isMentor && selectedTask.state === 'in_review' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)]/50 p-3">
                    <div className="text-xs">
                      <div className="font-semibold text-[var(--ink)]">Awaiting Completion Certification</div>
                      <div className="text-[var(--muted)]">
                        Summary: {selectedTask.completion_summary || 'Submitted for review'}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => {
                        setCompletionReviewTask(selectedTask);
                        setCompletionFeedback('');
                        setModalError('');
                      }}
                    >
                      <ClipboardCheck className="h-4 w-4" /> Review Work
                    </Button>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-[var(--border)] p-3">
                    <div className="text-xs font-semibold text-[var(--muted)]">Assigned Members &amp; Points</div>
                    <ul className="mt-1 space-y-1">
                      {selectedTask.taskOwners.map((o) => (
                        <li key={o.id} className="flex justify-between text-xs">
                          <span>{memberName(o.id)}</span>
                          <span className="font-semibold tabular-nums">
                            {o.share}% ({((selectedTask.body.points * o.share) / 100).toFixed(1)} pts)
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-xl border border-[var(--border)] p-3">
                    <div className="text-xs font-semibold text-[var(--muted)]">Short Description</div>
                    <div className="mt-1 whitespace-pre-wrap text-xs text-[var(--ink)]">
                      {selectedTask.body.description || '—'}
                    </div>
                  </div>
                </div>

                {(() => {
                  const extraFields = ACADEMIC_FIELD_LABELS.filter(
                    ([k]) => k !== 'description' && Boolean(String(selectedTask.body[k] || '').trim()),
                  );
                  if (extraFields.length === 0 && selectedTask.body.dependencies.length === 0) return null;
                  return (
                    <details className="rounded-xl border border-[var(--border)] p-3 text-xs">
                      <summary className="cursor-pointer font-semibold text-[var(--muted)]">Additional Details</summary>
                      <div className="mt-2 space-y-2">
                        {selectedTask.body.dependencies.length > 0 && (
                          <div>
                            <span className="font-semibold text-[var(--muted)]">Prerequisites: </span>
                            <span>
                              {selectedTask.body.dependencies
                                .map((depId) => workspace.tasks.find((x) => x.id === depId)?.body.title ?? depId)
                                .join(', ')}
                            </span>
                          </div>
                        )}
                        {extraFields.map(([key, label]) => (
                          <div key={key}>
                            <div className="font-semibold text-[var(--muted)]">{label}</div>
                            <div className="mt-0.5 whitespace-pre-wrap text-[var(--ink)]">
                              {String(selectedTask.body[key])}
                            </div>
                          </div>
                        ))}
                      </div>
                    </details>
                  );
                })()}

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] pt-3">
                  {isStudent && selectedTask.state !== 'cancelled' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSelectedTaskId('');
                        void runAction(
                          { action: 'create', targetId: selectedTask.id },
                          'Update request draft opened in Task Proposals.',
                          false,
                        );
                        setActiveTab('proposals');
                      }}
                    >
                      Propose Task Update
                    </Button>
                  )}
                  {isMentor && selectedTask.state === 'completed' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setReasonText('');
                        setReasonModal({
                          title: 'Reopen Completed Task',
                          description: `Reopening "${selectedTask.body.title}" invalidates its current completion certification and returns it to In Review.`,
                          payload: {
                            action: 'reopen',
                            id: selectedTask.id,
                            revision: selectedTask.revision,
                            state: 'in_review',
                          },
                          confirmLabel: 'Reopen Task',
                        });
                      }}
                    >
                      <RotateCcw className="h-4 w-4" /> Reopen Task
                    </Button>
                  )}
                  {isMentor && selectedTask.state !== 'cancelled' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setReasonText('');
                        setReasonModal({
                          title: 'Cancel Official Task',
                          description: `Cancelling "${selectedTask.body.title}" excludes it from active Kanban and progress counts while preserving history.`,
                          payload: {
                            action: 'cancelTask',
                            id: selectedTask.id,
                            revision: selectedTask.revision,
                          },
                          confirmLabel: 'Cancel Task',
                        });
                      }}
                    >
                      <XCircle className="h-4 w-4" /> Cancel Task
                    </Button>
                  )}
                </div>
              </div>
            )}

            {detailTab === 'subtasks' && (
              <div className="space-y-3">
                {!isAdmin && selectedTask.state !== 'cancelled' && (
                  <form
                    className="flex gap-2"
                    onSubmit={(e: FormEvent) => {
                      e.preventDefault();
                      if (!newSubtask.trim()) return;
                      void runAction(
                        { action: 'subtaskAdd', id: selectedTask.id, title: newSubtask.trim() },
                        'Subtask added.',
                        false,
                      ).then(() => setNewSubtask(''));
                    }}
                  >
                    <Input
                      value={newSubtask}
                      onChange={(e) => setNewSubtask(e.target.value)}
                      placeholder="Add a checklist subtask..."
                      aria-label="New subtask title"
                    />
                    <Button type="submit" loading={busy} disabled={busy || !newSubtask.trim()}>
                      Add
                    </Button>
                  </form>
                )}
                {selectedTask.subtasks.length === 0 ? (
                  <p className="text-sm text-[var(--muted)]">No subtasks added yet.</p>
                ) : (
                  <div className="space-y-2">
                    {selectedTask.subtasks.map((st) => (
                      <div
                        key={st.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] p-2.5"
                      >
                        <label className="flex items-center gap-2.5 text-sm">
                          <input
                            type="checkbox"
                            checked={st.completed}
                            disabled={busy || isAdmin || selectedTask.state === 'cancelled'}
                            onChange={() =>
                              void runAction(
                                { action: 'subtaskToggle', id: selectedTask.id, subtaskId: st.id },
                                'Subtask updated.',
                                false,
                              )
                            }
                          />
                          <span className={st.completed ? 'line-through text-[var(--muted)]' : 'text-[var(--ink)]'}>
                            {st.title}
                          </span>
                        </label>
                        {!isAdmin && selectedTask.state !== 'cancelled' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Delete subtask ${st.title}`}
                            onClick={() =>
                              void runAction(
                                { action: 'subtaskDelete', id: selectedTask.id, subtaskId: st.id },
                                'Subtask removed.',
                                false,
                              )
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {detailTab === 'comments' && (
              <div className="space-y-3">
                <div className="max-h-60 space-y-2 overflow-y-auto">
                  {selectedTask.comments.length === 0 ? (
                    <p className="text-sm text-[var(--muted)]">No comments yet.</p>
                  ) : (
                    selectedTask.comments.map((c) => (
                      <div key={c.id} className="rounded-xl border border-[var(--border)] p-3 text-sm">
                        <div className="flex items-center justify-between text-xs text-[var(--muted)]">
                          <span className="font-semibold text-[var(--ink)]">
                            {c.authorName} ({c.authorRole})
                          </span>
                          <span>{formatDateTime(c.createdAt)}</span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap">{c.body}</p>
                      </div>
                    ))
                  )}
                </div>
                {!isAdmin && (
                  <form
                    className="space-y-2"
                    onSubmit={(e: FormEvent) => {
                      e.preventDefault();
                      if (!newComment.trim()) return;
                      void runAction(
                        { action: 'commentAdd', id: selectedTask.id, body: newComment.trim() },
                        'Comment posted.',
                        false,
                      ).then(() => setNewComment(''));
                    }}
                  >
                    <Textarea
                      rows={2}
                      value={newComment}
                      onChange={(e) => setNewComment(e.target.value)}
                      placeholder="Write a comment or update..."
                      aria-label="Task comment"
                    />
                    <div className="flex justify-end">
                      <Button type="submit" size="sm" loading={busy} disabled={busy || !newComment.trim()}>
                        Post Comment
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {detailTab === 'history' && (
              <div className="max-h-72 space-y-2 overflow-y-auto">
                {selectedTask.completionReviews.map((cr) => (
                  <div key={cr.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-2.5 text-xs">
                    <div className="font-semibold text-[var(--ink)]">
                      Completion {cr.action} · {cr.actorName}
                    </div>
                    {cr.summary && <div className="mt-0.5 text-[var(--muted)]">Summary: {cr.summary}</div>}
                    {cr.feedback && <div className="mt-0.5 text-[var(--muted)]">Feedback: {cr.feedback}</div>}
                    <div className="mt-1 text-[var(--muted)]">{formatDateTime(cr.createdAt)}</div>
                  </div>
                ))}
                {workspace.history
                  .filter((h) => h.details?.taskId === selectedTask.id || h.details?.proposalId === selectedTask.id)
                  .map((h, idx) => (
                    <div key={idx} className="rounded-xl border border-[var(--border)] p-2.5 text-xs">
                      <div className="font-semibold text-[var(--ink)]">{h.summary}</div>
                      {h.reason && <div className="mt-0.5 text-[var(--muted)]">Reason: {h.reason}</div>}
                      <div className="mt-1 text-[var(--muted)]">
                        {h.actor} · {formatDateTime(h.created_at)}
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Student Completion Submission Modal (Option C Evidence Selection) */}
      <Modal
        open={Boolean(completionModalTask)}
        onClose={() => {
          if (!busy) setCompletionModalTask(null);
        }}
        size="lg"
        title="Submit Task Completion"
        description={completionModalTask ? `Select supporting evidence and submit "${completionModalTask.body.title}" for mentor completion certification.` : ''}
      >
        {completionModalTask && (
          <form
            className="space-y-4"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void runAction(
                {
                  action: 'submitCompletion',
                  id: completionModalTask.id,
                  revision: completionModalTask.revision,
                  summary: completionSummary.trim(),
                  evidenceVersionIds: selectedEvidenceVersionIds,
                },
                'Task completion submitted for mentor review.',
                false,
              );
            }}
          >
            {modalError && <Notice tone="error">{modalError}</Notice>}
            <Field label="Completion Summary">
              <Textarea
                rows={3}
                value={completionSummary}
                onChange={(e) => setCompletionSummary(e.target.value)}
                placeholder="Summarize the completed work and deliverables..."
              />
            </Field>

            <div className="space-y-2 rounded-xl border border-[var(--border)] p-3">
              <div className="text-xs font-semibold text-[var(--ink)]">
                Select Supporting Evidence Versions (at least 1 required)
              </div>
              {completionEvidenceLoading ? (
                <p className="text-xs text-[var(--muted)]">Loading task evidence...</p>
              ) : completionEvidenceList.length === 0 ? (
                <p className="text-xs text-[var(--muted)]">
                  No evidence items found for this task. Add and submit evidence in the task Evidence tab first.
                </p>
              ) : (
                <div className="max-h-48 space-y-2 overflow-y-auto">
                  {completionEvidenceList.map((ev) => {
                    const latestVer = ev.versions[0];
                    if (ev.state === 'draft' || !latestVer) {
                      return (
                        <div key={ev.id} className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-[var(--border)] p-2 text-xs">
                          <div>
                            <span className="font-semibold">{ev.title || 'Untitled Draft'}</span> ·{' '}
                            <span className="text-[var(--muted)]">Draft (submit before attaching)</span>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => {
                              setBusy(true);
                              setModalError('');
                              api
                                .evidenceSubmit(ev.id, { revision: ev.revision })
                                .then(() => api.evidenceList(new URLSearchParams({ taskId: completionModalTask.id, scope: 'team' })))
                                .then((res) => setCompletionEvidenceList(res.items))
                                .catch((err) => setModalError(messageFor(err)))
                                .finally(() => setBusy(false));
                            }}
                          >
                            Submit Draft Now
                          </Button>
                        </div>
                      );
                    }
                    const checked = selectedEvidenceVersionIds.includes(latestVer.id);
                    return (
                      <label key={ev.id} className="flex items-start gap-2 rounded-lg border border-[var(--border)] p-2 text-xs">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedEvidenceVersionIds((prev) =>
                              e.target.checked ? [...prev, latestVer.id] : prev.filter((id) => id !== latestVer.id),
                            )
                          }
                          className="mt-0.5"
                        />
                        <div className="flex-1">
                          <div className="font-semibold text-[var(--ink)]">
                            {ev.title} (v{latestVer.number}.0)
                          </div>
                          <div className="text-[var(--muted)]">
                            {ev.category} · {ev.contributors.map((c) => c.name).join(', ')} · {ev.state} ·{' '}
                            {latestVer.files.length} file(s), {latestVer.body.links.length} link(s)
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setCompletionModalTask(null)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" loading={busy} disabled={busy || selectedEvidenceVersionIds.length === 0}>
                Submit for Completion Review
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Mentor Completion Review Modal */}
      <Modal
        open={Boolean(completionReviewTask)}
        onClose={() => {
          if (!busy) setCompletionReviewTask(null);
        }}
        size="lg"
        title="Review Task Completion"
        description={completionReviewTask ? `Certify completion or request corrections for "${completionReviewTask.body.title}".` : ''}
      >
        {completionReviewTask && (
          <div className="space-y-4">
            {modalError && <Notice tone="error">{modalError}</Notice>}
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-3 text-xs space-y-1">
              <div>
                <strong>Submitted by:</strong> {completionReviewTask.completion_submitted_by_name} ·{' '}
                {formatDateTime(completionReviewTask.completion_submitted_at)}
              </div>
              <div>
                <strong>Completion Summary:</strong> {completionReviewTask.completion_summary || 'None provided'}
              </div>
              <div>
                <strong>Subtasks Completed:</strong>{' '}
                {completionReviewTask.subtasks.filter((s) => s.completed).length}/{completionReviewTask.subtasks.length}
              </div>
              {(() => {
                const latestSub = completionReviewTask.completionReviews.find((r) => r.action === 'submitted');
                const sel = latestSub?.selectedEvidence ?? [];
                if (sel.length === 0) return null;
                return (
                  <div className="pt-2 space-y-1">
                    <strong>Selected Evidence Versions ({sel.length}):</strong>
                    {sel.map((ev) => (
                      <div key={ev.versionId} className="flex items-center justify-between rounded-lg bg-[var(--surface)] px-2 py-1">
                        <span>
                          {ev.title} (v{ev.number}.0 · {ev.category})
                        </span>
                        <Badge tone={ev.decision === 'verified' ? 'success' : ev.decision ? 'danger' : 'accent'}>
                          {ev.decision ?? 'Pending Review'}
                        </Badge>
                      </div>
                    ))}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setCompletionReviewTask(null);
                        setSelectedTaskId(completionReviewTask.id);
                        setDetailTab('evidence');
                      }}
                    >
                      Inspect / Verify Evidence
                    </Button>
                  </div>
                );
              })()}
            </div>
            <Field label="Mentor Feedback (required to request corrections)" error={fieldErrors.completionFeedback}>
              <Textarea
                rows={3}
                value={completionFeedback}
                invalid={Boolean(fieldErrors.completionFeedback)}
                onChange={(e) => {
                  setCompletionFeedback(e.target.value);
                  if (fieldErrors.completionFeedback && e.target.value.trim().length >= 3) {
                    setFieldErrors((prev) => ({ ...prev, completionFeedback: '' }));
                  }
                }}
              />
            </Field>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  if (completionFeedback.trim().length < 3) {
                    setFieldErrors({ completionFeedback: 'Enter feedback of at least 3 characters to request corrections.' });
                    return;
                  }
                  setFieldErrors({});
                  void runAction(
                    {
                      action: 'reviewCompletion',
                      id: completionReviewTask.id,
                      revision: completionReviewTask.revision,
                      decision: 'corrections',
                      feedback: completionFeedback.trim(),
                    },
                    'Completion corrections requested; task returned to In Progress.',
                    false,
                  );
                }}
              >
                Request Completion Corrections
              </Button>
              <Button
                disabled={busy}
                onClick={() =>
                  void runAction(
                    {
                      action: 'reviewCompletion',
                      id: completionReviewTask.id,
                      revision: completionReviewTask.revision,
                      decision: 'certify',
                      feedback: completionFeedback.trim(),
                    },
                    'Task completion certified.',
                    false,
                  )
                }
              >
                Approve Completion
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Reasoned Action Modal */}
      <Modal
        open={Boolean(reasonModal)}
        onClose={() => {
          if (!busy) setReasonModal(null);
        }}
        size="sm"
        title={reasonModal?.title ?? 'Reason Required'}
        description={reasonModal?.description ?? ''}
      >
        {reasonModal && (
          <form
            className="space-y-4"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (reasonText.trim().length < 3) {
                setFieldErrors({ reasonText: 'Reason must be at least 3 characters.' });
                return;
              }
              setFieldErrors({});
              void runAction(
                { ...reasonModal.payload, reason: reasonText.trim() },
                'Task updated.',
                false,
              );
            }}
          >
            {modalError && <Notice tone="error">{modalError}</Notice>}
            <Field label="Reason (minimum 3 characters)" required error={fieldErrors.reasonText}>
              <Textarea
                minLength={3}
                maxLength={500}
                rows={3}
                value={reasonText}
                invalid={Boolean(fieldErrors.reasonText)}
                onChange={(e) => {
                  setReasonText(e.target.value);
                  if (fieldErrors.reasonText && e.target.value.trim().length >= 3) {
                    setFieldErrors((prev) => ({ ...prev, reasonText: '' }));
                  }
                }}
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setReasonModal(null)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                {reasonModal.confirmLabel}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Editor Modal (Create / Proposal Review with 4 Mentor Actions / Mentor Assign / Private Todo) */}
      <Modal
        open={Boolean(editorMode)}
        onClose={() => {
          if (!busy) setEditorMode(null);
        }}
        size="lg"
        title={
          editorMode === 'todoSave'
            ? 'Private Checklist Note'
            : editorMode === 'mentorAssign'
              ? 'Mentor Assigned Task'
              : editorMode === 'create'
                ? 'Propose New Task'
                : 'Task Proposal'
        }
        description={
          editorMode === 'todoSave'
            ? 'Private to you and never visible to teammates or scored.'
            : `${workspace.team} · ${workspace.title}`
        }
      >
        {editorMode && (
          <div className="space-y-4">
            {modalError && <Notice tone="error">{modalError}</Notice>}
            <fieldset
              disabled={
                busy ||
                isAdmin ||
                (editorMode === 'proposal' &&
                  (selectedProposal?.state === 'certified' ||
                    selectedProposal?.state === 'cancelled' ||
                    (selectedProposal?.state === 'submitted' && isStudent)))
              }
              className="space-y-3"
            >
              <Field label="Task Title" required error={fieldErrors.title}>
                <Input
                  value={editorBody.title}
                  invalid={Boolean(fieldErrors.title)}
                  onChange={(e) => {
                    setEditorBody({ ...editorBody, title: e.target.value });
                    if (fieldErrors.title && e.target.value.trim().length >= 3) {
                      setFieldErrors((prev) => ({ ...prev, title: '' }));
                    }
                  }}
                />
              </Field>

              {editorMode === 'todoSave' ? (
                <Field label="Notes">
                  <Textarea
                    rows={3}
                    value={editorBody.description}
                    onChange={(e) => setEditorBody({ ...editorBody, description: e.target.value })}
                  />
                </Field>
              ) : (
                <Field label="Short Description" required error={fieldErrors.description}>
                  <Textarea
                    rows={3}
                    value={editorBody.description}
                    invalid={Boolean(fieldErrors.description)}
                    onChange={(e) => {
                      setEditorBody({ ...editorBody, description: e.target.value });
                      if (fieldErrors.description && e.target.value.trim().length >= 3) {
                        setFieldErrors((prev) => ({ ...prev, description: '' }));
                      }
                    }}
                    placeholder="Briefly describe the work to be completed..."
                  />
                </Field>
              )}

              {editorMode !== 'todoSave' && isStudent && (
                <div className="space-y-2 rounded-xl border border-[var(--border)] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--ink)]">Proposed Team Members</span>
                    <Badge tone="neutral">Equal split on approval</Badge>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {workspace.members.map((m) => {
                      const checked = editorBody.owners.some((o) => o.id === m.id);
                      return (
                        <label key={m.id} className="flex items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const nextIds = e.target.checked
                                ? [...new Set([...editorBody.owners.map((o) => o.id), m.id])]
                                : editorBody.owners.map((o) => o.id).filter((id) => id !== m.id);
                              const base = nextIds.length ? Math.floor(100 / nextIds.length) : 0;
                              let rem = nextIds.length ? 100 - base * nextIds.length : 0;
                              setEditorBody((prev) => ({
                                ...prev,
                                owners: nextIds.map((id) => {
                                  const s = base + (rem > 0 ? 1 : 0);
                                  if (rem > 0) rem -= 1;
                                  return { id, share: s };
                                }),
                              }));
                            }}
                          />
                          <span>{m.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {editorMode !== 'todoSave' && isMentor && (
                <>
                  <Field label="Task Points (1–10,000)" required error={fieldErrors.points}>
                    <Input
                      type="number"
                      min={1}
                      max={10000}
                      value={editorBody.points}
                      invalid={Boolean(fieldErrors.points)}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setEditorBody({ ...editorBody, points: val });
                        if (fieldErrors.points && Number.isInteger(val) && val >= 1 && val <= 10000) {
                          setFieldErrors((prev) => ({ ...prev, points: '' }));
                        }
                      }}
                    />
                  </Field>

                  <div className="space-y-2 rounded-xl border border-[var(--border)] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--ink)]">Assigned Members (%)</span>
                      <div className="flex items-center gap-2">
                        <Badge tone={shareTotal === 100 ? 'success' : 'danger'}>
                          {shareTotal}% / 100%
                        </Badge>
                        <Button type="button" size="sm" variant="secondary" onClick={splitEvenly}>
                          Split evenly
                        </Button>
                      </div>
                    </div>
                    {fieldErrors.owners && (
                      <p role="alert" className="text-xs font-medium text-[var(--color-danger)]">
                        {fieldErrors.owners}
                      </p>
                    )}
                    <div className="grid gap-2 sm:grid-cols-2">
                      {workspace.members.map((m) => {
                      const val = editorBody.owners.find((o) => o.id === m.id)?.share ?? 0;
                      const calcPts = ((Number(editorBody.points) || 0) * val) / 100;
                      return (
                        <label key={m.id} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-warm)] px-2.5 py-1.5 text-xs">
                          <span className="truncate font-medium text-[var(--text-ink)]">{m.name}</span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <Input
                              type="number"
                              min={0}
                              max={100}
                              value={val}
                              className="w-16 text-right"
                              onChange={(e) => {
                                const nextVal = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                                setEditorBody((prev) => ({
                                  ...prev,
                                  owners: [
                                    ...prev.owners.filter((o) => o.id !== m.id),
                                    ...(nextVal > 0 ? [{ id: m.id, share: nextVal }] : []),
                                  ],
                                }));
                              }}
                            />
                            <span className="w-16 text-right tabular-nums text-[var(--text-muted)]">
                              % · {Number.isInteger(calcPts) ? calcPts : calcPts.toFixed(1)} pts
                            </span>
                          </div>
                        </label>
                      );
                      })}
                    </div>
                  </div>
                </>
              )}
            </fieldset>

            {/* Footer Actions */}
            {editorMode === 'todoSave' && isStudent && (
              <div className="flex justify-end gap-2">
                <Button
                  disabled={busy}
                  onClick={() => {
                    if (!validateEditor({})) return;
                    void runAction(
                      { action: 'todoSave', ...editorRecord, body: editorBody },
                      'Private checklist item saved.',
                    );
                  }}
                >
                  Save Note
                </Button>
              </div>
            )}

            {editorMode === 'create' && isStudent && (
              <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--border-warm)] pt-3">
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    if (!validateEditor({})) return;
                    void runAction(
                      { action: 'create', body: editorBody },
                      'Task proposal draft saved.',
                    );
                  }}
                >
                  Save Draft
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => {
                    if (!validateEditor({ requireDescription: true })) return;
                    setActiveTab('proposals');
                    void runAction(
                      { action: 'createAndSubmit', body: editorBody },
                      'Task proposal submitted for mentor review.',
                    );
                  }}
                >
                  Submit to Mentor
                </Button>
              </div>
            )}

            {editorMode === 'mentorAssign' && isMentor && (
              <div className="flex justify-end">
                <Button
                  disabled={busy}
                  onClick={() => {
                    if (!validateEditor({ requireDescription: true, requireMentorScoring: true })) return;
                    void runAction(
                      { action: 'mentorAssign', body: editorBody, reason: reviewReason },
                      'Official task assigned in To Do.',
                    );
                  }}
                >
                  Assign Official Task
                </Button>
              </div>
            )}

            {editorMode === 'proposal' && selectedProposal && (
              <div className="space-y-3">
                {isStudent && ['draft', 'corrections', 'rejected'].includes(selectedProposal.state) && (
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          { action: 'cancelProposal', id: selectedProposal.id, revision: selectedProposal.revision },
                          'Proposal draft cancelled.',
                        )
                      }
                    >
                      Cancel Draft
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() => {
                        if (!validateEditor({})) return;
                        void runAction(
                          {
                            action: 'save',
                            id: selectedProposal.id,
                            revision: selectedProposal.revision,
                            body: editorBody,
                          },
                          'Proposal draft saved.',
                        );
                      }}
                    >
                      Save Draft
                    </Button>
                    <Button
                      disabled={busy}
                      onClick={() => {
                        if (!validateEditor({ requireDescription: true })) return;
                        void runAction(
                          {
                            action: 'submit',
                            id: selectedProposal.id,
                            revision: selectedProposal.revision,
                            body: editorBody,
                          },
                          'Task proposal submitted for mentor review.',
                        );
                      }}
                    >
                      Submit to Mentor
                    </Button>
                  </div>
                )}

                {isMentor && selectedProposal.state === 'submitted' && (() => {
                  const origOwners = [...selectedProposal.draft.owners.map((o) => o.id)].sort().join(',');
                  const nextOwners = [...editorBody.owners.filter((o) => o.share > 0).map((o) => o.id)].sort().join(',');
                  const hasContentChanges =
                    editorBody.title.trim() !== (selectedProposal.draft.title ?? '').trim() ||
                    editorBody.description.trim() !== (selectedProposal.draft.description ?? '').trim() ||
                    origOwners !== nextOwners;
                  return (
                    <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-3">
                      <p className="text-xs text-[var(--text-muted)]">
                        Proposed by <strong className="text-[var(--text-ink)]">{selectedProposal.author_name}</strong>
                      </p>
                      <Field
                        label={
                          hasContentChanges
                            ? 'Mentor Remarks (required when modifying proposal details)'
                            : 'Mentor Remarks (required for Request Changes or Deny)'
                        }
                        error={fieldErrors.reviewReason}
                      >
                        <Textarea
                          rows={2}
                          value={reviewReason}
                          invalid={Boolean(fieldErrors.reviewReason)}
                          onChange={(e) => {
                            setReviewReason(e.target.value);
                            if (fieldErrors.reviewReason && e.target.value.trim().length >= 3) {
                              setFieldErrors((prev) => ({ ...prev, reviewReason: '' }));
                            }
                          }}
                        />
                      </Field>
                      <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--border-warm)] pt-2">
                        <Button
                          variant="danger"
                          disabled={busy}
                          onClick={() => {
                            if (!validateEditor({ requireReviewReason: true })) return;
                            void runAction(
                              {
                                action: 'review',
                                id: selectedProposal.id,
                                revision: selectedProposal.revision,
                                versionId: latestVersionFor(selectedProposal.id, selectedProposal.revision)?.id,
                                decision: 'rejected',
                                reason: reviewReason,
                              },
                              'Task proposal denied.',
                            );
                          }}
                        >
                          Deny
                        </Button>
                        <Button
                          variant="secondary"
                          disabled={busy}
                          onClick={() => {
                            if (!validateEditor({ requireReviewReason: true })) return;
                            void runAction(
                              {
                                action: 'review',
                                id: selectedProposal.id,
                                revision: selectedProposal.revision,
                                versionId: latestVersionFor(selectedProposal.id, selectedProposal.revision)?.id,
                                decision: 'corrections',
                                reason: reviewReason,
                              },
                              'Changes requested from student.',
                            );
                          }}
                        >
                          Request Changes
                        </Button>
                        <Button
                          disabled={busy}
                          onClick={() => {
                            if (!validateEditor({ requireMentorScoring: true, requireReviewReason: hasContentChanges })) return;
                            const subtasks = mentorSubtasksText
                              .split('\n')
                              .map((s) => s.trim())
                              .filter(Boolean);
                            void runAction(
                              hasContentChanges
                                ? {
                                    action: 'review',
                                    id: selectedProposal.id,
                                    revision: selectedProposal.revision,
                                    versionId: latestVersionFor(selectedProposal.id, selectedProposal.revision)?.id,
                                    decision: 'modify_approve',
                                    reason: reviewReason,
                                    body: editorBody,
                                    ...(subtasks.length > 0 ? { subtasks } : {}),
                                  }
                                : {
                                    action: 'review',
                                    id: selectedProposal.id,
                                    revision: selectedProposal.revision,
                                    versionId: latestVersionFor(selectedProposal.id, selectedProposal.revision)?.id,
                                    decision: 'approve',
                                    reason: reviewReason,
                                    points: editorBody.points,
                                    owners: editorBody.owners,
                                  },
                              'Task approved and added to My Tasks and Team Tasks.',
                            );
                          }}
                        >
                          Approve Task
                        </Button>
                      </div>
                    </div>
                  );
                })()}

                {workspace.versions.filter((v) => v.proposal_id === selectedProposal.id).length > 0 && (
                  <div className="space-y-1.5 border-t border-[var(--border)] pt-3">
                    <h4 className="text-xs font-semibold text-[var(--muted)]">Submission &amp; Decision History</h4>
                    {workspace.versions
                      .filter((v) => v.proposal_id === selectedProposal.id)
                      .map((v) => (
                        <div key={v.id} className="rounded-lg border border-[var(--border)] p-2 text-xs">
                          <div className="flex justify-between font-semibold">
                            <span>
                              Revision {v.revision} {v.is_mentor_modified ? '(Mentor Modified)' : '(Student Submitted)'} ·{' '}
                              {v.actor_name} · {v.decision ?? 'Pending review'}
                            </span>
                            <span>{formatDateTime(v.created_at)}</span>
                          </div>
                          {v.change_summary && <div className="mt-0.5 text-[var(--muted)]">Change Summary: {v.change_summary}</div>}
                          {v.reason && <div className="mt-0.5 text-[var(--muted)]">Decision Feedback: {v.reason}</div>}
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
