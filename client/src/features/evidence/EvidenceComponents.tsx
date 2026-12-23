import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Paperclip,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  EVIDENCE_CATEGORIES,
  type EvidenceCategory,
  type EvidenceItem,
  type EvidenceKind,
  type EvidenceListResponse,
  type OfficialTask,
  type Role,
} from '../../../../packages/contracts';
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
  Textarea,
} from '../../components/ui';
import { api, messageFor } from '../../services/api';

const EV_TONE: Record<string, 'neutral' | 'accent' | 'success' | 'danger'> = {
  draft: 'neutral',
  submitted: 'accent',
  corrections: 'danger',
  verified: 'success',
  rejected: 'danger',
};

const EV_LABEL: Record<string, string> = {
  draft: 'Draft',
  submitted: 'Pending Review',
  corrections: 'Corrections Required',
  verified: 'Verified',
  rejected: 'Rejected',
};

function formatDateTime(iso?: string | null) {
  if (!iso) return '';
  return new Date(iso).toLocaleString();
}

export function EvidenceLibraryView({
  projectId,
  role,
  scope,
  tasks,
  members,
  onSelectTask,
}: {
  projectId: string;
  role: Role;
  scope: 'personal' | 'team' | 'queue';
  tasks: OfficialTask[];
  members: Array<{ id: string; name: string }>;
  onSelectTask?: (taskId: string) => void;
}) {
  const [data, setData] = useState<EvidenceListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [taskId, setTaskId] = useState('');
  const [contributorId, setContributorId] = useState('');
  const [category, setCategory] = useState('');
  const [kind, setKind] = useState('');
  const [state, setState] = useState('');
  const [eligibility, setEligibility] = useState('');
  const [page, setPage] = useState(1);

  const [activeEvidence, setActiveEvidence] = useState<EvidenceItem | null>(null);
  const [createTaskId, setCreateTaskId] = useState<string | null>(null);

  const load = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      const params = new URLSearchParams({
        projectId,
        scope,
        search,
        taskId,
        contributorId,
        category,
        kind,
        state,
        eligibility,
        page: String(page),
      });
      api
        .evidenceList(params, signal)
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
    [projectId, scope, search, taskId, contributorId, category, kind, state, eligibility, page],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  const activeTasks = tasks.filter((t) => t.state !== 'cancelled');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="min-w-[180px] flex-1">
            <SearchField
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search evidence title or task..."
              aria-label="Search evidence"
            />
          </div>
          <Select
            aria-label="Filter by task"
            value={taskId}
            onChange={(e) => {
              setTaskId(e.target.value);
              setPage(1);
            }}
            className="w-40"
          >
            <option value="">All tasks</option>
            {tasks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.body.title}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by category"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setPage(1);
            }}
            className="w-40"
          >
            <option value="">All categories</option>
            {EVIDENCE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by type"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setPage(1);
            }}
            className="w-36"
          >
            <option value="">All types</option>
            <option value="individual">Individual</option>
            <option value="collaborative">Collaborative</option>
          </Select>
          {scope !== 'queue' && (
            <Select
              aria-label="Filter by status"
              value={state}
              onChange={(e) => {
                setState(e.target.value);
                setPage(1);
              }}
              className="w-40"
            >
              <option value="">All statuses</option>
              {role === 'student' && <option value="draft">Draft</option>}
              <option value="submitted">Pending Review</option>
              <option value="corrections">Corrections Required</option>
              <option value="verified">Verified</option>
              <option value="rejected">Rejected</option>
            </Select>
          )}
          <Select
            aria-label="Filter by contributor"
            value={contributorId}
            onChange={(e) => {
              setContributorId(e.target.value);
              setPage(1);
            }}
            className="w-40"
          >
            <option value="">All contributors</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by eligibility"
            value={eligibility}
            onChange={(e) => {
              setEligibility(e.target.value);
              setPage(1);
            }}
            className="w-40"
          >
            <option value="">All eligibility</option>
            <option value="eligible">Currently Eligible</option>
            <option value="reverification">Needs Reverification</option>
          </Select>
        </div>

        {role === 'student' && activeTasks.length > 0 && (
          <Button size="sm" className="whitespace-nowrap shrink-0" onClick={() => setCreateTaskId(activeTasks[0].id)}>
            <Plus className="h-4 w-4 shrink-0" /> Add Evidence
          </Button>
        )}
      </div>

      {error ? (
        <ErrorState message={error} onRetry={() => load()} />
      ) : loading && !data ? (
        <LoadingState label="Loading evidence..." />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          title={
            scope === 'queue'
              ? 'No evidence awaiting review'
              : scope === 'personal'
                ? 'No personal evidence yet'
                : 'No team deliverables yet'
          }
          description={
            role === 'student'
              ? 'Upload supporting files or HTTPS links while working on any assigned official task.'
              : 'Submitted evidence from assigned team tasks appears here.'
          }
        />
      ) : (
        <div className="space-y-3">
          {data.items.map((ev) => {
            const latestVer = ev.versions[0];
            const fileCount = ev.state === 'draft' ? ev.draftFiles.length : (latestVer?.files.length ?? 0);
            return (
              <Card key={ev.id} className="flex flex-wrap items-start justify-between gap-4 p-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={EV_TONE[ev.state]}>{EV_LABEL[ev.state] ?? ev.state}</Badge>
                    <Badge tone="neutral">{ev.category}</Badge>
                    <Badge tone="neutral">{ev.kind === 'collaborative' ? 'Collaborative' : 'Individual'}</Badge>
                    {ev.currentlyEligible && (
                      <Badge tone="success">
                        <CheckCircle2 className="mr-1 inline h-3 w-3" /> Eligible
                      </Badge>
                    )}
                    {ev.requiresReverification && <Badge tone="danger">Needs Reverification</Badge>}
                  </div>
                  <h3 className="font-semibold text-[var(--ink)]">{ev.title || 'Untitled Evidence Draft'}</h3>
                  <div className="text-xs text-[var(--muted)]">
                    Task:{' '}
                    {onSelectTask ? (
                      <button type="button" className="underline hover:text-[var(--ink)]" onClick={() => onSelectTask(ev.taskId)}>
                        {ev.taskTitle}
                      </button>
                    ) : (
                      ev.taskTitle
                    )}{' '}
                    · Contributors: {ev.contributors.map((c) => c.name).join(', ')} · {fileCount} file(s), {ev.links.length} link(s)
                  </div>
                  {ev.latestReason && (
                    <div className="text-xs text-[var(--danger)]">Feedback: {ev.latestReason}</div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setActiveEvidence(ev)}>
                    {role === 'mentor' && ev.state === 'submitted' ? 'Review Evidence' : 'Inspect'}
                  </Button>
                </div>
              </Card>
            );
          })}

          {data.total > data.pageSize && (
            <div className="flex items-center justify-between text-xs text-[var(--muted)]">
              <span>
                Page {data.page} · {data.total} total item(s)
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <Button size="sm" variant="secondary" disabled={!data.hasNext} onClick={() => setPage((p) => p + 1)}>
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <EvidenceEditorModal
        open={Boolean(createTaskId)}
        onClose={() => setCreateTaskId(null)}
        role={role}
        tasks={activeTasks}
        initialTaskId={createTaskId ?? activeTasks[0]?.id ?? ''}
        members={members}
        onSaved={() => {
          setCreateTaskId(null);
          load();
        }}
      />

      <EvidenceEditorModal
        open={Boolean(activeEvidence)}
        onClose={() => setActiveEvidence(null)}
        role={role}
        tasks={tasks}
        initialTaskId={activeEvidence?.taskId ?? activeTasks[0]?.id ?? ''}
        existingEvidence={activeEvidence}
        members={members}
        onSaved={() => {
          setActiveEvidence(null);
          load();
        }}
      />
    </div>
  );
}

export function TaskEvidenceSection({
  task,
  role,
  members,
  onChanged,
}: {
  task: OfficialTask;
  role: Role;
  members: Array<{ id: string; name: string }>;
  onChanged?: () => void;
}) {
  const [items, setItems] = useState<EvidenceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [selected, setSelected] = useState<EvidenceItem | null>(null);

  const load = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      api
        .evidenceList(new URLSearchParams({ taskId: task.id, scope: 'team' }), signal)
        .then((res) => {
          if (!signal?.aborted) setItems(res.items);
        })
        .catch((err) => {
          if (!signal?.aborted) setError(messageFor(err));
        })
        .finally(() => {
          if (!signal?.aborted) setLoading(false);
        });
    },
    [task.id],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  if (loading) return <LoadingState label="Loading task evidence..." />;
  if (error) return <ErrorState message={error} onRetry={() => load()} />;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs text-[var(--muted)]">
          Upload supporting files or HTTPS links during task execution.
        </span>
        {role === 'student' && task.state !== 'cancelled' && (
          <Button size="sm" className="whitespace-nowrap shrink-0" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4 shrink-0" /> Add Evidence
          </Button>
        )}
      </div>

      {items.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">No evidence uploaded for this task yet.</p>
      ) : (
        <div className="space-y-2">
          {items.map((ev) => (
            <div
              key={ev.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] p-3 text-sm"
            >
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={EV_TONE[ev.state]}>{EV_LABEL[ev.state]}</Badge>
                  <Badge tone="neutral">{ev.category}</Badge>
                  {ev.currentlyEligible && <Badge tone="success">Eligible</Badge>}
                  {ev.requiresReverification && <Badge tone="danger">Needs Reverification</Badge>}
                </div>
                <div className="mt-1 font-semibold text-[var(--ink)]">{ev.title || 'Untitled Draft'}</div>
                <div className="text-xs text-[var(--muted)]">
                  {ev.contributors.map((c) => c.name).join(', ')} · v{ev.lastVersion}.0
                </div>
              </div>
              <Button size="sm" variant="secondary" onClick={() => setSelected(ev)}>
                {role === 'mentor' && ev.state === 'submitted' ? 'Review' : 'Open'}
              </Button>
            </div>
          ))}
        </div>
      )}

      <EvidenceEditorModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        role={role}
        tasks={[task]}
        initialTaskId={task.id}
        members={members}
        onSaved={() => {
          setCreateOpen(false);
          load();
          onChanged?.();
        }}
      />

      <EvidenceEditorModal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        role={role}
        tasks={[task]}
        initialTaskId={task.id}
        existingEvidence={selected}
        members={members}
        onSaved={() => {
          setSelected(null);
          load();
          onChanged?.();
        }}
      />
    </div>
  );
}

export function EvidenceEditorModal({
  open,
  onClose,
  role,
  tasks,
  initialTaskId,
  existingEvidence = null,
  members,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  role: Role;
  tasks: OfficialTask[];
  initialTaskId: string;
  existingEvidence?: EvidenceItem | null;
  members: Array<{ id: string; name: string }>;
  onSaved: () => void;
}) {
  const [item, setItem] = useState<EvidenceItem | null>(existingEvidence);
  const [taskId, setTaskId] = useState(existingEvidence?.taskId ?? initialTaskId);
  const [title, setTitle] = useState(existingEvidence?.title ?? '');
  const [description, setDescription] = useState(existingEvidence?.description ?? '');
  const [category, setCategory] = useState<EvidenceCategory>(existingEvidence?.category ?? 'Source Code');
  const [kind, setKind] = useState<EvidenceKind>(existingEvidence?.kind ?? 'individual');
  const [contributors, setContributors] = useState<string[]>(
    existingEvidence?.contributors.map((c) => c.id) ?? [],
  );
  const [linksText, setLinksText] = useState((existingEvidence?.links ?? []).join('\n'));
  const [reviewReason, setReviewReason] = useState('');
  const [reviewFeedback, setReviewFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [previewUrl, setPreviewUrl] = useState<{ url: string; name: string; type: string } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setItem(existingEvidence);
    setTaskId(existingEvidence?.taskId ?? initialTaskId);
    setTitle(existingEvidence?.title ?? '');
    setDescription(existingEvidence?.description ?? '');
    setCategory(existingEvidence?.category ?? 'Source Code');
    setKind(existingEvidence?.kind ?? 'individual');
    setContributors(existingEvidence?.contributors.map((c) => c.id) ?? []);
    setLinksText((existingEvidence?.links ?? []).join('\n'));
    setReviewReason('');
    setReviewFeedback('');
    setError('');
    setFieldErrors({});
    setPreviewUrl(null);
  }, [open, existingEvidence, initialTaskId]);

  const isStudent = role === 'student';
  const isMentor = role === 'mentor';
  const isEditable = isStudent && (!item || ['draft', 'corrections', 'rejected'].includes(item.state));

  const currentTask = tasks.find((t) => t.id === taskId);
  const assignedOwnerIds = new Set((currentTask?.taskOwners ?? []).map((o) => o.id));
  const eligibleMembers = members.filter((m) => assignedOwnerIds.has(m.id));

  const refreshDetail = async (id: string) => {
    const fresh = await api.evidenceDetail(id);
    setItem(fresh);
    setTitle(fresh.title);
    setDescription(fresh.description);
    setCategory(fresh.category);
    setKind(fresh.kind);
    setContributors(fresh.contributors.map((c) => c.id));
    setLinksText(fresh.links.join('\n'));
  };

  const parsedLinks = () =>
    linksText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

  const ensureCreated = async (): Promise<{ id: string; revision: number }> => {
    if (item) return { id: item.id, revision: item.revision };
    const created = await api.evidenceCreate(taskId, {
      title,
      description,
      category,
      kind,
      contributors,
      links: parsedLinks(),
    });
    await refreshDetail(created.id);
    return created;
  };

  const validateEvidence = (requireTitleAndDesc: boolean) => {
    const errs: Record<string, string> = {};
    if (requireTitleAndDesc && title.trim().length < 3) {
      errs.title = 'Evidence title must be at least 3 characters.';
    }
    if (requireTitleAndDesc && description.trim().length < 3) {
      errs.description = 'Description must be at least 3 characters.';
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSaveDraft = async () => {
    if (!validateEvidence(false)) return;
    setBusy(true);
    setError('');
    try {
      if (!item) {
        await api.evidenceCreate(taskId, {
          title,
          description,
          category,
          kind,
          contributors,
          links: parsedLinks(),
        });
      } else {
        await api.evidenceSaveDraft(item.id, {
          revision: item.revision,
          title,
          description,
          category,
          kind,
          contributors,
          links: parsedLinks(),
        });
      }
      onSaved();
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const target = await ensureCreated();
      await api.evidenceUploadFile(target.id, target.revision, file);
      await refreshDetail(target.id);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveFile = async (fileId: string) => {
    if (!item) return;
    setBusy(true);
    setError('');
    try {
      await api.evidenceDeleteDraftFile(item.id, fileId, item.revision);
      await refreshDetail(item.id);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async () => {
    if (!validateEvidence(true)) return;
    setBusy(true);
    setError('');
    try {
      const target = await ensureCreated();
      await api.evidenceSubmit(target.id, {
        revision: target.revision,
        body: {
          title,
          description,
          category,
          kind,
          contributors,
          links: parsedLinks(),
        },
      });
      onSaved();
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReview = async (decision: 'verified' | 'corrections' | 'rejected') => {
    if (!item || !item.versions[0]) return;
    if (decision !== 'verified' && reviewReason.trim().length < 3) {
      setFieldErrors({ reviewReason: 'Decision reason (at least 3 characters) is required for corrections or rejection.' });
      return;
    }
    setFieldErrors({});
    setBusy(true);
    setError('');
    try {
      await api.evidenceReview(item.id, {
        revision: item.revision,
        versionId: item.versions[0].id,
        decision,
        reason: reviewReason,
        feedback: reviewFeedback,
      });
      onSaved();
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      size="lg"
      title={item ? item.title || 'Evidence Draft' : 'Add Evidence'}
      description={
        item
          ? `${EV_LABEL[item.state]} · ${item.category} · Task: ${item.taskTitle}`
          : 'Upload supporting files or HTTPS links for an assigned official task.'
      }
    >
      <div className="space-y-4">
        {error && <Notice tone="error">{error}</Notice>}

        {item?.requiresReverification && (
          <Notice tone="info">
            Task certification changed or was reopened. Submit an updated version for mentor reverification.
          </Notice>
        )}

        <fieldset disabled={busy || !isEditable} className="space-y-3">
          {!item && tasks.length > 1 && (
            <Field label="Official Task">
              <Select value={taskId} onChange={(e) => setTaskId(e.target.value)}>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.body.title}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Evidence Category">
              <Select value={category} onChange={(e) => setCategory(e.target.value as EvidenceCategory)}>
                {EVIDENCE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Contribution Type">
              <Select value={kind} onChange={(e) => setKind(e.target.value as EvidenceKind)}>
                <option value="individual">Individual Evidence</option>
                <option value="collaborative">Collaborative Evidence</option>
              </Select>
            </Field>
          </div>

          <Field label="Evidence Title" required error={fieldErrors.title}>
            <Input
              value={title}
              invalid={Boolean(fieldErrors.title)}
              onChange={(e) => {
                setTitle(e.target.value);
                if (fieldErrors.title && e.target.value.trim().length >= 3) {
                  setFieldErrors((prev) => ({ ...prev, title: '' }));
                }
              }}
              placeholder="e.g., Auth Middleware & Tests"
            />
          </Field>

          <Field label="Description of Work Performed" required error={fieldErrors.description}>
            <Textarea
              rows={3}
              value={description}
              invalid={Boolean(fieldErrors.description)}
              onChange={(e) => {
                setDescription(e.target.value);
                if (fieldErrors.description && e.target.value.trim().length >= 3) {
                  setFieldErrors((prev) => ({ ...prev, description: '' }));
                }
              }}
              placeholder="Summarize what this deliverable proves..."
            />
          </Field>

          {kind === 'collaborative' && eligibleMembers.length > 0 && (
            <div className="space-y-1.5 rounded-xl border border-[var(--border)] p-3">
              <span className="text-xs font-semibold text-[var(--ink)]">
                Assigned Task Contributors
              </span>
              <div className="flex flex-wrap gap-3">
                {eligibleMembers.map((m) => (
                  <label key={m.id} className="inline-flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={contributors.includes(m.id)}
                      onChange={(e) =>
                        setContributors((prev) =>
                          e.target.checked ? [...prev, m.id] : prev.filter((id) => id !== m.id),
                        )
                      }
                    />
                    <span>{m.name}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <Field label="External Supporting Links (HTTPS, one per line)">
            <Textarea
              rows={2}
              value={linksText}
              onChange={(e) => setLinksText(e.target.value)}
              placeholder="https://github.com/org/repo/pull/12"
            />
          </Field>
        </fieldset>

        {/* Draft Attachments */}
        {isEditable && (
          <div className="space-y-2 rounded-xl border border-[var(--border)] p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--ink)]">
                <Paperclip className="mr-1 inline h-3.5 w-3.5" /> Supporting Files (PDF, DOCX/XLSX/PPTX, PNG/JPEG, TXT/Code, max 5 MB)
              </span>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-semibold hover:bg-[var(--surface-muted)]">
                <Upload className="h-3.5 w-3.5" /> Attach File
                <input type="file" className="hidden" disabled={busy} onChange={handleFileUpload} />
              </label>
            </div>
            {(item?.draftFiles ?? []).length === 0 ? (
              <p className="text-xs text-[var(--muted)]">No files attached to this draft yet.</p>
            ) : (
              <div className="space-y-1.5">
                {item!.draftFiles.map((f) => (
                  <div key={f.id} className="flex items-center justify-between text-xs">
                    <span className="truncate">
                      <FileText className="mr-1 inline h-3.5 w-3.5" /> {f.filename} ({Math.ceil(f.bytes / 1024)} KB)
                    </span>
                    <div className="flex items-center gap-2">
                      <a
                        href={api.evidenceFileUrl(item!.id, f.id)}
                        className="text-[var(--accent)] underline"
                      >
                        Download
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleRemoveFile(f.id)}
                        className="text-[var(--danger)] hover:underline"
                        aria-label={`Remove ${f.filename}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Student Save / Submit */}
        {isEditable && (
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" loading={busy} onClick={() => void handleSaveDraft()}>
              Save Draft
            </Button>
            <Button loading={busy} onClick={() => void handleSubmit()}>
              Submit for Verification
            </Button>
          </div>
        )}

        {/* Mentor Verification Controls */}
        {isMentor && item && item.state === 'submitted' && item.versions[0] && (
          <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-3">
            <Field label="Decision Reason (required for Corrections or Rejection)" error={fieldErrors.reviewReason}>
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
            <Field label="Verification Notes / Feedback (optional)">
              <Textarea rows={2} value={reviewFeedback} onChange={(e) => setReviewFeedback(e.target.value)} />
            </Field>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="danger" disabled={busy} onClick={() => void handleReview('rejected')}>
                Reject Evidence
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => void handleReview('corrections')}>
                Request Corrections
              </Button>
              <Button loading={busy} onClick={() => void handleReview('verified')}>
                Verify Evidence
              </Button>
            </div>
          </div>
        )}

        {/* Preview Pane */}
        {previewUrl && (
          <div className="space-y-2 rounded-xl border border-[var(--border)] p-3">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>Preview: {previewUrl.name}</span>
              <Button size="sm" variant="ghost" onClick={() => setPreviewUrl(null)}>
                Close Preview
              </Button>
            </div>
            {previewUrl.type.startsWith('image/') ? (
              <img src={previewUrl.url} alt={previewUrl.name} className="max-h-72 rounded-lg object-contain" />
            ) : (
              <iframe src={previewUrl.url} title={previewUrl.name} className="h-72 w-full rounded-lg border" />
            )}
          </div>
        )}

        {/* Immutable Version History */}
        {item && item.versions.length > 0 && (
          <div className="space-y-2 border-t border-[var(--border)] pt-3">
            <h4 className="text-xs font-semibold text-[var(--muted)]">Submitted Evidence Versions</h4>
            {item.versions.map((v) => (
              <div key={v.id} className="rounded-xl border border-[var(--border)] p-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                  <span>
                    v{v.number}.0 · Submitted by {v.submittedByName} · {formatDateTime(v.submittedAt)}
                  </span>
                  <div className="flex gap-1">
                    <Badge tone={v.decision === 'verified' ? 'success' : v.decision ? 'danger' : 'accent'}>
                      {v.decision ?? 'Pending Review'}
                    </Badge>
                    {v.requiresReverification && <Badge tone="danger">Reverification Needed</Badge>}
                  </div>
                </div>
                {v.reason && <div className="text-[var(--muted)]">Decision Reason: {v.reason}</div>}
                {v.body.links.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {v.body.links.map((lnk) => (
                      <a
                        key={lnk}
                        href={lnk}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--accent)] underline"
                      >
                        <ExternalLink className="h-3 w-3" /> {lnk}
                      </a>
                    ))}
                  </div>
                )}
                {v.files.length > 0 && (
                  <div className="space-y-1">
                    {v.files.map((f) => {
                      const canPreview = ['image/png', 'image/jpeg', 'application/pdf', 'text/plain'].includes(f.contentType);
                      return (
                        <div key={f.id} className="flex items-center justify-between">
                          <span>
                            {f.filename} ({Math.ceil(f.bytes / 1024)} KB)
                          </span>
                          <div className="flex items-center gap-2">
                            {canPreview && (
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 text-[var(--accent)] underline"
                                onClick={() =>
                                  setPreviewUrl({
                                    url: api.evidenceFileUrl(item.id, f.id, true),
                                    name: f.filename,
                                    type: f.contentType,
                                  })
                                }
                              >
                                <Eye className="h-3 w-3" /> Preview
                              </button>
                            )}
                            <a
                              href={api.evidenceFileUrl(item.id, f.id)}
                              className="inline-flex items-center gap-1 text-[var(--accent)] underline"
                            >
                              <Download className="h-3 w-3" /> Download
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
