import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FolderGit2,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { useParams, useSearchParams } from 'react-router-dom';
import type {
  FinalSubmissionProjectSummary,
  FinalSubmissionRequirement,
  FinalSubmissionVersion,
  FinalSubmissionWorkspace,
  MentorFinalSubmissionsQueueResponse,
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

const STATE_META: Record<string, { label: string; tone: 'neutral' | 'accent' | 'success' | 'danger' }> = {
  not_started: { label: 'Not Started', tone: 'neutral' },
  draft: { label: 'Draft', tone: 'neutral' },
  submitted: { label: 'Pending Review', tone: 'accent' },
  pending: { label: 'Pending Review', tone: 'accent' },
  corrections: { label: 'Corrections Required', tone: 'danger' },
  approved: { label: 'Approved', tone: 'success' },
};

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function FinalSubmissionPage({ role }: { role: Role }) {
  const { projectId: routeProjectId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryProjectId = searchParams.get('project') || '';

  const [projects, setProjects] = useState<FinalSubmissionProjectSummary[]>([]);
  const [mentorQueue, setMentorQueue] = useState<MentorFinalSubmissionsQueueResponse | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState(routeProjectId || queryProjectId);
  const [queueFilter, setQueueFilter] = useState<string>('');
  const [ws, setWs] = useState<FinalSubmissionWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [wsLoading, setWsLoading] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // Draft form state
  const [summary, setSummary] = useState('');
  const [repositoryUrl, setRepositoryUrl] = useState('');
  const [demoUrl, setDemoUrl] = useState('');
  const [videoUrl, setVideoUrl] = useState('');

  // Mentor review & requirement state
  const [feedback, setFeedback] = useState('');
  const [viewVersion, setViewVersion] = useState<FinalSubmissionVersion | null>(null);
  const [reqModalOpen, setReqModalOpen] = useState(false);
  const [editingReq, setEditingReq] = useState<FinalSubmissionRequirement | null>(null);
  const [reqName, setReqName] = useState('');
  const [reqInstructions, setReqInstructions] = useState('');
  const [reqRequired, setReqRequired] = useState(true);

  const syncDraftFields = (data: FinalSubmissionWorkspace) => {
    setSummary(data.draft.summary);
    setRepositoryUrl(data.draft.repositoryUrl);
    setDemoUrl(data.draft.demoUrl);
    setVideoUrl(data.draft.videoUrl);
  };

  const loadList = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      try {
        if (role === 'mentor') {
          const params = queueFilter ? new URLSearchParams({ state: queueFilter }) : undefined;
          const q = await api.mentorFinalSubmissionsQueue(params, signal);
          if (signal?.aborted) return;
          setMentorQueue(q);
          const firstId = routeProjectId || queryProjectId || q.items[0]?.projectId || '';
          if (firstId && (!selectedProjectId || !q.items.some((i) => i.projectId === selectedProjectId))) {
            setSelectedProjectId(firstId);
          }
        } else {
          const list = await api.listFinalSubmissions(signal);
          if (signal?.aborted) return;
          setProjects(list);
          const firstId = routeProjectId || queryProjectId || list[0]?.projectId || '';
          if (firstId && !selectedProjectId) {
            setSelectedProjectId(firstId);
          }
        }
      } catch (err) {
        if (!signal?.aborted) setError(messageFor(err));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [role, queueFilter, routeProjectId, queryProjectId, selectedProjectId],
  );

  const loadWorkspace = useCallback(
    async (projectId: string, signal?: AbortSignal) => {
      if (!projectId) {
        setWs(null);
        return;
      }
      setWsLoading(true);
      setActionError('');
      try {
        const data = await api.getFinalSubmissionWorkspace(projectId, signal);
        if (signal?.aborted) return;
        setWs(data);
        syncDraftFields(data);
      } catch (err) {
        if (!signal?.aborted) setActionError(messageFor(err));
      } finally {
        if (!signal?.aborted) setWsLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadList(controller.signal);
    return () => controller.abort();
  }, [loadList]);

  useEffect(() => {
    if (!selectedProjectId) return;
    const controller = new AbortController();
    void loadWorkspace(selectedProjectId, controller.signal);
    return () => controller.abort();
  }, [selectedProjectId, loadWorkspace]);

  const handleSaveDraft = async () => {
    if (!ws) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      const updated = await api.saveFinalSubmissionDraft(ws.project.id, {
        revision: ws.draft.revision,
        summary,
        repositoryUrl,
        demoUrl,
        videoUrl,
      });
      setWs(updated);
      syncDraftFields(updated);
      setNotice('Draft saved.');
    } catch (err) {
      setActionError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUploadFile = async (file: File, requirementId?: string | null) => {
    if (!ws) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      const updated = await api.uploadFinalSubmissionFile(ws.project.id, file, requirementId);
      setWs(updated);
      setNotice(`Uploaded ${file.name}.`);
    } catch (err) {
      setActionError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveFile = async (fileId: string) => {
    if (!ws) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      const updated = await api.removeFinalSubmissionFile(ws.project.id, fileId);
      setWs(updated);
      setNotice('Draft attachment removed.');
    } catch (err) {
      setActionError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async () => {
    if (!ws) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      // Save latest draft text/links first if edited, then submit
      const saved = await api.saveFinalSubmissionDraft(ws.project.id, {
        revision: ws.draft.revision,
        summary,
        repositoryUrl,
        demoUrl,
        videoUrl,
      });
      const submitted = await api.submitFinalSubmission(ws.project.id, saved.draft.revision);
      setWs(submitted);
      syncDraftFields(submitted);
      setNotice('Final submission sent to your mentor for review.');
      void loadList();
    } catch (err) {
      setActionError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReview = async (decision: 'approved' | 'corrections') => {
    if (!ws?.pendingVersion) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      const updated = await api.reviewFinalSubmission(ws.project.id, {
        versionId: ws.pendingVersion.id,
        decision,
        feedback,
      });
      setWs(updated);
      setFeedback('');
      setNotice(decision === 'approved' ? 'Final submission approved.' : 'Corrections requested from team.');
      void loadList();
    } catch (err) {
      setActionError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const openAddReq = () => {
    setEditingReq(null);
    setReqName('');
    setReqInstructions('');
    setReqRequired(true);
    setReqModalError('');
    setReqNameError('');
    setReqModalOpen(true);
  };

  const [reqModalError, setReqModalError] = useState('');
  const [reqNameError, setReqNameError] = useState('');

  const openEditReq = (req: FinalSubmissionRequirement) => {
    setEditingReq(req);
    setReqName(req.name);
    setReqInstructions(req.instructions);
    setReqRequired(req.isRequired);
    setReqModalError('');
    setReqNameError('');
    setReqModalOpen(true);
  };

  const handleSaveReq = async () => {
    if (!ws) return;
    if (reqName.trim().length < 2) {
      setReqNameError('Document name must be at least 2 characters.');
      return;
    }
    setReqNameError('');
    setReqModalError('');
    setBusy(true);
    try {
      const updated = editingReq
        ? await api.updateFinalSubmissionRequirement(ws.project.id, editingReq.id, {
            name: reqName,
            instructions: reqInstructions,
            isRequired: reqRequired,
          })
        : await api.addFinalSubmissionRequirement(ws.project.id, {
            name: reqName,
            instructions: reqInstructions,
            isRequired: reqRequired,
          });
      setWs(updated);
      setReqModalOpen(false);
      setNotice(editingReq ? 'Requirement updated.' : 'Requirement added.');
    } catch (err) {
      setReqModalError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRetireReq = async (reqId: string) => {
    if (!ws) return;
    setBusy(true);
    setActionError('');
    try {
      const updated = await api.updateFinalSubmissionRequirement(ws.project.id, reqId, { retire: true });
      setWs(updated);
      setNotice('Custom requirement retired.');
    } catch (err) {
      setActionError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  if (loading && !ws) return <LoadingState label="Loading final submission..." />;
  if (error && !ws) return <ErrorState message={error} onRetry={() => void loadList()} />;

  if (role === 'student' && projects.length === 0) {
    return (
      <EmptyState
        title="Final Submission unavailable"
        description="Final submission opens once your team is finalized and your project proposal is approved."
      />
    );
  }

  if (role === 'mentor' && mentorQueue && mentorQueue.items.length === 0 && !queueFilter) {
    return (
      <EmptyState
        title="No approved projects assigned"
        description="Assigned teams with approved project proposals will appear here for final submission review."
      />
    );
  }

  const activeReqs = ws?.requirements.filter((r) => !r.retiredAt) ?? [];
  const additionalFiles = ws?.draft.files.filter((f) => !f.requirementId) ?? [];

  return (
    <div className="space-y-5">
      {/* Mentor Queue Selector */}
      {role === 'mentor' && mentorQueue && (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-xl font-bold text-[var(--text-ink)]">Final Submissions</h1>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge tone="accent">Pending: {mentorQueue.stats.pendingReview}</Badge>
              <Badge tone="danger">Corrections: {mentorQueue.stats.correctionsRequired}</Badge>
              <Badge tone="success">Approved: {mentorQueue.stats.approved}</Badge>
              <Select
                aria-label="Filter submissions"
                value={queueFilter}
                onChange={(e) => setQueueFilter(e.target.value)}
                className="w-44"
              >
                <option value="">All Teams</option>
                <option value="pending">Pending Review</option>
                <option value="corrections">Corrections Required</option>
                <option value="approved">Approved</option>
              </Select>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {mentorQueue.items.map((item) => {
              const meta = STATE_META[item.state] ?? STATE_META.not_started;
              const isSelected = item.projectId === selectedProjectId;
              return (
                <button
                  key={item.projectId}
                  type="button"
                  onClick={() => {
                    setSelectedProjectId(item.projectId);
                    setSearchParams({ project: item.projectId });
                  }}
                  className={`rounded-xl border p-3 text-left transition ${
                    isSelected
                      ? 'border-[var(--accent-primary)] bg-[var(--bg-canvas)]'
                      : 'border-[var(--border-warm)] bg-[var(--bg-surface)] hover:bg-[var(--bg-canvas)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--text-muted)]">
                      {item.groupNumber ? `${item.groupNumber} · ` : ''}
                      {item.teamName}
                    </span>
                    <Badge tone={meta.tone}>{meta.label}</Badge>
                  </div>
                  <p className="mt-1 truncate text-sm font-semibold text-[var(--text-ink)]">{item.projectTitle}</p>
                  <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                    {item.latestVersionNumber ? `v${item.latestVersionNumber} · ${item.submittedByName ?? ''}` : 'Not submitted'}
                    {item.approvedVersionNumber ? ` · Approved v${item.approvedVersionNumber}` : ''}
                  </p>
                </button>
              );
            })}
          </div>
        </Card>
      )}

      {wsLoading && !ws && <LoadingState label="Loading submission workspace..." />}

      {ws && (
        <>
          {/* Compact Workspace Header */}
          <Card className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-xl font-bold text-[var(--text-ink)]">Final Submission</h1>
                <Badge tone={(STATE_META[ws.submission.state] ?? STATE_META.draft).tone}>
                  {(STATE_META[ws.submission.state] ?? STATE_META.draft).label}
                </Badge>
                {ws.submission.approvedVersionNumber && (
                  <Badge tone="success">Approved v{ws.submission.approvedVersionNumber}</Badge>
                )}
              </div>
              <p className="text-sm font-medium text-[var(--text-ink)]">
                {ws.project.code} · {ws.project.title}
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                {ws.project.groupNumber ? `${ws.project.groupNumber} · ` : ''}
                {ws.project.teamName} · Mentor: {ws.project.mentorName ?? 'Assigned Mentor'} · Members:{' '}
                {ws.members.map((m) => `${m.name}${m.isLeader ? ' (Leader)' : ''}`).join(', ')}
              </p>
            </div>

            {ws.liveProgress && (
              <div className="rounded-xl border border-[var(--border-warm)] bg-[var(--bg-canvas)] px-4 py-2.5 text-right">
                <p className="text-[11px] uppercase tracking-wide text-[var(--text-muted)]">Team Progress (Advisory)</p>
                <p className="text-lg font-bold tabular-nums text-[var(--text-ink)]">
                  {ws.liveProgress.teamProgress.overallPercent != null
                    ? `${ws.liveProgress.teamProgress.overallPercent}%`
                    : 'Provisional / N/A'}
                </p>
              </div>
            )}
          </Card>

          {actionError && <Notice tone="error">{actionError}</Notice>}
          {notice && <Notice tone="success">{notice}</Notice>}

          {/* Approved Banner */}
          {ws.approvedVersion && (
            <Card className="flex flex-wrap items-center justify-between gap-3 border-[var(--color-success-border)] bg-[var(--color-success-bg)]">
              <div className="space-y-0.5 text-sm">
                <div className="flex items-center gap-2 font-semibold text-[var(--color-success)]">
                  <CheckCircle2 size={17} aria-hidden />
                  Approved Version v{ws.approvedVersion.versionNumber}
                </div>
                <p className="text-xs text-[var(--color-success)]">
                  Approved by {ws.approvedVersion.reviewedByName ?? ws.project.mentorName}
                  {ws.approvedVersion.reviewedAt ? ` on ${new Date(ws.approvedVersion.reviewedAt).toLocaleDateString()}` : ''}
                  {ws.approvedVersion.reviewFeedback ? ` · "${ws.approvedVersion.reviewFeedback}"` : ''}
                </p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => setViewVersion(ws.approvedVersion)}>
                <Eye size={14} className="mr-1" aria-hidden /> View Approved Submission
              </Button>
            </Card>
          )}

          {/* Readiness Summary */}
          <Card className="grid gap-3 sm:grid-cols-3">
            <div>
              <p className="text-xs text-[var(--text-muted)]">Required Documents</p>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text-ink)]">
                {ws.readiness.completedRequired} / {ws.readiness.totalRequired}
              </p>
            </div>
            <div>
              <p className="text-xs text-[var(--text-muted)]">Additional Attachments</p>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text-ink)]">
                {ws.readiness.optionalAttachedCount}
              </p>
            </div>
            <div>
              <p className="text-xs text-[var(--text-muted)]">Missing Mandatory Items</p>
              <p className="mt-0.5 text-xs font-medium text-[var(--text-ink)]">
                {ws.readiness.missingRequired.length === 0
                  ? 'All required items ready'
                  : ws.readiness.missingRequired.map((m) => m.name).join(', ')}
              </p>
            </div>
          </Card>

          {/* Mentor Review Panel for Pending Version */}
          {role === 'mentor' && ws.pendingVersion && (
            <Card className="space-y-4 border-[var(--accent-primary)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-bold text-[var(--text-ink)]">
                    Review Submission v{ws.pendingVersion.versionNumber}
                  </h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    Submitted by {ws.pendingVersion.submittedByName} on{' '}
                    {new Date(ws.pendingVersion.submittedAt).toLocaleString()}
                  </p>
                </div>
                <Badge tone="accent">Pending Review</Badge>
              </div>

              {ws.pendingVersion.summary && (
                <div className="rounded-xl bg-[var(--bg-canvas)] p-3 text-sm text-[var(--text-ink)]">
                  <p className="mb-1 text-xs font-semibold text-[var(--text-muted)]">Final Project Summary</p>
                  {ws.pendingVersion.summary}
                </div>
              )}

              <div className="flex flex-wrap gap-3 text-xs">
                {ws.pendingVersion.repositoryUrl && (
                  <a
                    href={ws.pendingVersion.repositoryUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-warm)] px-3 py-1.5 font-medium text-[var(--accent-primary)] hover:underline"
                  >
                    <FolderGit2 size={14} aria-hidden /> Repository <ExternalLink size={12} aria-hidden />
                  </a>
                )}
                {ws.pendingVersion.demoUrl && (
                  <a
                    href={ws.pendingVersion.demoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-warm)] px-3 py-1.5 font-medium text-[var(--accent-primary)] hover:underline"
                  >
                    Live Demo <ExternalLink size={12} aria-hidden />
                  </a>
                )}
                {ws.pendingVersion.videoUrl && (
                  <a
                    href={ws.pendingVersion.videoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-warm)] px-3 py-1.5 font-medium text-[var(--accent-primary)] hover:underline"
                  >
                    Demo Video <ExternalLink size={12} aria-hidden />
                  </a>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-[var(--text-muted)]">Submitted Documents</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {ws.pendingVersion.files.map((f) => (
                    <div
                      key={f.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-warm)] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[var(--text-ink)]">{f.requirementName}</p>
                        <p className="truncate text-[var(--text-muted)]">
                          {f.filename} · {formatBytes(f.bytes)}
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <a
                          href={api.finalSubmissionFileUrl(ws.project.id, f.id, true)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-lg border border-[var(--border-warm)] p-1.5 hover:bg-[var(--bg-canvas)]"
                          title="Preview"
                        >
                          <Eye size={14} aria-hidden />
                        </a>
                        <a
                          href={api.finalSubmissionFileUrl(ws.project.id, f.id, false)}
                          className="rounded-lg border border-[var(--border-warm)] p-1.5 hover:bg-[var(--bg-canvas)]"
                          title="Download"
                        >
                          <Download size={14} aria-hidden />
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {ws.liveProgress && (
                <div className="space-y-2 rounded-xl border border-[var(--border-warm)] bg-[var(--bg-canvas)] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[var(--text-ink)]">Individual &amp; Team Contributions (Live)</span>
                    {ws.pendingVersion.progressSnapshot?.teamProgress && (
                      <span className="text-[var(--text-muted)]">
                        At submission: {ws.pendingVersion.progressSnapshot.teamProgress.overallPercent ?? 'N/A'}%
                      </span>
                    )}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {ws.liveProgress.teammates.map((tm) => (
                      <div key={tm.studentId} className="rounded-lg bg-[var(--bg-surface)] px-3 py-2 text-xs">
                        <div className="flex justify-between font-semibold text-[var(--text-ink)]">
                          <span>{tm.name}</span>
                          <span className="tabular-nums">{tm.overallPercent ?? 'N/A'}%</span>
                        </div>
                        <div className="mt-0.5 text-[var(--text-muted)] tabular-nums">
                          Task: {tm.taskPercent ?? 'N/A'}% · Evidence: {tm.evidencePercent ?? 'N/A'}% · Attendance:{' '}
                          {tm.attendancePercent ?? 'N/A'}%
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <Field label="Mentor Feedback (required for corrections, optional for approval)">
                <Textarea
                  rows={2}
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                  placeholder="Provide review notes or correction instructions..."
                />
              </Field>
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="secondary" disabled={busy} onClick={() => void handleReview('corrections')}>
                  Request Corrections
                </Button>
                <Button loading={busy} onClick={() => void handleReview('approved')}>
                  Approve Submission
                </Button>
              </div>
            </Card>
          )}

          {/* Shared Draft Form (Students edit; Mentors manage requirements; Admin read-only) */}
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-[var(--text-ink)]">Required Documents</h2>
                {ws.draft.updatedAt && (
                  <p className="text-xs text-[var(--text-muted)]">
                    Draft rev {ws.draft.revision} · Last updated{' '}
                    {ws.draft.updatedByName ? `by ${ws.draft.updatedByName} ` : ''}
                    at {new Date(ws.draft.updatedAt).toLocaleString()}
                  </p>
                )}
              </div>
              {ws.permissions.canManageRequirements && (
                <Button size="sm" variant="secondary" onClick={openAddReq}>
                  <Plus size={14} className="mr-1" aria-hidden /> Add Requirement
                </Button>
              )}
            </div>

            {ws.submission.hasPendingVersion && role === 'student' && (
              <Notice tone="info">
                Version v{ws.pendingVersion?.versionNumber} is currently awaiting mentor review. You can continue saving
                draft edits; submitting a new version unlocks once this review finishes.
              </Notice>
            )}

            <div className="space-y-3">
              {activeReqs.map((req) => {
                const attached = ws.draft.files.find((f) => f.requirementId === req.id);
                return (
                  <div
                    key={req.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-warm)] p-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--text-ink)]">{req.name}</span>
                        <Badge tone={req.isRequired ? 'accent' : 'neutral'}>
                          {req.isRequired ? 'Required' : 'Optional'}
                        </Badge>
                        {req.kind === 'file' && req.acceptedFormats.length > 0 && (
                          <span className="text-[11px] uppercase text-[var(--text-muted)]">
                            {req.acceptedFormats.join(', ')}
                          </span>
                        )}
                      </div>
                      {req.instructions && <p className="text-xs text-[var(--text-muted)]">{req.instructions}</p>}

                      {req.kind === 'link' ? (
                        <Input
                          disabled={!ws.permissions.canEditDraft}
                          value={repositoryUrl}
                          onChange={(e) => setRepositoryUrl(e.target.value)}
                          placeholder="https://github.com/org/repo"
                          className="mt-1 max-w-xl"
                        />
                      ) : attached ? (
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--text-ink)]">
                          <FileCheck2 size={14} className="text-[var(--color-success)]" aria-hidden />
                          <span className="font-medium">{attached.filename}</span>
                          <span className="text-[var(--text-muted)]">({formatBytes(attached.bytes)})</span>
                          <a
                            href={api.finalSubmissionFileUrl(ws.project.id, attached.id, false)}
                            className="text-[var(--accent-primary)] hover:underline"
                          >
                            Download
                          </a>
                          {ws.permissions.canEditDraft && (
                            <button
                              type="button"
                              onClick={() => void handleRemoveFile(attached.id)}
                              className="inline-flex items-center gap-1 text-[var(--color-danger-text)] hover:underline"
                            >
                              <Trash2 size={12} aria-hidden /> Remove
                            </button>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs text-[var(--text-muted)]">No file uploaded yet.</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {req.kind === 'file' && ws.permissions.canEditDraft && (
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-warm)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-ink)] hover:bg-[var(--bg-canvas)]">
                          <Upload size={13} aria-hidden />
                          {attached ? 'Replace' : 'Upload'}
                          <input
                            type="file"
                            className="sr-only"
                            accept={req.acceptedFormats.map((f) => `.${f}`).join(',')}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) void handleUploadFile(file, req.id);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      )}
                      {ws.permissions.canManageRequirements && !req.isDefault && (
                        <>
                          <Button size="sm" variant="secondary" onClick={() => openEditReq(req)}>
                            Edit
                          </Button>
                          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void handleRetireReq(req.id)}>
                            Retire
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Summary & Additional Optional Documents */}
            <div className="space-y-3 border-t border-[var(--border-warm)] pt-4">
              <h3 className="text-sm font-semibold text-[var(--text-ink)]">Additional Documents &amp; Summary</h3>
              <Field label="Final Project Summary (optional)">
                <Textarea
                  rows={3}
                  disabled={!ws.permissions.canEditDraft}
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="Summarize your final project deliverables and highlights..."
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Project Demonstration Link (optional https://)">
                  <Input
                    disabled={!ws.permissions.canEditDraft}
                    value={demoUrl}
                    onChange={(e) => setDemoUrl(e.target.value)}
                    placeholder="https://demo.example.com"
                  />
                </Field>
                <Field label="Demonstration Video Link (optional https://)">
                  <Input
                    disabled={!ws.permissions.canEditDraft}
                    value={videoUrl}
                    onChange={(e) => setVideoUrl(e.target.value)}
                    placeholder="https://video.example.com/walkthrough"
                  />
                </Field>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--text-muted)]">
                    Supporting Documents ({additionalFiles.length})
                  </span>
                  {ws.permissions.canEditDraft && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-warm)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-canvas)]">
                      <Upload size={13} aria-hidden /> Add Supporting File
                      <input
                        type="file"
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleUploadFile(file, null);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  )}
                </div>
                {additionalFiles.length > 0 && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {additionalFiles.map((f) => (
                      <div
                        key={f.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-warm)] px-3 py-2 text-xs"
                      >
                        <span className="truncate font-medium text-[var(--text-ink)]">
                          {f.filename} ({formatBytes(f.bytes)})
                        </span>
                        <div className="flex shrink-0 items-center gap-2">
                          <a
                            href={api.finalSubmissionFileUrl(ws.project.id, f.id, false)}
                            className="text-[var(--accent-primary)] hover:underline"
                          >
                            Download
                          </a>
                          {ws.permissions.canEditDraft && (
                            <button
                              type="button"
                              onClick={() => void handleRemoveFile(f.id)}
                              className="text-[var(--color-danger-text)] hover:underline"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {ws.permissions.canEditDraft && (
              <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--border-warm)] pt-3">
                <Button variant="secondary" loading={busy} onClick={() => void handleSaveDraft()}>
                  Save Draft
                </Button>
                <Button loading={busy} disabled={busy || !ws.permissions.canSubmit} onClick={() => void handleSubmit()}>
                  {ws.submission.state === 'corrections'
                    ? 'Resubmit'
                    : ws.approvedVersion
                      ? 'Submit Updated Version'
                      : 'Submit to Mentor'}
                </Button>
              </div>
            )}
          </Card>

          {/* Submission History */}
          <Card className="space-y-3">
            <h2 className="font-display text-base font-bold text-[var(--text-ink)]">
              Submission History ({ws.versions.length})
            </h2>
            {ws.versions.length === 0 ? (
              <p className="text-sm text-[var(--text-muted)]">No versions submitted yet.</p>
            ) : (
              <div className="space-y-2">
                {ws.versions.map((ver) => {
                  const meta = STATE_META[ver.reviewState] ?? STATE_META.pending;
                  const isCurrentApproved = ws.submission.approvedVersionId === ver.id;
                  return (
                    <div
                      key={ver.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-warm)] p-3 text-sm"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[var(--text-ink)]">Version v{ver.versionNumber}</span>
                          <Badge tone={meta.tone}>{meta.label}</Badge>
                          {isCurrentApproved && <Badge tone="success">Approved Version</Badge>}
                        </div>
                        <p className="text-xs text-[var(--text-muted)]">
                          Submitted by {ver.submittedByName} · {new Date(ver.submittedAt).toLocaleString()} ·{' '}
                          {ver.files.length} file(s)
                        </p>
                        {ver.reviewFeedback && (
                          <p className="text-xs text-[var(--text-ink)]">
                            <span className="font-medium">Mentor feedback:</span> {ver.reviewFeedback}
                          </p>
                        )}
                      </div>
                      <Button size="sm" variant="secondary" onClick={() => setViewVersion(ver)}>
                        <Eye size={14} className="mr-1" aria-hidden /> Inspect
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </>
      )}

      {/* Version Snapshot Modal */}
      <Modal
        open={Boolean(viewVersion)}
        onClose={() => setViewVersion(null)}
        size="lg"
        title={viewVersion ? `Submission Version v${viewVersion.versionNumber}` : ''}
      >
        {viewVersion && ws && (
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
              <Badge tone={(STATE_META[viewVersion.reviewState] ?? STATE_META.pending).tone}>
                {(STATE_META[viewVersion.reviewState] ?? STATE_META.pending).label}
              </Badge>
              <span>Submitted by {viewVersion.submittedByName}</span>
              <span>{new Date(viewVersion.submittedAt).toLocaleString()}</span>
            </div>
            {viewVersion.summary && (
              <div className="rounded-xl bg-[var(--bg-canvas)] p-3 text-xs">{viewVersion.summary}</div>
            )}
            {viewVersion.repositoryUrl && (
              <div className="text-xs">
                <span className="font-semibold">Repository: </span>
                <a
                  href={viewVersion.repositoryUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[var(--accent-primary)] hover:underline"
                >
                  {viewVersion.repositoryUrl}
                </a>
              </div>
            )}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-[var(--text-muted)]">Attached Files</p>
              {viewVersion.files.map((f) => (
                <div
                  key={f.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-warm)] px-3 py-1.5 text-xs"
                >
                  <span>
                    <strong>{f.requirementName}:</strong> {f.filename} ({formatBytes(f.bytes)})
                  </span>
                  <a
                    href={api.finalSubmissionFileUrl(ws.project.id, f.id, false)}
                    className="font-semibold text-[var(--accent-primary)] hover:underline"
                  >
                    Download
                  </a>
                </div>
              ))}
            </div>
            {viewVersion.reviewFeedback && (
              <Notice tone={viewVersion.reviewState === 'corrections' ? 'error' : 'success'}>
                {viewVersion.reviewFeedback}
              </Notice>
            )}
          </div>
        )}
      </Modal>

      {/* Mentor Requirement Modal */}
      <Modal
        open={reqModalOpen}
        onClose={() => {
          if (!busy) setReqModalOpen(false);
        }}
        size="sm"
        title={editingReq ? 'Edit Document Requirement' : 'Add Document Requirement'}
      >
        <div className="space-y-3">
          {reqModalError && <Notice tone="error">{reqModalError}</Notice>}
          <Field label="Document Name" required error={reqNameError}>
            <Input
              value={reqName}
              invalid={Boolean(reqNameError)}
              onChange={(e) => {
                setReqName(e.target.value);
                if (reqNameError && e.target.value.trim().length >= 2) setReqNameError('');
              }}
              placeholder="e.g., Testing Report or System Architecture Document"
            />
          </Field>
          <Field label="Short Instructions (optional)">
            <Textarea
              rows={2}
              value={reqInstructions}
              onChange={(e) => setReqInstructions(e.target.value)}
              placeholder="Any format or content guidance for the team..."
            />
          </Field>
          <label className="flex items-center gap-2 text-sm text-[var(--text-ink)]">
            <input type="checkbox" checked={reqRequired} onChange={(e) => setReqRequired(e.target.checked)} />
            <span>Required before submission</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setReqModalOpen(false)}>
              Cancel
            </Button>
            <Button loading={busy} onClick={() => void handleSaveReq()}>
              Save Requirement
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
