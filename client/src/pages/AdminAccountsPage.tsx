import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Copy, Download, FileUp, UserPlus, UsersRound } from 'lucide-react';
import {
  roleLabels,
  type AcademicSessionOption,
  type ImportResult,
  type ImportRow,
  type Profile,
  type ProvisionedAccount,
  type UserPage,
} from '../../../packages/contracts';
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
  PasswordInput,
  SearchField,
  Select,
  Textarea,
} from '../components/ui';
import { useSession } from '../features/auth/session';
import { api, messageFor } from '../services/api';

type ActiveModal =
  | { type: 'create' }
  | { type: 'credentials'; result: ProvisionedAccount }
  | { type: 'details'; user: Profile }
  | { type: 'academics'; user: Profile }
  | { type: 'official'; user: Profile }
  | { type: 'status'; user: Profile }
  | { type: 'import' }
  | { type: 'importMentor' };

export function AdminAccountsPage() {
  const { current } = useSession();
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sessionFilter, setSessionFilter] = useState('');
  const [page, setPage] = useState(1);

  const [sessions, setSessions] = useState<AcademicSessionOption[]>([]);
  const [data, setData] = useState<UserPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [revision, setRevision] = useState(0);

  const [modal, setModal] = useState<ActiveModal | null>(null);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [reauthOpen, setReauthOpen] = useState(false);
  const [reauthPassword, setReauthPassword] = useState('');
  const [revealedCred, setRevealedCred] = useState<{ temporaryPassword: string; temporaryUntil: string | null } | null>(null);

  useEffect(() => {
    return () => {
      setRevealedCred(null);
      setReauthPassword('');
    };
  }, []);

  // Create form state
  const [newRole, setNewRole] = useState<'student' | 'mentor'>('student');
  const [newSessionId, setNewSessionId] = useState('');
  const [newDepartment, setNewDepartment] = useState('Computer Science');
  const [batches, setBatches] = useState<Array<{ id: string; code: string; label: string; isActive: boolean }>>([]);

  // Import state
  const [csvText, setCsvText] = useState('');
  const [importPreview, setImportPreview] = useState<ImportRow[] | null>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [selectedCredential, setSelectedCredential] = useState<ImportResult['results'][number] | null>(null);

  const loadData = useCallback(() => {
    setRevision((r) => r + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    api
      .adminSessions(controller.signal)
      .then((list) => {
        setSessions(list);
        const open = list.find((s) => s.open);
        if (open) {
          setNewSessionId(open.id);
          setNewDepartment(open.department);
        }
      })
      .catch(() => {
        /* ignore session load failure if user list handles error */
      });
    api
      .getClassifications(controller.signal)
      .then((cls) => {
        setBatches((cls.batches ?? []).filter((b) => b.isActive));
      })
      .catch(() => {
        /* ignore classification load failure */
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const params = new URLSearchParams({
      search,
      role: roleFilter,
      status: statusFilter,
      sessionId: sessionFilter,
      page: String(page),
    });
    const timer = window.setTimeout(() => {
      api
        .adminUsers(params, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) setData(res);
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
  }, [search, roleFilter, statusFilter, sessionFilter, page, revision]);

  function openModal(next: ActiveModal | null) {
    setModal(next);
    setFormError('');
    setCopied(false);
    setReauthOpen(false);
    setReauthPassword('');
    setRevealedCred(null);
    if (next?.type === 'create') {
      setNewRole('student');
    }
    if (next?.type === 'import') {
      setCsvText('');
      setImportPreview(null);
      setImportResult(null);
      setSelectedCredential(null);
    }
  }

  async function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const val = (k: string) => String(form.get(k) ?? '').trim();
    setBusy(true);
    setFormError('');
    try {
      const created = await api.adminCreateUser({
        role: newRole,
        fullName: val('fullName'),
        email: val('email'),
        department: val('department') || undefined,
        ...(newRole === 'student'
          ? {
              enrollment: val('enrollment'),
              rollNumber: val('rollNumber') || undefined,
              academicSessionId: val('academicSessionId') || undefined,
              semester: val('semester') || undefined,
              batch: val('batch') || undefined,
              division: val('division') || undefined,
            }
          : {}),
      });
      setPage(1);
      loadData();
      openModal({ type: 'credentials', result: created });
    } catch (err) {
      setFormError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAcademics(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (modal?.type !== 'academics') return;
    const form = new FormData(e.currentTarget);
    const val = (k: string) => String(form.get(k) ?? '').trim();
    setBusy(true);
    setFormError('');
    try {
      await api.adminUpdateAcademics(modal.user.id, {
        enrollment: val('enrollment'),
        rollNumber: val('rollNumber') || undefined,
        department: val('department'),
        academicSessionId: val('academicSessionId') || null,
        semester: val('semester') || undefined,
        batch: val('batch') || undefined,
        division: val('division') || undefined,
      });
      setFlash('Official academic record updated.');
      loadData();
      openModal(null);
    } catch (err) {
      setFormError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateStatus(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (modal?.type !== 'status') return;
    const nextStatus = modal.user.status === 'active' ? 'disabled' : 'active';
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim();
    setBusy(true);
    setFormError('');
    try {
      await api.adminUpdateStatus(modal.user.id, nextStatus, reason);
      setFlash(nextStatus === 'disabled' ? 'Account deactivated.' : 'Account activated.');
      loadData();
      openModal(null);
    } catch (err) {
      setFormError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCsvPick(e: ChangeEvent<HTMLInputElement>) {
    setFormError('');
    setImportPreview(null);
    setImportResult(null);
    const file = e.target.files?.[0];
    if (!file) {
      setCsvText('');
      return;
    }
    if (!file.name.toLowerCase().endsWith('.csv') || file.size > 48_000) {
      setFormError('Select a CSV file up to 48 KB.');
      return;
    }
    try {
      setCsvText(await file.text());
    } catch {
      setFormError('Could not read the selected CSV file.');
    }
  }

  async function handleImportSubmit(e: FormEvent) {
    e.preventDefault();
    if (!csvText.trim()) {
      setFormError('Select a CSV file first.');
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      const isMentorImport = modal?.type === 'importMentor';
      if (!importPreview) {
        const rows = isMentorImport
          ? ((await api.adminPreviewMentorImport(csvText)) as unknown as ImportRow[])
          : await api.adminImportPreview(csvText);
        setImportPreview(rows);
      } else {
        const result = isMentorImport
          ? await api.adminCommitMentorImport(csvText)
          : await api.adminImportCommit(csvText);
        setImportResult(result);
        setImportPreview(null);
        setPage(1);
        loadData();
      }
    } catch (err) {
      setFormError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setFormError('Clipboard unavailable. Reveal and copy manually.');
    }
  }

  const validPreviewCount = importPreview?.filter((r) => r.errors.length === 0).length ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[var(--text-ink)]">Account Management</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Provision Student and Mentor accounts, manage official academic records, and control access.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => openModal({ type: 'import' })}>
            <FileUp size={16} aria-hidden />
            Import students
          </Button>
          <Button variant="secondary" onClick={() => openModal({ type: 'importMentor' })}>
            <FileUp size={16} aria-hidden />
            Import mentors
          </Button>
          <Button onClick={() => openModal({ type: 'create' })}>
            <UserPlus size={16} aria-hidden />
            Create account
          </Button>
        </div>
      </div>

      {flash && <Notice tone="success">{flash}</Notice>}

      <Card className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SearchField
            aria-label="Search accounts"
            placeholder="Search name, email, enrollment, roll..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          <Select
            aria-label="Filter by role"
            value={roleFilter}
            onChange={(e) => {
              setRoleFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All roles</option>
            <option value="student">Student</option>
            <option value="mentor">Mentor</option>
            <option value="admin">Admin</option>
          </Select>
          <Select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="disabled">Disabled</option>
          </Select>
          <Select
            aria-label="Filter by academic session"
            value={sessionFilter}
            onChange={(e) => {
              setSessionFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All sessions</option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </Select>
        </div>

        {error ? (
          <ErrorState message={error} onRetry={loadData} />
        ) : loading && !data ? (
          <LoadingState label="Loading accounts..." />
        ) : !data || data.users.length === 0 ? (
          <EmptyState
            title="No matching accounts"
            description="Adjust your search filters or create a new Student or Mentor account."
            action={
              <Button size="sm" onClick={() => openModal({ type: 'create' })}>
                Create account
              </Button>
            }
          />
        ) : (
          <>
            <DataTable
              label="Institutional accounts"
              headers={['Account', 'Role', 'Academic Info', 'Status', 'Actions']}
            >
              {data.users.map((user) => (
                <tr key={user.id} className="hover:bg-[var(--bg-canvas)]/60">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Avatar name={user.fullName} />
                      <div>
                        <p className="font-medium text-[var(--text-ink)]">{user.fullName}</p>
                        <p className="text-xs text-[var(--text-muted)]">{user.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">{roleLabels[user.role]}</td>
                  <td className="px-4 py-3 text-xs text-[var(--text-muted)]">
                    {user.role === 'student' ? (
                      <div>
                        <span className="font-medium text-[var(--text-ink)]">{user.enrollment ?? '—'}</span>
                        {user.rollNumber ? ` · ${user.rollNumber}` : ''}
                        <div>
                          {user.department ?? '—'}
                          {user.batch ? ` · ${user.batch}` : ''}
                        </div>
                      </div>
                    ) : (
                      <span>—</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <Badge tone={user.status === 'active' ? 'success' : 'danger'}>
                      {user.status === 'active' ? 'Active' : 'Disabled'}
                    </Badge>
                  </td>
                  <td className="px-4 py-3">
                    <Button variant="secondary" size="sm" onClick={() => openModal({ type: 'details', user })}>
                      Details
                    </Button>
                  </td>
                </tr>
              ))}
            </DataTable>

            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span className="tabular-nums flex items-center gap-1.5">
                <UsersRound size={14} aria-hidden />
                {data.total} total accounts
              </span>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <span className="tabular-nums">Page {page}</span>
                <Button variant="secondary" size="sm" disabled={!data.hasNext} onClick={() => setPage((p) => p + 1)}>
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>

      {/* Modals */}
      <Modal
        open={modal !== null}
        onClose={() => {
          if (!busy) openModal(null);
        }}
        size={modal?.type === 'import' || modal?.type === 'importMentor' || modal?.type === 'details' || modal?.type === 'create' ? 'lg' : 'md'}
        title={
          modal?.type === 'create'
            ? 'Create account'
            : modal?.type === 'credentials'
              ? 'Temporary credentials'
              : modal?.type === 'academics'
                ? 'Edit official academic info'
                : modal?.type === 'official'
                  ? 'Edit official account info'
                  : modal?.type === 'status'
                    ? modal.user.status === 'active'
                      ? 'Deactivate account'
                      : 'Activate account'
                    : modal?.type === 'import'
                      ? 'Bulk student registration'
                      : modal?.type === 'importMentor'
                        ? 'Bulk mentor registration'
                        : 'Account details'
        }
      >
        {formError && <div className="mb-4"><Notice tone="error">{formError}</Notice></div>}

        {modal?.type === 'create' && (
          <form onSubmit={handleCreate} className="space-y-3">
            <Field label="Role" htmlFor="c-role">
              <Select
                id="c-role"
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as 'student' | 'mentor')}
              >
                <option value="student">Student</option>
                <option value="mentor">Mentor</option>
              </Select>
            </Field>
            <Field label="Full name" htmlFor="c-name">
              <Input id="c-name" name="fullName" required minLength={2} maxLength={100} />
            </Field>
            <Field label="Institutional email" htmlFor="c-email">
              <Input id="c-email" name="email" type="email" required maxLength={254} />
            </Field>
            <Field label="Department" htmlFor="c-dept">
              <Input
                id="c-dept"
                name="department"
                value={newDepartment}
                onChange={(e) => setNewDepartment(e.target.value)}
                required={newRole === 'student'}
              />
            </Field>

            {newRole === 'student' && (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Enrollment number" htmlFor="c-enroll">
                    <Input id="c-enroll" name="enrollment" required minLength={2} maxLength={40} />
                  </Field>
                  <Field label="Roll number" htmlFor="c-roll">
                    <Input id="c-roll" name="rollNumber" maxLength={40} />
                  </Field>
                </div>
                <Field label="Academic session" htmlFor="c-session">
                  <Select
                    id="c-session"
                    name="academicSessionId"
                    value={newSessionId}
                    onChange={(e) => setNewSessionId(e.target.value)}
                  >
                    <option value="">Unassigned</option>
                    {sessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label} ({s.code})
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Semester" htmlFor="c-sem">
                    <Input id="c-sem" name="semester" defaultValue="7" maxLength={24} />
                  </Field>
                  <Field label="Batch" htmlFor="c-batch">
                    {batches.length > 0 ? (
                      <Select id="c-batch" name="batch" defaultValue={batches[0].code}>
                        {batches.map((b) => (
                          <option key={b.id} value={b.code}>
                            {b.label === b.code ? b.code : `${b.label} (${b.code})`}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <Input id="c-batch" name="batch" defaultValue="2026-A" maxLength={32} />
                    )}
                  </Field>
                </div>
                <Field label="Division" htmlFor="c-div" hint="Optional (e.g. A, B, C)">
                  <Input id="c-div" name="division" placeholder="e.g. A" maxLength={3} />
                </Field>
              </>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => openModal(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                {busy ? 'Creating...' : 'Create account'}
              </Button>
            </div>
          </form>
        )}

        {modal?.type === 'credentials' && (
          <div className="space-y-4">
            <Notice tone="success">Account created for {modal.result.user.email}.</Notice>
            <Field
              label="Temporary password"
              hint={`Expires ${new Date(modal.result.temporaryUntil).toLocaleString()}. Displayed once.`}
            >
              <div className="flex items-center gap-2">
                <div className="flex-1">
                  <PasswordInput readOnly value={modal.result.temporaryPassword} />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  aria-label="Copy temporary password"
                  onClick={() => void copyText(modal.result.temporaryPassword)}
                >
                  <Copy size={16} />
                </Button>
              </div>
            </Field>
            {copied && <p className="text-xs text-[var(--color-success)]">Copied to clipboard.</p>}
            <div className="flex justify-end">
              <Button
                onClick={() => {
                  openModal(null);
                  setFlash('Account provisioned.');
                }}
              >
                Done
              </Button>
            </div>
          </div>
        )}

        {modal?.type === 'details' && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3 rounded-lg bg-[var(--bg-canvas)] p-3">
              <div>
                <p className="text-xs text-[var(--text-muted)]">Full name</p>
                <p className="font-medium">{modal.user.fullName}</p>
              </div>
              <div>
                <p className="text-xs text-[var(--text-muted)]">Email</p>
                <p className="font-medium break-all">{modal.user.email}</p>
              </div>
              <div>
                <p className="text-xs text-[var(--text-muted)]">Role</p>
                <p className="font-medium">{roleLabels[modal.user.role]}</p>
              </div>
              <div>
                <p className="text-xs text-[var(--text-muted)]">Status</p>
                <Badge tone={modal.user.status === 'active' ? 'success' : 'danger'}>
                  {modal.user.status === 'active' ? 'Active' : 'Disabled'}
                </Badge>
              </div>
              {modal.user.role === 'student' && (
                <>
                  <div>
                    <p className="text-xs text-[var(--text-muted)]">Enrollment</p>
                    <p className="font-medium">{modal.user.enrollment ?? '—'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[var(--text-muted)]">Roll number</p>
                    <p className="font-medium">{modal.user.rollNumber ?? '—'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[var(--text-muted)]">Department</p>
                    <p className="font-medium">{modal.user.department ?? '—'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[var(--text-muted)]">Session / Batch</p>
                    <p className="font-medium">
                      {modal.user.academicSession ?? '—'} {modal.user.batch ? `(${modal.user.batch})` : ''}
                    </p>
                  </div>
                </>
              )}
              <div>
                <p className="text-xs text-[var(--text-muted)]">Registered / Last Login</p>
                <p className="text-xs font-medium">
                  {modal.user.createdAt ? new Date(modal.user.createdAt).toLocaleDateString() : '—'} ·{' '}
                  {(modal.user as Profile & { lastLoginAt?: string | null }).lastLoginAt
                    ? new Date((modal.user as Profile & { lastLoginAt?: string | null }).lastLoginAt!).toLocaleString()
                    : 'Never'}
                </p>
              </div>
              {modal.user.role !== 'student' && (
                <div>
                  <p className="text-xs text-[var(--text-muted)]">Department</p>
                  <p className="font-medium">{modal.user.department ?? 'Institutional'}</p>
                </div>
              )}
            </div>

            {modal.user.id !== current.user?.id && (
              <div className="space-y-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-subtle)]/50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--text-ink)]">Password &amp; Temporary Credential</span>
                  {!modal.user.mustChangePassword || modal.user.tempCredentialStatus === 'changed' ? (
                    <Badge tone="success">Password changed</Badge>
                  ) : modal.user.tempCredentialStatus === 'revoked' ? (
                    <Badge tone="danger">Revoked (disabled)</Badge>
                  ) : modal.user.tempCredentialStatus === 'expired' ? (
                    <Badge tone="danger">Temporary password expired</Badge>
                  ) : (
                    <Badge tone="accent">Password change pending</Badge>
                  )}
                </div>

                {modal.user.mustChangePassword && modal.user.tempCredentialStatus === 'pending_available' && (
                  <div className="space-y-2">
                    {revealedCred ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <div className="flex-1">
                            <PasswordInput readOnly value={revealedCred.temporaryPassword} aria-label="Revealed temporary password" />
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => void copyText(revealedCred.temporaryPassword)}
                          >
                            <Copy size={14} aria-hidden />
                            {copied ? 'Copied' : 'Copy'}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => setRevealedCred(null)}
                          >
                            Hide
                          </Button>
                        </div>
                        {revealedCred.temporaryUntil && (
                          <p className="text-xs text-[var(--text-muted)]">
                            Available until {new Date(revealedCred.temporaryUntil).toLocaleString()}.
                          </p>
                        )}
                      </div>
                    ) : reauthOpen ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          setBusy(true);
                          setFormError('');
                          try {
                            const res = await api.adminRevealTempCredential(modal.user.id, reauthPassword);
                            setRevealedCred({ temporaryPassword: res.temporaryPassword, temporaryUntil: res.temporaryUntil });
                            setReauthPassword('');
                            setReauthOpen(false);
                          } catch (err) {
                            setFormError(messageFor(err));
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="space-y-2"
                      >
                        <Field label="Confirm your Admin password to reveal" htmlFor="reveal-admin-pwd" required>
                          <PasswordInput
                            id="reveal-admin-pwd"
                            required
                            value={reauthPassword}
                            onChange={(e) => setReauthPassword(e.target.value)}
                            placeholder="Enter administrator password"
                          />
                        </Field>
                        <div className="flex justify-end gap-2">
                          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => { setReauthOpen(false); setReauthPassword(''); }}>
                            Cancel
                          </Button>
                          <Button type="submit" size="sm" loading={busy}>
                            {busy ? 'Verifying...' : 'Verify & Reveal'}
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-xs tracking-widest text-[var(--text-muted)]">••••••••••••</span>
                        <Button type="button" size="sm" variant="secondary" onClick={() => { setFormError(''); setReauthOpen(true); }}>
                          Reveal temporary password
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                {modal.user.mustChangePassword && modal.user.tempCredentialStatus === 'pending_unavailable' && (
                  <p className="text-xs text-[var(--text-muted)]">
                    Legacy hashed temporary password cannot be recovered. Use Reset password to issue a new retrievable temporary password.
                  </p>
                )}
                {modal.user.mustChangePassword && modal.user.tempCredentialStatus === 'expired' && (
                  <p className="text-xs text-[var(--text-muted)]">
                    This temporary password has expired. Issue a new temporary password via Reset password.
                  </p>
                )}
                {(!modal.user.mustChangePassword || modal.user.tempCredentialStatus === 'changed') && (
                  <p className="text-xs text-[var(--text-muted)]">
                    User has set a personal password. Permanent passwords are never retrievable.
                  </p>
                )}
              </div>
            )}
            {modal.user.id !== current.user?.id && (
              <div className="flex flex-wrap justify-end gap-2">
                {modal.user.role === 'student' ? (
                  <Button variant="secondary" onClick={() => openModal({ type: 'academics', user: modal.user })}>
                    Edit academics
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={() => openModal({ type: 'official', user: modal.user })}>
                    Edit official info
                  </Button>
                )}
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setFormError('');
                    try {
                      const res = await api.adminResetUserPassword(modal.user.id);
                      openModal({ type: 'credentials', result: res as ProvisionedAccount });
                      loadData();
                    } catch (err) {
                      setFormError(messageFor(err));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Reset password
                </Button>
                <Button
                  variant={modal.user.status === 'active' ? 'danger' : 'secondary'}
                  onClick={() => openModal({ type: 'status', user: modal.user })}
                >
                  {modal.user.status === 'active' ? 'Deactivate account' : 'Activate account'}
                </Button>
              </div>
            )}
          </div>
        )}

        {modal?.type === 'official' && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              setBusy(true);
              setFormError('');
              try {
                await api.adminUpdateUserOfficial(modal.user.id, {
                  fullName: String(fd.get('fullName') ?? '').trim(),
                  department: String(fd.get('department') ?? '').trim() || null,
                });
                setFlash('Official account info updated.');
                loadData();
                openModal(null);
              } catch (err) {
                setFormError(messageFor(err));
              } finally {
                setBusy(false);
              }
            }}
            className="space-y-3"
          >
            <Field label="Full name" htmlFor="off-name" required>
              <Input id="off-name" name="fullName" defaultValue={modal.user.fullName} required />
            </Field>
            <Field label="Department" htmlFor="off-dept">
              <Input id="off-dept" name="department" defaultValue={modal.user.department ?? ''} placeholder="Computer Science" />
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => openModal({ type: 'details', user: modal.user })}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                {busy ? 'Saving...' : 'Save changes'}
              </Button>
            </div>
          </form>
        )}

        {modal?.type === 'academics' && (
          <form onSubmit={handleSaveAcademics} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Enrollment number" htmlFor="a-enroll">
                <Input id="a-enroll" name="enrollment" defaultValue={modal.user.enrollment ?? ''} required />
              </Field>
              <Field label="Roll number" htmlFor="a-roll">
                <Input id="a-roll" name="rollNumber" defaultValue={modal.user.rollNumber ?? ''} />
              </Field>
            </div>
            <Field label="Department" htmlFor="a-dept">
              <Input id="a-dept" name="department" defaultValue={modal.user.department ?? ''} required />
            </Field>
            <Field label="Academic session" htmlFor="a-session">
              <Select id="a-session" name="academicSessionId" defaultValue={modal.user.academicSessionId ?? ''}>
                <option value="">Unassigned</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} ({s.code})
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Semester" htmlFor="a-sem">
                <Input id="a-sem" name="semester" defaultValue={modal.user.semester ?? ''} />
              </Field>
              <Field label="Batch" htmlFor="a-batch">
                {batches.length > 0 ? (
                  <Select id="a-batch" name="batch" defaultValue={modal.user.batch ?? batches[0].code}>
                    {modal.user.batch && !batches.some((b) => b.code.toUpperCase() === modal.user.batch?.toUpperCase()) && (
                      <option value={modal.user.batch}>{modal.user.batch} (current)</option>
                    )}
                    {batches.map((b) => (
                      <option key={b.id} value={b.code}>
                        {b.label === b.code ? b.code : `${b.label} (${b.code})`}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Input id="a-batch" name="batch" defaultValue={modal.user.batch ?? ''} />
                )}
              </Field>
            </div>
            <Field label="Division" htmlFor="a-div" hint="Official student division (e.g. A, B, C)">
              <Input id="a-div" name="division" defaultValue={modal.user.division ?? ''} placeholder="e.g. A" maxLength={3} />
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => openModal({ type: 'details', user: modal.user })}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                {busy ? 'Saving...' : 'Save changes'}
              </Button>
            </div>
          </form>
        )}

        {modal?.type === 'status' && (
          <form onSubmit={handleUpdateStatus} className="space-y-4">
            <p className="text-sm text-[var(--text-muted)]">
              {modal.user.fullName} ({modal.user.email})
            </p>
            <Field label="Reason for audit log" htmlFor="s-reason" required>
              <Textarea id="s-reason" name="reason" required minLength={3} maxLength={300} placeholder="State administrative reason..." />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => openModal({ type: 'details', user: modal.user })}>
                Cancel
              </Button>
              <Button type="submit" variant={modal.user.status === 'active' ? 'danger' : 'primary'} loading={busy}>
                {busy ? 'Updating...' : modal.user.status === 'active' ? 'Confirm deactivation' : 'Confirm activation'}
              </Button>
            </div>
          </form>
        )}

        {(modal?.type === 'import' || modal?.type === 'importMentor') && (
          <div className="space-y-4">
            {!importResult ? (
              <form onSubmit={handleImportSubmit} className="space-y-4">
                <div className="flex items-center justify-between rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] p-3 text-xs">
                  <span>
                    {modal.type === 'importMentor'
                      ? 'Use the official Mentor CSV template (1–40 mentors).'
                      : 'Use the official CSV template (1–40 students).'}
                  </span>
                  <a
                    href={modal.type === 'importMentor' ? api.adminMentorImportTemplateUrl : api.adminImportTemplateUrl}
                    download
                    className="inline-flex items-center gap-1 font-medium text-[var(--accent-primary)] hover:underline"
                  >
                    <Download size={14} /> Template CSV
                  </a>
                </div>

                <Field label="Select CSV file" htmlFor="imp-file">
                  <Input id="imp-file" type="file" accept=".csv" onChange={handleCsvPick} className="pt-1.5" />
                </Field>

                {importPreview && (
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-[var(--text-ink)]">
                      Preview: {validPreviewCount} valid of {importPreview.length} rows
                    </p>
                    <div className="max-h-48 overflow-y-auto rounded-lg border border-[var(--border-warm)] text-xs">
                      {importPreview.map((row) => (
                        <div key={row.line} className="flex items-start justify-between gap-2 border-b border-[var(--border-warm)] p-2 last:border-b-0">
                          <div>
                            <p className="font-medium">Line {row.line}: {row.data.fullName} ({row.data.email})</p>
                            {row.errors.map((err) => (
                              <p key={err} className="text-[var(--color-danger-text)]">{err}</p>
                            ))}
                          </div>
                          <Badge tone={row.errors.length === 0 ? 'success' : 'danger'}>
                            {row.errors.length === 0 ? 'Ready' : 'Invalid'}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => openModal(null)}>
                    Cancel
                  </Button>
                  <Button type="submit" loading={busy} disabled={busy || !csvText}>
                    {busy ? 'Processing...' : importPreview ? `Import ${validPreviewCount} valid` : 'Preview rows'}
                  </Button>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  <Badge tone="success">{importResult.created} created</Badge>
                  <Badge tone="neutral">{importResult.skipped} skipped</Badge>
                  <Badge tone={importResult.failed > 0 ? 'danger' : 'neutral'}>{importResult.failed} failed</Badge>
                </div>

                <div className="max-h-52 space-y-2 overflow-y-auto rounded-lg border border-[var(--border-warm)] p-2 text-xs">
                  {importResult.results.map((r) => (
                    <div key={r.line} className="flex items-center justify-between gap-2 border-b border-[var(--border-warm)] pb-2 last:border-b-0 last:pb-0">
                      <div>
                        <p className="font-medium">Line {r.line} · {r.email}</p>
                        {r.messages.map((m) => (
                          <p key={m} className="text-[var(--text-muted)]">{m}</p>
                        ))}
                      </div>
                      {r.temporaryPassword ? (
                        <Button size="sm" variant="secondary" onClick={() => { setSelectedCredential(r); setCopied(false); }}>
                          View password
                        </Button>
                      ) : (
                        <Badge tone={r.outcome === 'failed' ? 'danger' : 'neutral'}>{r.outcome}</Badge>
                      )}
                    </div>
                  ))}
                </div>

                {selectedCredential?.temporaryPassword && (
                  <Field label={`Temporary password for ${selectedCredential.email}`}>
                    <div className="flex items-center gap-2">
                      <div className="flex-1">
                        <PasswordInput readOnly value={selectedCredential.temporaryPassword} />
                      </div>
                      <Button
                        type="button"
                        size="icon"
                        variant="secondary"
                        aria-label="Copy password"
                        onClick={() => void copyText(selectedCredential.temporaryPassword!)}
                      >
                        <Copy size={16} />
                      </Button>
                    </div>
                  </Field>
                )}

                <div className="flex justify-end">
                  <Button onClick={() => openModal(null)}>Done</Button>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
