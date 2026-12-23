import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Archive, CalendarDays, CheckCircle2, Eye, Plus, Settings, ShieldAlert } from 'lucide-react';
import type {
  AcademicClassificationsResponse,
  AdminAcademicSessionItem,
  EligibilityPreviewResponse,
  SessionClosurePreviewResponse,
} from '../../../packages/contracts';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  LoadingState,
  Modal,
  Notice,
  SearchField,
  Select,
  TabButton,
} from '../components/ui';
import { api, messageFor } from '../services/api';

type SessionTab = 'sessions' | 'classifications';

export function AdminSessionsPage() {
  const [tab, setTab] = useState<SessionTab>('sessions');
  const [sessions, setSessions] = useState<AdminAcademicSessionItem[]>([]);
  const [cls, setCls] = useState<AcademicClassificationsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [busy, setBusy] = useState(false);

  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState('');

  // Session Create / Edit Modal
  const [sessionModal, setSessionModal] = useState<null | { mode: 'create' } | { mode: 'edit'; session: AdminAcademicSessionItem }>(null);
  const [sCode, setSCode] = useState('');
  const [sLabel, setSLabel] = useState('');
  const [sYear, setSYear] = useState('2026-27');
  const [sStarts, setSStarts] = useState('2026-07-01');
  const [sEnds, setSEnds] = useState('2026-12-31');
  const [sDepts, setSDepts] = useState<string[]>([]);
  const [sBatches, setSBatches] = useState<string[]>([]);
  const [sSems, setSSems] = useState<string[]>([]);
  const [sModalError, setSModalError] = useState('');
  const [sFieldErrors, setSFieldErrors] = useState<Record<string, string>>({});

  // Eligibility Preview Modal
  const [eligPreview, setEligPreview] = useState<{ session: AdminAcademicSessionItem; data: EligibilityPreviewResponse } | null>(null);

  // Closure Preview / Archive Modal
  const [closureModal, setClosureModal] = useState<SessionClosurePreviewResponse | null>(null);
  const [archiveReason, setArchiveReason] = useState('');
  const [archiveError, setArchiveError] = useState('');
  const [archiveFieldError, setArchiveFieldError] = useState('');

  // Classification Create Modal
  const [clsModal, setClsModal] = useState<'department' | 'batch' | 'semester' | null>(null);
  const [cCode, setCCode] = useState('');
  const [cLabel, setCLabel] = useState('');
  const [cError, setCError] = useState('');

  const load = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (stateFilter) params.set('state', stateFilter);

      Promise.all([api.adminSessionsList(params, signal), api.getClassifications(signal)])
        .then(([sList, cData]) => {
          if (signal?.aborted) return;
          setSessions(sList);
          setCls(cData);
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
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  const openCreateSession = () => {
    setSCode('');
    setSLabel('');
    setSYear('2026-27');
    setSStarts('2026-07-01');
    setSEnds('2026-12-31');
    setSDepts(cls?.departments.filter((d) => d.isActive).slice(0, 1).map((d) => d.name) ?? ['Computer Science']);
    setSBatches(cls?.batches.filter((b) => b.isActive).slice(0, 1).map((b) => b.code) ?? ['2026-A']);
    setSSems(cls?.semesters.filter((s) => s.isActive).slice(0, 1).map((s) => s.label) ?? ['7']);
    setSModalError('');
    setSFieldErrors({});
    setSessionModal({ mode: 'create' });
  };

  const openEditSession = (s: AdminAcademicSessionItem) => {
    setSCode(s.code);
    setSLabel(s.label);
    setSYear(s.academicYear);
    setSStarts(s.startsOn);
    setSEnds(s.endsOn);
    setSDepts(s.eligibleDepartments);
    setSBatches(s.eligibleBatches);
    setSSems(s.eligibleSemesters);
    setSModalError('');
    setSFieldErrors({});
    setSessionModal({ mode: 'edit', session: s });
  };

  const handleSaveSession = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (sessionModal?.mode === 'create' && sCode.trim().length < 2) errs.code = 'Enter a session code (min 2 chars).';
    if (sLabel.trim().length < 2) errs.label = 'Enter a session name (min 2 chars).';
    if (sDepts.length === 0) errs.depts = 'Select at least one eligible department.';
    if (sBatches.length === 0) errs.batches = 'Select at least one eligible batch.';
    if (sSems.length === 0) errs.sems = 'Select at least one eligible semester.';
    if (Object.keys(errs).length > 0) {
      setSFieldErrors(errs);
      return;
    }
    setSFieldErrors({});
    setSModalError('');
    setBusy(true);
    try {
      if (sessionModal?.mode === 'create') {
        await api.adminCreateSession({
          code: sCode.trim(),
          label: sLabel.trim(),
          academicYear: sYear.trim(),
          startsOn: sStarts,
          endsOn: sEnds,
          eligibleDepartments: sDepts,
          eligibleBatches: sBatches,
          eligibleSemesters: sSems,
        });
        setFlash('Draft academic session created.');
      } else if (sessionModal?.mode === 'edit') {
        await api.adminUpdateSession(sessionModal.session.id, {
          label: sLabel.trim(),
          academicYear: sYear.trim(),
          startsOn: sStarts,
          endsOn: sEnds,
          eligibleDepartments: sDepts,
          eligibleBatches: sBatches,
          eligibleSemesters: sSems,
        });
        setFlash('Academic session updated.');
      }
      setSessionModal(null);
      load();
    } catch (err) {
      setSModalError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const handleActivate = async (s: AdminAcademicSessionItem) => {
    setBusy(true);
    setError('');
    setFlash('');
    try {
      await api.adminActivateSession(s.id);
      setFlash(`Session "${s.label}" activated.`);
      load();
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const openEligPreview = async (s: AdminAcademicSessionItem) => {
    setBusy(true);
    setError('');
    try {
      const data = await api.adminEligibilityPreview(s.id, {});
      setEligPreview({ session: s, data });
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const openClosureModal = async (s: AdminAcademicSessionItem) => {
    setBusy(true);
    setError('');
    setArchiveReason('');
    setArchiveError('');
    setArchiveFieldError('');
    try {
      const preview = await api.adminClosurePreview(s.id);
      setClosureModal(preview);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveSession = async (e: FormEvent) => {
    e.preventDefault();
    if (!closureModal) return;
    if (archiveReason.trim().length < 3) {
      setArchiveFieldError('Archival reason must be at least 3 characters.');
      return;
    }
    setArchiveFieldError('');
    setArchiveError('');
    setBusy(true);
    try {
      await api.adminArchiveSession(closureModal.session.id, archiveReason.trim());
      setFlash(`Session "${closureModal.session.label}" archived. Academic records are now read-only.`);
      setClosureModal(null);
      load();
    } catch (err) {
      setArchiveError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateClassification = async (e: FormEvent) => {
    e.preventDefault();
    if (!clsModal) return;
    setCError('');
    setBusy(true);
    try {
      if (clsModal === 'department') {
        await api.adminCreateDepartment({ code: cCode.trim() || undefined, name: cLabel.trim() });
        setFlash('Department added.');
      } else if (clsModal === 'batch') {
        await api.adminCreateBatch({ code: cCode.trim(), label: cLabel.trim() || cCode.trim() });
        setFlash('Academic batch added.');
      } else {
        await api.adminCreateSemester({ code: cCode.trim() || undefined, label: cLabel.trim() });
        setFlash('Semester added.');
      }
      setClsModal(null);
      setCCode('');
      setCLabel('');
      load();
    } catch (err) {
      setCError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleClassificationActive = async (
    kind: 'department' | 'batch' | 'semester',
    id: string,
    isActive: boolean,
  ) => {
    setBusy(true);
    setError('');
    setFlash('');
    try {
      if (kind === 'department') await api.adminUpdateDepartment(id, { isActive });
      else if (kind === 'batch') await api.adminUpdateBatch(id, { isActive });
      else await api.adminUpdateSemester(id, { isActive });
      setFlash('Classification status updated.');
      load();
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  if (loading && sessions.length === 0) return <LoadingState label="Loading academic sessions..." />;

  const toggleItem = (list: string[], setList: (v: string[]) => void, val: string) => {
    setList(list.includes(val) ? list.filter((x) => x !== val) : [...list, val]);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--text-ink)]">
            Academic Sessions &amp; Institutional Configuration
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Manage multiple active sessions, eligible departments/batches/semesters, and archival.
          </p>
        </div>
        {tab === 'sessions' && (
          <Button onClick={openCreateSession}>
            <Plus size={16} aria-hidden />
            New Academic Session
          </Button>
        )}
      </div>

      {flash && <Notice tone="success">{flash}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      <div role="tablist" aria-label="Session and configuration sections" className="flex flex-wrap gap-2 border-b border-[var(--border-warm)] pb-3">
        <TabButton active={tab === 'sessions'} onClick={() => setTab('sessions')}>
          <CalendarDays size={14} aria-hidden />
          Academic Sessions ({sessions.length})
        </TabButton>
        <TabButton active={tab === 'classifications'} onClick={() => setTab('classifications')}>
          <Settings size={14} aria-hidden />
          Departments, Batches &amp; Semesters
        </TabButton>
      </div>

      {tab === 'sessions' ? (
        <div className="space-y-4">
          <Card className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <SearchField
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by session code, name, or academic year..."
                aria-label="Search academic sessions"
              />
            </div>
            <Select aria-label="Filter sessions by status" value={stateFilter} onChange={(e) => setStateFilter(e.target.value)}>
              <option value="">All Statuses</option>
              <option value="active">Active</option>
              <option value="draft">Draft</option>
              <option value="closed">Archived</option>
            </Select>
          </Card>

          {sessions.length === 0 ? (
            <EmptyState title="No academic sessions found" description="Create a new academic session or clear your search filters." />
          ) : (
            <div className="space-y-4">
              {sessions.map((s) => (
                <Card key={s.id} className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-warm)] pb-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-bold text-[var(--text-ink)]">{s.label}</h2>
                        <Badge tone="neutral">{s.code}</Badge>
                        <Badge tone={s.state === 'active' ? 'success' : s.state === 'closed' ? 'neutral' : 'accent'}>
                          {s.statusLabel}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-[var(--text-muted)]">
                        Year: {s.academicYear} · {s.startsOn} to {s.endsOn}
                      </p>
                      <p className="mt-1 text-xs text-[var(--text-ink)]">
                        <strong>Departments:</strong> {s.eligibleDepartments.join(', ')} ·{' '}
                        <strong>Batches:</strong> {s.eligibleBatches.join(', ')} ·{' '}
                        <strong>Semesters:</strong> {s.eligibleSemesters.join(', ')}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" size="sm" disabled={busy} onClick={() => void openEligPreview(s)}>
                        <Eye size={14} aria-hidden />
                        Eligibility Preview
                      </Button>
                      {s.state !== 'closed' && (
                        <Button variant="secondary" size="sm" disabled={busy} onClick={() => openEditSession(s)}>
                          Edit
                        </Button>
                      )}
                      {s.state === 'draft' && (
                        <Button size="sm" disabled={busy} onClick={() => void handleActivate(s)}>
                          <CheckCircle2 size={14} aria-hidden />
                          Activate
                        </Button>
                      )}
                      {s.state === 'active' && (
                        <Button variant="secondary" size="sm" disabled={busy} onClick={() => void openClosureModal(s)}>
                          <Archive size={14} aria-hidden />
                          Closure &amp; Archive
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="grid gap-3 text-xs sm:grid-cols-4 lg:grid-cols-7">
                    <div className="rounded-lg bg-[var(--bg-canvas)] p-2.5">
                      <p className="text-[var(--text-muted)]">Eligible Students</p>
                      <p className="mt-0.5 font-semibold tabular-nums">{s.eligibleStudents}</p>
                    </div>
                    <div className="rounded-lg bg-[var(--bg-canvas)] p-2.5">
                      <p className="text-[var(--text-muted)]">Assigned</p>
                      <p className="mt-0.5 font-semibold tabular-nums">{s.assignedStudents}</p>
                    </div>
                    <div className="rounded-lg bg-[var(--bg-canvas)] p-2.5">
                      <p className="text-[var(--text-muted)]">Unassigned</p>
                      <p className="mt-0.5 font-semibold tabular-nums">{s.unassignedStudents}</p>
                    </div>
                    <div className="rounded-lg bg-[var(--bg-canvas)] p-2.5">
                      <p className="text-[var(--text-muted)]">Mentors</p>
                      <p className="mt-0.5 font-semibold tabular-nums">{s.mentorCount}</p>
                    </div>
                    <div className="rounded-lg bg-[var(--bg-canvas)] p-2.5">
                      <p className="text-[var(--text-muted)]">Teams</p>
                      <p className="mt-0.5 font-semibold tabular-nums">{s.teamCount}</p>
                    </div>
                    <div className="rounded-lg bg-[var(--bg-canvas)] p-2.5">
                      <p className="text-[var(--text-muted)]">Projects</p>
                      <p className="mt-0.5 font-semibold tabular-nums">{s.projectCount}</p>
                    </div>
                    <div className="rounded-lg bg-[var(--bg-canvas)] p-2.5">
                      <p className="text-[var(--text-muted)]">Final Submissions</p>
                      <p className="mt-0.5 font-semibold tabular-nums">{s.finalSubmissionCount}</p>
                    </div>
                  </div>

                  {s.state === 'closed' && s.archiveReason && (
                    <p className="text-xs text-[var(--text-muted)]">
                      Archived {s.archivedAt ? new Date(s.archivedAt).toLocaleString() : ''} — {s.archiveReason}
                    </p>
                  )}
                </Card>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          {/* Departments */}
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-[var(--text-ink)]">Departments</h2>
              <Button size="sm" variant="secondary" onClick={() => { setCError(''); setCCode(''); setCLabel(''); setClsModal('department'); }}>
                <Plus size={14} aria-hidden /> Add
              </Button>
            </div>
            <div className="divide-y divide-[var(--border-warm)] text-xs">
              {(cls?.departments ?? []).map((d) => (
                <div key={d.id} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <p className="font-medium text-[var(--text-ink)]">{d.name}</p>
                    <p className="text-[var(--text-muted)]">{d.code}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void toggleClassificationActive('department', d.id, !d.isActive)}
                  >
                    {d.isActive ? 'Deactivate' : 'Activate'}
                  </Button>
                </div>
              ))}
            </div>
          </Card>

          {/* Batches */}
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-[var(--text-ink)]">Academic Batches</h2>
              <Button size="sm" variant="secondary" onClick={() => { setCError(''); setCCode(''); setCLabel(''); setClsModal('batch'); }}>
                <Plus size={14} aria-hidden /> Add
              </Button>
            </div>
            <div className="divide-y divide-[var(--border-warm)] text-xs">
              {(cls?.batches ?? []).map((b) => (
                <div key={b.id} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <p className="font-medium text-[var(--text-ink)]">{b.code}</p>
                    <p className="text-[var(--text-muted)]">{b.label}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void toggleClassificationActive('batch', b.id, !b.isActive)}
                  >
                    {b.isActive ? 'Deactivate' : 'Activate'}
                  </Button>
                </div>
              ))}
            </div>
          </Card>

          {/* Semesters */}
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-[var(--text-ink)]">Semesters</h2>
              <Button size="sm" variant="secondary" onClick={() => { setCError(''); setCCode(''); setCLabel(''); setClsModal('semester'); }}>
                <Plus size={14} aria-hidden /> Add
              </Button>
            </div>
            <div className="divide-y divide-[var(--border-warm)] text-xs">
              {(cls?.semesters ?? []).map((sm) => (
                <div key={sm.id} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <p className="font-medium text-[var(--text-ink)]">Semester {sm.label}</p>
                    <p className="text-[var(--text-muted)]">{sm.code}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void toggleClassificationActive('semester', sm.id, !sm.isActive)}
                  >
                    {sm.isActive ? 'Deactivate' : 'Activate'}
                  </Button>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* Session Create / Edit Modal */}
      <Modal
        open={sessionModal !== null}
        onClose={() => { if (!busy) setSessionModal(null); }}
        size="lg"
        title={sessionModal?.mode === 'create' ? 'Create Academic Session' : `Edit ${sessionModal?.session.label ?? 'Session'}`}
      >
        <form onSubmit={(e) => void handleSaveSession(e)} className="space-y-4">
          {sModalError && <Notice tone="error">{sModalError}</Notice>}
          <div className="grid gap-3 sm:grid-cols-2">
            {sessionModal?.mode === 'create' && (
              <Field label="Session Code" htmlFor="as-code" required error={sFieldErrors.code}>
                <Input id="as-code" value={sCode} invalid={Boolean(sFieldErrors.code)} onChange={(e) => setSCode(e.target.value)} placeholder="CS-2026-S2" />
              </Field>
            )}
            <Field label="Session Name" htmlFor="as-label" required error={sFieldErrors.label}>
              <Input id="as-label" value={sLabel} invalid={Boolean(sFieldErrors.label)} onChange={(e) => setSLabel(e.target.value)} placeholder="2026–27 Even Semester" />
            </Field>
            <Field label="Academic Year" htmlFor="as-year" required>
              <Input id="as-year" value={sYear} onChange={(e) => setSYear(e.target.value)} required />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Starts On" htmlFor="as-start" required>
              <Input id="as-start" type="date" value={sStarts} onChange={(e) => setSStarts(e.target.value)} required />
            </Field>
            <Field label="Ends On" htmlFor="as-end" required>
              <Input id="as-end" type="date" value={sEnds} onChange={(e) => setSEnds(e.target.value)} required />
            </Field>
          </div>

          <Field label="Eligible Departments" required error={sFieldErrors.depts}>
            <div className="flex flex-wrap gap-2">
              {(cls?.departments ?? []).filter((d) => d.isActive || sDepts.includes(d.name)).map((d) => (
                <label key={d.id} className="flex items-center gap-1.5 rounded-lg border border-[var(--border-warm)] px-2.5 py-1 text-xs">
                  <input type="checkbox" checked={sDepts.includes(d.name)} onChange={() => toggleItem(sDepts, setSDepts, d.name)} />
                  {d.name}
                </label>
              ))}
            </div>
          </Field>

          <Field label="Eligible Batches" required error={sFieldErrors.batches}>
            <div className="flex flex-wrap gap-2">
              {(cls?.batches ?? []).filter((b) => b.isActive || sBatches.includes(b.code)).map((b) => (
                <label key={b.id} className="flex items-center gap-1.5 rounded-lg border border-[var(--border-warm)] px-2.5 py-1 text-xs">
                  <input type="checkbox" checked={sBatches.includes(b.code)} onChange={() => toggleItem(sBatches, setSBatches, b.code)} />
                  {b.code}
                </label>
              ))}
            </div>
          </Field>

          <Field label="Eligible Semesters" required error={sFieldErrors.sems}>
            <div className="flex flex-wrap gap-2">
              {(cls?.semesters ?? []).filter((sm) => sm.isActive || sSems.includes(sm.label)).map((sm) => (
                <label key={sm.id} className="flex items-center gap-1.5 rounded-lg border border-[var(--border-warm)] px-2.5 py-1 text-xs">
                  <input type="checkbox" checked={sSems.includes(sm.label)} onChange={() => toggleItem(sSems, setSSems, sm.label)} />
                  Sem {sm.label}
                </label>
              ))}
            </div>
          </Field>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setSessionModal(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              {busy ? 'Saving...' : 'Save Session'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Eligibility Preview Modal */}
      <Modal
        open={eligPreview !== null}
        onClose={() => setEligPreview(null)}
        size="md"
        title={`Eligibility Preview — ${eligPreview?.session.label ?? ''}`}
      >
        {eligPreview && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
                <p className="text-xs text-[var(--text-muted)]">Total Matching</p>
                <p className="font-display text-xl font-bold tabular-nums">{eligPreview.data.totalMatching}</p>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
                <p className="text-xs text-[var(--text-muted)]">Eligible (Unassigned)</p>
                <p className="font-display text-xl font-bold tabular-nums text-[var(--color-success)]">{eligPreview.data.eligible}</p>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
                <p className="text-xs text-[var(--text-muted)]">Already Assigned</p>
                <p className="font-display text-xl font-bold tabular-nums">{eligPreview.data.alreadyAssigned}</p>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
                <p className="text-xs text-[var(--text-muted)]">Restricted / Invitations</p>
                <p className="font-display text-xl font-bold tabular-nums">{eligPreview.data.restricted}</p>
              </div>
            </div>
            {eligPreview.data.conflictingSessions.length > 0 && (
              <Notice tone="error">
                Conflicting active sessions: {eligPreview.data.conflictingSessions.map((c) => c.label).join(', ')}
              </Notice>
            )}
          </div>
        )}
      </Modal>

      {/* Closure Preview & Archive Modal */}
      <Modal
        open={closureModal !== null}
        onClose={() => { if (!busy) setClosureModal(null); }}
        size="lg"
        title={`Session Closure & Archival — ${closureModal?.session.label ?? ''}`}
      >
        {closureModal && (
          <form onSubmit={(e) => void handleArchiveSession(e)} className="space-y-4 text-sm">
            {archiveError && <Notice tone="error">{archiveError}</Notice>}

            <div className="grid gap-3 sm:grid-cols-3 text-xs">
              <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
                <p className="text-[var(--text-muted)]">Teams / Approved Projects</p>
                <p className="mt-1 font-semibold">{closureModal.teamCount} / {closureModal.approvedProjects}</p>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
                <p className="text-[var(--text-muted)]">Approved Final Submissions</p>
                <p className="mt-1 font-semibold">{closureModal.approvedFinalSubmissions}</p>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)] p-3">
                <p className="text-[var(--text-muted)]">Active Invitations</p>
                <p className="mt-1 font-semibold">{closureModal.activeInvitations}</p>
              </div>
            </div>

            {closureModal.blockers.length > 0 ? (
              <Notice tone="error">
                <div className="space-y-1 text-xs">
                  <p className="flex items-center gap-1 font-semibold">
                    <ShieldAlert size={14} aria-hidden /> Archival Blocked
                  </p>
                  {closureModal.blockers.map((b) => (
                    <p key={b}>• {b}</p>
                  ))}
                </div>
              </Notice>
            ) : (
              <Notice tone="info">
                All pending academic reviews and active invitations are resolved. Archiving preserves all records as read-only.
              </Notice>
            )}

            <Field label="Archival Reason" htmlFor="archive-reason" required error={archiveFieldError}>
              <Input
                id="archive-reason"
                value={archiveReason}
                invalid={Boolean(archiveFieldError)}
                onChange={(e) => {
                  setArchiveReason(e.target.value);
                  if (archiveFieldError && e.target.value.trim().length >= 3) setArchiveFieldError('');
                }}
                placeholder="e.g., End of 2026-27 Semester 7 evaluation cycle"
              />
            </Field>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setClosureModal(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" loading={busy} disabled={busy || !closureModal.canArchive}>
                {busy ? 'Archiving...' : 'Confirm Archive Session'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Classification Add Modal */}
      <Modal
        open={clsModal !== null}
        onClose={() => { if (!busy) setClsModal(null); }}
        size="sm"
        title={clsModal === 'department' ? 'Add Department' : clsModal === 'batch' ? 'Add Academic Batch' : 'Add Semester'}
      >
        <form onSubmit={(e) => void handleCreateClassification(e)} className="space-y-3">
          {cError && <Notice tone="error">{cError}</Notice>}
          <Field label={clsModal === 'batch' ? 'Batch Code' : 'Code (optional)'} htmlFor="cls-code" required={clsModal === 'batch'}>
            <Input
              id="cls-code"
              value={cCode}
              onChange={(e) => setCCode(e.target.value)}
              required={clsModal === 'batch'}
              placeholder={clsModal === 'batch' ? '2027-A' : clsModal === 'department' ? 'CS' : 'SEM_8'}
            />
          </Field>
          <Field label={clsModal === 'department' ? 'Department Name' : clsModal === 'batch' ? 'Batch Label' : 'Semester Label'} htmlFor="cls-label" required>
            <Input
              id="cls-label"
              value={cLabel}
              onChange={(e) => setCLabel(e.target.value)}
              required
              placeholder={clsModal === 'department' ? 'Computer Science' : clsModal === 'batch' ? '2027-A' : '8'}
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setClsModal(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              {busy ? 'Saving...' : 'Save'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
