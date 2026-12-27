import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, ClipboardCheck, Download, Eye, History, MessageSquareWarning, XCircle } from 'lucide-react';
import type { MentorProjectsResponse, ProjectDetail, ProjectVersionItem } from '../../../packages/contracts';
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
} from '../components/ui';
import { api, messageFor } from '../services/api';

const STATE_BADGE: Record<string, { label: string; tone: 'neutral' | 'accent' | 'success' | 'danger' }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  awaiting_review: { label: 'Awaiting Review', tone: 'accent' },
  corrections: { label: 'Corrections Requested', tone: 'danger' },
  rejected: { label: 'Rejected', tone: 'danger' },
  approved: { label: 'Approved', tone: 'success' },
};

export function MentorReviewInboxPage() {
  const [searchParams] = useSearchParams();
  const [data, setData] = useState<MentorProjectsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState(() => {
    const f = searchParams.get('filter');
    if (f === 'proposals') return 'awaiting_review';
    if (f === 'modifications') return 'approved';
    return '';
  });
  const [busy, setBusy] = useState(false);

  // Proposal review modal
  const [reviewing, setReviewing] = useState<{
    project: ProjectDetail;
    decision: 'approved' | 'corrections' | 'rejected';
    mode: 'proposal' | 'modification';
  } | null>(null);
  const [feedback, setFeedback] = useState('');
  const [modalError, setModalError] = useState('');
  const [feedbackError, setFeedbackError] = useState('');

  // History & full proposal modals
  const [historyProject, setHistoryProject] = useState<ProjectDetail | null>(null);
  const [fullProposalView, setFullProposalView] = useState<{
    project: ProjectDetail;
    version: ProjectVersionItem;
  } | null>(null);

  const loadQueue = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      const params = new URLSearchParams({ search, state: stateFilter });
      api
        .mentorProjects(params, signal)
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
    [search, stateFilter],
  );

  useEffect(() => {
    const controller = new AbortController();
    loadQueue(controller.signal);
    return () => controller.abort();
  }, [loadQueue]);

  function openReviewModal(
    project: ProjectDetail,
    decision: 'approved' | 'corrections' | 'rejected',
    mode: 'proposal' | 'modification',
  ) {
    setReviewing({ project, decision, mode });
    setFeedback('');
    setModalError('');
    setFeedbackError('');
  }

  async function handleConfirmReview(e: FormEvent) {
    e.preventDefault();
    if (!reviewing) return;
    if (reviewing.decision !== 'approved' && feedback.trim().length < 3) {
      setFeedbackError('Please provide feedback of at least 3 characters.');
      return;
    }
    setFeedbackError('');
    setBusy(true);
    setModalError('');
    try {
      if (reviewing.mode === 'proposal') {
        if (!reviewing.project.pendingVersion) throw new Error('No pending proposal version found.');
        await api.mentorReviewProposal(reviewing.project.id, {
          versionId: reviewing.project.pendingVersion.id,
          decision: reviewing.decision,
          feedback: feedback.trim() || undefined,
        });
        setFlash(`Proposal ${reviewing.decision} for ${reviewing.project.teamName}.`);
      } else {
        if (!reviewing.project.openModification) throw new Error('No pending modification found.');
        await api.mentorReviewModification(reviewing.project.id, reviewing.project.openModification.id, {
          decision: reviewing.decision,
          feedback: feedback.trim() || undefined,
        });
        setFlash(`Modification ${reviewing.decision} for ${reviewing.project.teamName}.`);
      }
      setReviewing(null);
      loadQueue();
    } catch (err) {
      setModalError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[var(--text-ink)]">Proposal & Modification Review Inbox</h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          Review submitted team proposals, inspect title similarity and attachments, and approve or request corrections.
        </p>
      </div>

      {data?.counts && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[
            ['Total Projects', data.counts.total],
            ['Pending Proposals', data.counts.pendingProposalReviews],
            ['Pending Modifications', data.counts.pendingModificationReviews],
            ['Approved Projects', data.counts.approved],
            ['Corrections', data.counts.corrections],
          ].map(([label, val]) => (
            <Card key={String(label)} className="px-3.5 py-2.5">
              <p className="text-xs text-[var(--text-muted)]">{label}</p>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text-ink)]">{val}</p>
            </Card>
          ))}
        </div>
      )}

      {flash && <Notice tone="success">{flash}</Notice>}

      <Card className="grid gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <SearchField
            aria-label="Search proposals"
            placeholder="Search project code, title, or team name..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Select aria-label="Filter by status" value={stateFilter} onChange={(e) => setStateFilter(e.target.value)}>
          <option value="">All statuses</option>
          <option value="awaiting_review">Awaiting Review</option>
          <option value="corrections">Corrections Requested</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
          <option value="draft">Draft</option>
        </Select>
      </Card>

      {error ? (
        <ErrorState message={error} onRetry={() => loadQueue()} />
      ) : loading && !data ? (
        <LoadingState label="Loading review queue..." />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          title="No proposals in review queue"
          description="Proposals submitted by your supervised teams will appear here."
        />
      ) : (
        <div className="space-y-4">
          {data.items.map((proj) => {
            const sMeta = STATE_BADGE[proj.state] ?? STATE_BADGE.draft;
            const activeVer = proj.pendingVersion ?? proj.approvedVersion ?? proj.versions[0] ?? null;
            const pendingMod = proj.openModification?.state === 'awaiting_review' ? proj.openModification : null;

            return (
              <Card key={proj.id} className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-warm)] pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="accent">{proj.projectCode}</Badge>
                      {proj.groupNumber && <Badge tone="neutral">{proj.groupNumber}</Badge>}
                      <Badge tone={sMeta.tone}>{sMeta.label}</Badge>
                      {pendingMod && <Badge tone="accent">Modification Awaiting Review</Badge>}
                    </div>
                    <h2 className="mt-1.5 text-lg font-bold text-[var(--text-ink)]">
                      {proj.title || 'Untitled Draft'}
                    </h2>
                    <p className="text-xs text-[var(--text-muted)]">
                      Team: {proj.teamName} · {proj.sessionLabel}
                      {activeVer ? ` · v${activeVer.number} submitted by ${activeVer.submittedByName}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {activeVer && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setFullProposalView({ project: proj, version: activeVer })}
                      >
                        <Eye size={14} aria-hidden />
                        View Full Proposal
                      </Button>
                    )}
                    <Button variant="secondary" size="sm" onClick={() => setHistoryProject(proj)}>
                      <History size={14} aria-hidden />
                      Versions ({proj.versions.length})
                    </Button>
                  </div>
                </div>

                {proj.readiness && !proj.readiness.isReady && (
                  <Notice tone="error">
                    <span className="text-xs">
                      Team readiness incomplete ({proj.readiness.blockers.join(' ')}). Approval is blocked until restored.
                    </span>
                  </Notice>
                )}

                {proj.similarity.length > 0 && (
                  <div className="rounded-lg border border-[var(--border-warm)] bg-[var(--bg-cream)]/40 p-3 text-xs">
                    <span className="font-semibold text-[var(--text-ink)]">Advisory Title Similarity: </span>
                    {proj.similarity.map((m) => `${m.projectCode ?? ''} "${m.title}" (${m.match})`).join(' · ')}
                  </div>
                )}

                {activeVer && (
                  <div className="grid gap-3 text-xs md:grid-cols-2">
                    <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
                      <p className="font-semibold text-[var(--text-muted)]">Domain & Technology</p>
                      <p className="mt-1 text-[var(--text-ink)]">
                        {activeVer.proposal.domain} · {activeVer.proposal.technology}
                      </p>
                    </div>
                    <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
                      <p className="font-semibold text-[var(--text-muted)]">Abstract</p>
                      <p className="mt-1 text-[var(--text-ink)]">{activeVer.proposal.abstract}</p>
                    </div>
                  </div>
                )}

                {activeVer && activeVer.attachments.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {activeVer.attachments.map((att) => (
                      <a
                        key={att.id}
                        href={att.downloadUrl}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] px-3 py-1 text-xs font-medium text-[var(--text-ink)] hover:border-[var(--accent-primary)]"
                      >
                        <Download size={12} aria-hidden />
                        {att.filename}
                      </a>
                    ))}
                  </div>
                )}

                {proj.state === 'awaiting_review' && proj.pendingVersion && (
                  <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--border-warm)] pt-3">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => openReviewModal(proj, 'rejected', 'proposal')}
                    >
                      <XCircle size={14} aria-hidden />
                      Reject
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => openReviewModal(proj, 'corrections', 'proposal')}
                    >
                      <MessageSquareWarning size={14} aria-hidden />
                      Request Corrections
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy || !(proj.readiness?.isReady ?? true)}
                      onClick={() => openReviewModal(proj, 'approved', 'proposal')}
                    >
                      <CheckCircle2 size={14} aria-hidden />
                      Approve Proposal
                    </Button>
                  </div>
                )}

                {pendingMod && (
                  <div className="space-y-3 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-semibold text-[var(--text-ink)]">
                        <ClipboardCheck size={14} aria-hidden />
                        Pending Modification Request ({pendingMod.changedFields.join(', ')})
                      </span>
                      <span className="text-[var(--text-muted)]">Reason: {pendingMod.reason}</span>
                    </div>
                    <div className="grid gap-2 md:grid-cols-2">
                      {pendingMod.changedFields.map((fieldKey) => (
                        <div key={fieldKey} className="rounded border border-[var(--border-warm)] bg-[var(--bg-surface)] p-2.5">
                          <p className="font-semibold uppercase text-[var(--text-muted)]">{fieldKey}</p>
                          <p className="mt-1 text-[var(--text-muted)]">
                            Current:{' '}
                            {(proj.approvedVersion?.proposal as unknown as Record<string, string> | undefined)?.[fieldKey] ?? '—'}
                          </p>
                          <p className="mt-1 font-medium text-[var(--text-ink)]">
                            Proposed:{' '}
                            {(pendingMod.proposedProposal as unknown as Record<string, string>)[fieldKey] ?? '—'}
                          </p>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        onClick={() => openReviewModal(proj, 'rejected', 'modification')}
                      >
                        Reject Modification
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        onClick={() => openReviewModal(proj, 'corrections', 'modification')}
                      >
                        Request Corrections
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy || !(proj.readiness?.isReady ?? true)}
                        onClick={() => openReviewModal(proj, 'approved', 'modification')}
                      >
                        Approve Modification
                      </Button>
                    </div>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Review Decision Modal */}
      <Modal
        open={reviewing !== null}
        onClose={() => {
          if (!busy) setReviewing(null);
        }}
        size="sm"
        title={`${reviewing?.decision === 'approved' ? 'Approve' : reviewing?.decision === 'corrections' ? 'Request Corrections' : 'Reject'} ${reviewing?.mode === 'modification' ? 'Modification' : 'Proposal'}`}
        description={reviewing ? `${reviewing.project.projectCode} · ${reviewing.project.teamName}` : ''}
      >
        {reviewing && (
          <form onSubmit={handleConfirmReview} noValidate className="space-y-4">
            {modalError && <Notice tone="error">{modalError}</Notice>}
            <Field
              label={reviewing.decision === 'approved' ? 'Approval comment (optional)' : 'Feedback / Reason'}
              htmlFor="mentor-review-feedback"
              required={reviewing.decision !== 'approved'}
              error={feedbackError}
            >
              <Input
                id="mentor-review-feedback"
                value={feedback}
                invalid={Boolean(feedbackError)}
                onChange={(e) => {
                  setFeedback(e.target.value);
                  if (feedbackError && e.target.value.trim().length >= 3) setFeedbackError('');
                }}
                required={reviewing.decision !== 'approved'}
                minLength={reviewing.decision === 'approved' ? 0 : 3}
                maxLength={3000}
                placeholder="Provide clear academic feedback for the team"
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setReviewing(null)}>
                Cancel
              </Button>
              <Button type="submit" variant={reviewing.decision === 'rejected' ? 'danger' : 'primary'} disabled={busy}>
                {busy ? 'Submitting...' : 'Confirm Decision'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Version History Modal */}
      <Modal
        open={historyProject !== null}
        onClose={() => setHistoryProject(null)}
        size="lg"
        title={`Version History — ${historyProject?.projectCode ?? ''}`}
        description={historyProject?.teamName ?? ''}
      >
        {historyProject && (
          <div className="divide-y divide-[var(--border-warm)] text-xs">
            {historyProject.versions.map((v) => (
              <div key={v.id} className="space-y-1.5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-ink)]">
                    v{v.number} — {v.proposal.title}
                  </span>
                  <div className="flex items-center gap-2">
                    {v.isApproved ? (
                      <Badge tone="success">Approved</Badge>
                    ) : v.decision ? (
                      <Badge tone="neutral">{v.decision}</Badge>
                    ) : (
                      <Badge tone="accent">Pending</Badge>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setFullProposalView({ project: historyProject, version: v })}
                    >
                      <Eye size={13} aria-hidden />
                      View Full Proposal
                    </Button>
                  </div>
                </div>
                <p className="text-[var(--text-muted)]">
                  Submitted by {v.submittedByName} · {new Date(v.submittedAt).toLocaleString()}
                </p>
                {v.feedback && <p className="text-[var(--text-ink)]">Feedback: {v.feedback}</p>}
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* Full Submitted Proposal Modal (Immutable Version) */}
      <Modal
        open={fullProposalView !== null}
        onClose={() => setFullProposalView(null)}
        size="xl"
        title={
          fullProposalView
            ? `v${fullProposalView.version.number} — ${fullProposalView.version.proposal.title}`
            : 'Full Submitted Proposal'
        }
        description={
          fullProposalView
            ? `${fullProposalView.project.projectCode} · ${fullProposalView.project.teamName} · Submitted by ${fullProposalView.version.submittedByName} on ${new Date(fullProposalView.version.submittedAt).toLocaleString()}`
            : ''
        }
      >
        {fullProposalView && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral">Version v{fullProposalView.version.number}</Badge>
              {fullProposalView.version.isApproved ? (
                <Badge tone="success">Approved</Badge>
              ) : fullProposalView.version.decision ? (
                <Badge tone="neutral">{fullProposalView.version.decision}</Badge>
              ) : (
                <Badge tone="accent">Awaiting Review</Badge>
              )}
              <span className="text-[var(--text-muted)]">
                Submitted by {fullProposalView.version.submittedByName} ·{' '}
                {new Date(fullProposalView.version.submittedAt).toLocaleString()}
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
                <p className="font-semibold text-[var(--text-muted)]">Project Title</p>
                <p className="mt-1 whitespace-pre-wrap text-sm font-semibold text-[var(--text-ink)]">
                  {fullProposalView.version.proposal.title}
                </p>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
                <p className="font-semibold text-[var(--text-muted)]">Project Domain</p>
                <p className="mt-1 whitespace-pre-wrap text-[var(--text-ink)]">
                  {fullProposalView.version.proposal.domain}
                </p>
              </div>
            </div>

            {(
              [
                ['Technology Stack', fullProposalView.version.proposal.technology],
                ['Abstract', fullProposalView.version.proposal.abstract],
                ['Problem Statement', fullProposalView.version.proposal.problem],
                ['Proposed Solution & Objectives', fullProposalView.version.proposal.solution],
                ['Project Scope & Expected Outcomes', fullProposalView.version.proposal.scope],
                ...(fullProposalView.version.proposal.objectives
                  ? [['Objectives (Historical)', fullProposalView.version.proposal.objectives] as const]
                  : []),
                ...(fullProposalView.version.proposal.outcomes
                  ? [['Expected Outcomes (Historical)', fullProposalView.version.proposal.outcomes] as const]
                  : []),
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="rounded-lg bg-[var(--bg-canvas)] p-3">
                <p className="font-semibold text-[var(--text-muted)]">{label}</p>
                <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[var(--text-ink)]">{value || '—'}</p>
              </div>
            ))}

            <div className="rounded-lg border border-[var(--border-warm)] p-3">
              <p className="font-semibold text-[var(--text-muted)]">
                Supporting Documents ({fullProposalView.version.attachments.length})
              </p>
              {fullProposalView.version.attachments.length === 0 ? (
                <p className="mt-1 text-[var(--text-muted)]">No supporting documents attached to this version.</p>
              ) : (
                <div className="mt-2 space-y-2">
                  {fullProposalView.version.attachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--bg-canvas)] px-3 py-2"
                    >
                      <span className="font-medium text-[var(--text-ink)]">{att.filename}</span>
                      <div className="flex items-center gap-2">
                        <a
                          href={att.downloadUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center gap-1 rounded border border-[var(--border-warm)] bg-[var(--bg-surface)] px-2.5 py-1 font-semibold text-[var(--text-ink)] hover:border-[var(--accent-primary)]"
                        >
                          <Eye size={12} aria-hidden />
                          Preview
                        </a>
                        <a
                          href={att.downloadUrl}
                          download={att.filename}
                          className="inline-flex items-center gap-1 rounded border border-[var(--border-warm)] bg-[var(--bg-surface)] px-2.5 py-1 font-semibold text-[var(--accent-primary)] hover:border-[var(--accent-primary)]"
                        >
                          <Download size={12} aria-hidden />
                          Download
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {fullProposalView.project.state === 'awaiting_review' && fullProposalView.version.isPending && (
              <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--border-warm)] pt-3">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    const target = fullProposalView.project;
                    setFullProposalView(null);
                    openReviewModal(target, 'rejected', 'proposal');
                  }}
                >
                  <XCircle size={14} aria-hidden />
                  Reject
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    const target = fullProposalView.project;
                    setFullProposalView(null);
                    openReviewModal(target, 'corrections', 'proposal');
                  }}
                >
                  <MessageSquareWarning size={14} aria-hidden />
                  Request Corrections
                </Button>
                <Button
                  size="sm"
                  disabled={busy || !(fullProposalView.project.readiness?.isReady ?? true)}
                  onClick={() => {
                    const target = fullProposalView.project;
                    setFullProposalView(null);
                    openReviewModal(target, 'approved', 'proposal');
                  }}
                >
                  <CheckCircle2 size={14} aria-hidden />
                  Approve Proposal
                </Button>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
