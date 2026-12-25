import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  History,
  Paperclip,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  ProjectLifecycleState,
  ProposalContent,
  SimilarityMatchItem,
  StudentProjectWorkspaceResponse,
} from '../../../../packages/contracts';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, LoadingState, Modal, Notice, Textarea } from '../../components/ui';
import { api, messageFor } from '../../services/api';

const EMPTY_PROPOSAL: ProposalContent = {
  title: '',
  domain: '',
  abstract: '',
  problem: '',
  objectives: '',
  solution: '',
  technology: '',
  scope: '',
  outcomes: '',
};

const STATE_META: Record<ProjectLifecycleState, { label: string; tone: 'neutral' | 'accent' | 'success' | 'danger' }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  awaiting_review: { label: 'Awaiting Mentor Review', tone: 'accent' },
  corrections: { label: 'Corrections Requested', tone: 'danger' },
  rejected: { label: 'Rejected', tone: 'danger' },
  approved: { label: 'Approved Project', tone: 'success' },
};

export function StudentProjectSection() {
  const [data, setData] = useState<StudentProjectWorkspaceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);

  // Draft editor state
  const [form, setForm] = useState<ProposalContent>(EMPTY_PROPOSAL);
  const [dirty, setDirty] = useState(false);
  const [similarity, setSimilarity] = useState<SimilarityMatchItem[]>([]);
  const [checkingSim, setCheckingSim] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Modification modal state
  const [modModalOpen, setModModalOpen] = useState(false);
  const [modReason, setModReason] = useState('');
  const [modForm, setModForm] = useState<ProposalContent>(EMPTY_PROPOSAL);
  const [modError, setModError] = useState('');

  // Version history modal
  const [inspectingVersionNum, setInspectingVersionNum] = useState<number | null>(null);

  const syncForm = useCallback((res: StudentProjectWorkspaceResponse) => {
    const src = res.project?.draft?.proposal ?? res.project?.approvedVersion?.proposal ?? EMPTY_PROPOSAL;
    setForm({ ...EMPTY_PROPOSAL, ...src });
    setDirty(false);
    setSimilarity(res.project?.similarity ?? []);
  }, []);

  const loadProject = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      api
        .studentProject(signal)
        .then((res) => {
          if (!signal?.aborted) {
            setData(res);
            syncForm(res);
          }
        })
        .catch((err) => {
          if (!signal?.aborted) setError(messageFor(err));
        })
        .finally(() => {
          if (!signal?.aborted) setLoading(false);
        });
    },
    [syncForm],
  );

  useEffect(() => {
    const controller = new AbortController();
    loadProject(controller.signal);
    return () => controller.abort();
  }, [loadProject]);

  function updateField(key: keyof ProposalContent, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
  }

  async function handleSaveDraft(e?: FormEvent) {
    if (e) e.preventDefault();
    setBusy(true);
    setActionError('');
    setFlash('');
    try {
      await api.studentSaveProjectDraft({
        revision: data?.project?.draft?.revision,
        proposal: form,
      });
      setFlash('Proposal draft saved.');
      loadProject();
    } catch (err) {
      setActionError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckSimilarity() {
    if (!form.title.trim()) return;
    setCheckingSim(true);
    try {
      const res = await api.studentTitleSimilarity(form.title);
      setSimilarity(res.matches);
    } catch (err) {
      setActionError(messageFor(err));
    } finally {
      setCheckingSim(false);
    }
  }

  async function handleUploadFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !data?.project?.draft) return;
    setBusy(true);
    setActionError('');
    setFlash('');
    try {
      await api.uploadProjectDocument(data.project.id, file, data.project.draft.revision);
      setFlash(`Attached ${file.name} to proposal draft.`);
      loadProject();
    } catch (err) {
      setActionError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDetachFile(docId: string) {
    if (!data?.project?.draft) return;
    setBusy(true);
    setActionError('');
    try {
      await api.detachProjectDocument(data.project.id, docId, data.project.draft.revision);
      setFlash('Removed attachment from draft.');
      loadProject();
    } catch (err) {
      setActionError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitProposal() {
    if (!data?.project?.draft) return;
    setBusy(true);
    setActionError('');
    setFlash('');
    try {
      if (dirty) {
        await api.studentSaveProjectDraft({
          revision: data.project.draft.revision,
          proposal: form,
        });
        const refreshed = await api.studentProject();
        if (!refreshed.project?.draft) throw new Error('Unable to reload saved draft.');
        await api.studentSubmitProposal(refreshed.project.id, refreshed.project.draft.revision);
      } else {
        await api.studentSubmitProposal(data.project.id, data.project.draft.revision);
      }
      setFlash('Proposal submitted for mentor review.');
      loadProject();
    } catch (err) {
      setActionError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  const [modFieldErrors, setModFieldErrors] = useState<Record<string, string>>({});

  function openModificationModal() {
    if (!data?.project) return;
    const base = data.project.openModification?.proposedProposal ?? data.project.approvedVersion?.proposal ?? EMPTY_PROPOSAL;
    setModForm({ ...EMPTY_PROPOSAL, ...base });
    setModReason(data.project.openModification?.reason ?? '');
    setModError('');
    setModFieldErrors({});
    setModModalOpen(true);
  }

  async function handleSaveModification(submitAfter: boolean) {
    if (!data?.project) return;
    const errs: Record<string, string> = {};
    if (modReason.trim().length < 5) {
      errs.reason = 'Modification reason must be at least 5 characters.';
    }
    if (modForm.title.trim().length < 3) {
      errs.title = 'Project title must be at least 3 characters.';
    }
    if (Object.keys(errs).length > 0) {
      setModFieldErrors(errs);
      return;
    }
    setModFieldErrors({});
    setBusy(true);
    setModError('');
    try {
      const saved = await api.studentSaveModificationDraft(data.project.id, {
        reason: modReason,
        proposal: modForm,
        revision: data.project.openModification?.revision,
      });
      if (submitAfter) {
        await api.studentSubmitModification(data.project.id, saved.modificationId, saved.revision);
        setFlash('Modification request submitted for mentor review.');
      } else {
        setFlash('Modification draft saved.');
      }
      setModModalOpen(false);
      loadProject();
    } catch (err) {
      setModError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) return <LoadingState label="Loading project workspace..." />;
  if (error && !data) return <ErrorState message={error} onRetry={() => loadProject()} />;
  if (!data) return null;

  const project = data.project;
  const isEditable = !project || ['draft', 'corrections', 'rejected'].includes(project.state);
  const latestReviewed = project?.versions.find((v) => v.decision !== null);
  const inspectingVersion = project?.versions.find((v) => v.number === inspectingVersionNum) ?? null;

  return (
    <div className="space-y-6">
      {flash && <Notice tone="success">{flash}</Notice>}
      {actionError && <Notice tone="error">{actionError}</Notice>}

      {!data.eligible && !project && (
        <EmptyState
          title="Project proposal unavailable"
          description={data.readiness.blockers.join(' ')}
        />
      )}

      {!data.readiness.isReady && project && (
        <Notice tone="error">
          <div className="flex items-start gap-2 text-xs">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden />
            <div>
              <p className="font-semibold">Team readiness incomplete</p>
              <p>{data.readiness.blockers.join(' ')} Official submissions are paused until resolved.</p>
            </div>
          </div>
        </Notice>
      )}

      {/* Official Approved Project Workspace */}
      {project && project.state === 'approved' && project.approvedVersion && (
        <Card className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-warm)] pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="accent">{project.projectCode}</Badge>
                <Badge tone="success">
                  <CheckCircle2 size={12} className="mr-1" aria-hidden />
                  Approved (v{project.approvedVersion.number})
                </Badge>
                {project.openModification && (
                  <Badge tone="accent">
                    Modification: {project.openModification.state.replace('_', ' ')}
                  </Badge>
                )}
              </div>
              <h2 className="mt-2 text-xl font-bold text-[var(--text-ink)]">
                {project.approvedVersion.proposal.title}
              </h2>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Domain: {project.approvedVersion.proposal.domain} · Mentor: {project.mentorName} · Approved{' '}
                {project.approvedVersion.reviewedAt
                  ? new Date(project.approvedVersion.reviewedAt).toLocaleDateString()
                  : ''}
              </p>
            </div>

            {(!project.openModification || ['draft', 'corrections'].includes(project.openModification.state)) && (
              <Button variant="secondary" size="sm" onClick={openModificationModal} disabled={!data.readiness.isReady}>
                {project.openModification ? 'Edit Modification Request' : 'Request Modification'}
              </Button>
            )}
          </div>

          {project.openModification && project.openModification.state === 'corrections' && (
            <Notice tone="error">
              <p className="text-xs font-semibold">Modification corrections requested:</p>
              <p className="text-xs">{project.openModification.reviewFeedback}</p>
            </Notice>
          )}

          {project.openModification && project.openModification.state === 'awaiting_review' && (
            <Notice tone="info">
              <p className="text-xs">
                A modification request ({project.openModification.changedFields.join(', ')}) is awaiting mentor review.
                The approved v{project.approvedVersion.number} content below remains active.
              </p>
            </Notice>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            {[
              ['Abstract', project.approvedVersion.proposal.abstract],
              ['Problem Statement', project.approvedVersion.proposal.problem],
              ['Objectives', project.approvedVersion.proposal.objectives],
              ['Proposed Solution', project.approvedVersion.proposal.solution],
              ['Technology Stack', project.approvedVersion.proposal.technology],
              ['Project Scope', project.approvedVersion.proposal.scope],
              ['Expected Outcomes', project.approvedVersion.proposal.outcomes],
            ].map(([label, val]) => (
              <div key={label} className="rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] p-3.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">{label}</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-[var(--text-ink)]">{val}</p>
              </div>
            ))}
          </div>

          {project.approvedVersion.attachments.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Approved Supporting Documents
              </p>
              <div className="flex flex-wrap gap-2">
                {project.approvedVersion.attachments.map((att) => (
                  <a
                    key={att.id}
                    href={att.downloadUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)]"
                  >
                    <Download size={13} aria-hidden />
                    {att.filename}
                  </a>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Proposal Draft / Submission Form (when no project yet or editable/awaiting_review) */}
      {(data.eligible || project) && (!project || project.state !== 'approved') && (
        <Card className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-warm)] pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-[var(--text-ink)]">
                  {project ? `${project.projectCode} · Project Proposal` : 'Create Project Proposal'}
                </h2>
                {project && <Badge tone={STATE_META[project.state].tone}>{STATE_META[project.state].label}</Badge>}
                {dirty && <Badge tone="accent">Unsaved changes</Badge>}
              </div>
              {project?.draft && (
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Revision #{project.draft.revision} · Last saved by {project.draft.updatedByName} at{' '}
                  {new Date(project.draft.updatedAt).toLocaleString()}
                </p>
              )}
            </div>
          </div>

          {latestReviewed && (project?.state === 'corrections' || project?.state === 'rejected') && (
            <Notice tone="error">
              <div className="text-xs">
                <p className="font-semibold">
                  Mentor Feedback (v{latestReviewed.number} — {latestReviewed.decision}):
                </p>
                <p className="mt-0.5">{latestReviewed.feedback}</p>
              </div>
            </Notice>
          )}

          {project?.state === 'awaiting_review' && project.pendingVersion && (
            <Notice tone="info">
              <p className="text-xs">
                Version v{project.pendingVersion.number} was submitted by {project.pendingVersion.submittedByName} on{' '}
                {new Date(project.pendingVersion.submittedAt).toLocaleString()} and is awaiting mentor review.
              </p>
            </Notice>
          )}

          <form onSubmit={handleSaveDraft} className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Project Title" htmlFor="prop-title" hint="Required for submission (8–160 chars)">
                <div className="flex gap-2">
                  <Input
                    id="prop-title"
                    value={form.title}
                    disabled={!isEditable}
                    onChange={(e) => updateField('title', e.target.value)}
                    placeholder="e.g., Smart Academic Attendance & Analytics"
                    maxLength={160}
                  />
                  {isEditable && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={checkingSim || !form.title.trim()}
                      onClick={() => void handleCheckSimilarity()}
                    >
                      <Sparkles size={14} aria-hidden />
                      Check
                    </Button>
                  )}
                </div>
              </Field>

              <Field label="Project Domain" htmlFor="prop-domain" hint="Required for submission (2–100 chars)">
                <Input
                  id="prop-domain"
                  value={form.domain}
                  disabled={!isEditable}
                  onChange={(e) => updateField('domain', e.target.value)}
                  placeholder="e.g., Distributed Systems, FinTech, Healthcare"
                  maxLength={100}
                />
              </Field>
            </div>

            {similarity.length > 0 && (
              <div className="rounded-lg border border-[var(--border-warm)] bg-[var(--bg-cream)]/40 p-3 text-xs">
                <p className="font-semibold text-[var(--text-ink)]">Advisory Title Similarity Matches</p>
                <ul className="mt-1 space-y-1">
                  {similarity.map((m, idx) => (
                    <li key={idx} className="flex items-center gap-2">
                      <Badge tone={m.match === 'exact' ? 'danger' : 'accent'}>{m.match}</Badge>
                      <span>
                        {m.projectCode ? `${m.projectCode} · ` : ''}
                        {m.title}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Abstract" htmlFor="prop-abstract" hint="Min 15 chars for submission">
                <Textarea
                  id="prop-abstract"
                  rows={3}
                  disabled={!isEditable}
                  value={form.abstract}
                  onChange={(e) => updateField('abstract', e.target.value)}
                />
              </Field>
              <Field label="Problem Statement" htmlFor="prop-problem" hint="Min 15 chars for submission">
                <Textarea
                  id="prop-problem"
                  rows={3}
                  disabled={!isEditable}
                  value={form.problem}
                  onChange={(e) => updateField('problem', e.target.value)}
                />
              </Field>
              <Field label="Objectives" htmlFor="prop-objectives" hint="Min 10 chars for submission">
                <Textarea
                  id="prop-objectives"
                  rows={3}
                  disabled={!isEditable}
                  value={form.objectives}
                  onChange={(e) => updateField('objectives', e.target.value)}
                />
              </Field>
              <Field label="Proposed Solution" htmlFor="prop-solution" hint="Min 10 chars for submission">
                <Textarea
                  id="prop-solution"
                  rows={3}
                  disabled={!isEditable}
                  value={form.solution}
                  onChange={(e) => updateField('solution', e.target.value)}
                />
              </Field>
              <Field label="Technology Stack" htmlFor="prop-tech" hint="Min 2 chars for submission">
                <Input
                  id="prop-tech"
                  disabled={!isEditable}
                  value={form.technology}
                  onChange={(e) => updateField('technology', e.target.value)}
                  placeholder="React, Node.js, PostgreSQL"
                />
              </Field>
              <Field label="Project Scope" htmlFor="prop-scope" hint="Min 10 chars for submission">
                <Input
                  id="prop-scope"
                  disabled={!isEditable}
                  value={form.scope}
                  onChange={(e) => updateField('scope', e.target.value)}
                />
              </Field>
            </div>

            <Field label="Expected Outcomes" htmlFor="prop-outcomes" hint="Min 10 chars for submission">
              <Textarea
                id="prop-outcomes"
                rows={2}
                disabled={!isEditable}
                value={form.outcomes}
                onChange={(e) => updateField('outcomes', e.target.value)}
              />
            </Field>

            {/* Supporting Attachments (available once draft exists) */}
            {project?.draft && (
              <div className="space-y-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-ink)]">
                    <Paperclip size={14} aria-hidden />
                    Supporting Documents (optional · PDF, DOCX, PNG, JPEG · max 10 MB)
                  </span>
                  {isEditable && (
                    <>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".pdf,.docx,.png,.jpg,.jpeg"
                        className="hidden"
                        onChange={(e) => void handleUploadFile(e)}
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={busy || project.draft.attachments.length >= 5}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        Upload Document
                      </Button>
                    </>
                  )}
                </div>
                {project.draft.attachments.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">No documents attached to the current draft.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {project.draft.attachments.map((att) => (
                      <div
                        key={att.id}
                        className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs"
                      >
                        <a
                          href={att.downloadUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center gap-1 font-medium text-[var(--text-ink)] hover:underline"
                        >
                          <FileText size={13} aria-hidden />
                          {att.filename}
                        </a>
                        {isEditable && (
                          <button
                            type="button"
                            aria-label={`Remove ${att.filename}`}
                            onClick={() => void handleDetachFile(att.id)}
                            className="text-[var(--text-muted)] hover:text-[var(--color-danger-text)]"
                          >
                            <Trash2 size={13} aria-hidden />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {isEditable && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <span className="text-xs text-[var(--text-muted)]">
                  {data.isLeader
                    ? 'You are the Team Leader and can officially submit this proposal.'
                    : 'All active members can edit the draft; only the appointed Team Leader can submit.'}
                </span>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" variant="secondary" loading={busy}>
                    {busy ? 'Saving...' : 'Save Draft'}
                  </Button>
                  {project && data.isLeader && (
                    <Button
                      type="button"
                      loading={busy}
                      disabled={busy || !data.readiness.isReady}
                      onClick={() => void handleSubmitProposal()}
                    >
                      <Send size={14} aria-hidden />
                      {project.state === 'corrections' ? 'Resubmit Proposal' : 'Submit Proposal'}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </form>
        </Card>
      )}

      {/* Version History & Project Activity */}
      {project && project.versions.length > 0 && (
        <Card className="space-y-4">
          <h3 className="flex items-center gap-2 text-base font-semibold text-[var(--text-ink)]">
            <History size={16} aria-hidden className="text-[var(--accent-primary)]" />
            Submission & Version History ({project.versions.length})
          </h3>
          <div className="divide-y divide-[var(--border-warm)] rounded-lg border border-[var(--border-warm)]">
            {project.versions.map((v) => (
              <div key={v.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--text-ink)]">
                      v{v.number} — {v.proposal.title}
                    </span>
                    {v.isApproved && <Badge tone="success">Current Approved</Badge>}
                    {v.isPending && <Badge tone="accent">Awaiting Review</Badge>}
                    {v.decision && !v.isApproved && (
                      <Badge tone={v.decision === 'approved' ? 'neutral' : 'danger'}>{v.decision}</Badge>
                    )}
                  </div>
                  <p className="text-[var(--text-muted)]">
                    Submitted by {v.submittedByName} on {new Date(v.submittedAt).toLocaleString()}
                    {v.feedback ? ` · Feedback: ${v.feedback}` : ''}
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={() => setInspectingVersionNum(v.number)}>
                  Inspect
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {project && project.activity.length > 0 && (
        <Card className="space-y-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-ink)]">
            <Clock size={15} aria-hidden className="text-[var(--accent-primary)]" />
            Project Activity History
          </h3>
          <ul className="space-y-1.5 text-xs text-[var(--text-muted)]">
            {project.activity.slice(0, 10).map((ev) => (
              <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>{ev.summary}</span>
                <span>{new Date(ev.createdAt).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Read-only Version Inspection Modal */}
      <Modal
        open={inspectingVersion !== null}
        onClose={() => setInspectingVersionNum(null)}
        size="lg"
        title={`Proposal v${inspectingVersion?.number ?? ''} — ${inspectingVersion?.proposal.title ?? ''}`}
        description={
          inspectingVersion
            ? `Submitted by ${inspectingVersion.submittedByName} · ${inspectingVersion.decision ?? 'Pending review'}`
            : ''
        }
      >
        {inspectingVersion && (
          <div className="space-y-3 text-xs">
            {inspectingVersion.feedback && (
              <Notice tone={inspectingVersion.decision === 'approved' ? 'info' : 'error'}>
                <strong>Mentor feedback:</strong> {inspectingVersion.feedback}
              </Notice>
            )}
            {[
              ['Domain', inspectingVersion.proposal.domain],
              ['Abstract', inspectingVersion.proposal.abstract],
              ['Problem', inspectingVersion.proposal.problem],
              ['Objectives', inspectingVersion.proposal.objectives],
              ['Solution', inspectingVersion.proposal.solution],
              ['Technology', inspectingVersion.proposal.technology],
              ['Scope', inspectingVersion.proposal.scope],
              ['Outcomes', inspectingVersion.proposal.outcomes],
            ].map(([label, val]) => (
              <div key={label}>
                <p className="font-semibold text-[var(--text-muted)]">{label}</p>
                <p className="whitespace-pre-wrap text-[var(--text-ink)]">{val}</p>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* Approved Project Modification Modal */}
      <Modal
        open={modModalOpen}
        onClose={() => {
          if (!busy) setModModalOpen(false);
        }}
        size="lg"
        title="Request Project Modification"
        description="Official approved content stays active while your modification request is reviewed."
      >
        <div className="space-y-3">
          {modError && <Notice tone="error">{modError}</Notice>}
          <Field label="Reason for modification" htmlFor="mod-reason" required error={modFieldErrors.reason}>
            <Input
              id="mod-reason"
              value={modReason}
              invalid={Boolean(modFieldErrors.reason)}
              onChange={(e) => {
                setModReason(e.target.value);
                if (modFieldErrors.reason && e.target.value.trim().length >= 5) {
                  setModFieldErrors((prev) => ({ ...prev, reason: '' }));
                }
              }}
              placeholder="Explain why the approved project needs updates"
              minLength={5}
              maxLength={500}
              required
            />
          </Field>
          <Field label="Project Title" htmlFor="mod-title" required error={modFieldErrors.title}>
            <Input
              id="mod-title"
              value={modForm.title}
              invalid={Boolean(modFieldErrors.title)}
              onChange={(e) => {
                setModForm((prev) => ({ ...prev, title: e.target.value }));
                if (modFieldErrors.title && e.target.value.trim().length >= 3) {
                  setModFieldErrors((prev) => ({ ...prev, title: '' }));
                }
              }}
            />
          </Field>
          <Field label="Technology Stack" htmlFor="mod-tech">
            <Input
              id="mod-tech"
              value={modForm.technology}
              onChange={(e) => setModForm((prev) => ({ ...prev, technology: e.target.value }))}
            />
          </Field>
          <Field label="Project Scope" htmlFor="mod-scope">
            <Textarea
              id="mod-scope"
              rows={2}
              value={modForm.scope}
              onChange={(e) => setModForm((prev) => ({ ...prev, scope: e.target.value }))}
            />
          </Field>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setModModalOpen(false)}>
              Cancel
            </Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => void handleSaveModification(false)}>
              Save Draft
            </Button>
            {data.isLeader && (
              <Button type="button" loading={busy} onClick={() => void handleSaveModification(true)}>
                Submit Modification
              </Button>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
