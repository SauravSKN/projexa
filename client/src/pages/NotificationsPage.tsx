import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Crown,
  Download,
  ExternalLink,
  FileUp,
  Mail,
  Send,
  ShieldCheck,
  UsersRound,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type {
  CommunicationCategory,
  CommunicationInboxItem,
  CommunicationSentItem,
  CommunicationTargetScope,
  CommunicationWorkspaceResponse,
  NotificationCategory,
  NotificationItem,
  NotificationPriority,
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
  SearchField,
  Select,
  TabButton,
  Textarea,
} from '../components/ui';
import { useSession } from '../features/auth/session';
import { useNotifications } from '../features/notifications/NotificationContext';
import { api, messageFor } from '../services/api';

const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  team: 'Team',
  student_requests: 'Student Requests',
  account: 'Account',
  academic_updates: 'Academic Updates',
  project: 'Project',
  task: 'Tasks & Kanban',
  evidence: 'Evidence',
  milestone: 'Milestones & Planning',
  meeting: 'Meetings & Attendance',
  final_submission: 'Final Submission',
  announcement: 'Announcements',
  task_instruction: 'Task Instructions',
  document_request: 'Document Requests',
};

const COMM_CATEGORY_LABELS: Record<CommunicationCategory, string> = {
  general_announcement: 'General Announcement',
  important_announcement: 'Important Announcement',
  task_instruction: 'Task Instruction',
  document_request: 'Document Request',
  institutional_message: 'Institutional Message',
};

const PRIORITY_META: Record<NotificationPriority, { label: string; tone: 'neutral' | 'accent' | 'danger' }> = {
  normal: { label: 'Normal', tone: 'neutral' },
  important: { label: 'Important', tone: 'accent' },
  urgent: { label: 'Urgent', tone: 'danger' },
};

function istDateKey(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

function getDateGroupLabel(iso: string): 'Today' | 'Yesterday' | 'Earlier' {
  const now = new Date();
  const todayKey = istDateKey(now.toISOString());
  const yestKey = istDateKey(new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString());
  const itemKey = istDateKey(iso);
  if (itemKey === todayKey) return 'Today';
  if (itemKey === yestKey) return 'Yesterday';
  return 'Earlier';
}

export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - Date.parse(iso);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function NotificationEventIcon({ eventType }: { eventType: string }) {
  if (eventType.includes('LEADER')) return <Crown size={16} className="text-[var(--accent-primary)]" aria-hidden />;
  if (eventType.includes('INVITATION')) return <Mail size={16} className="text-[var(--accent-primary)]" aria-hidden />;
  if (eventType.includes('TEAM') || eventType.includes('RESPONSIBILITIES')) {
    return <UsersRound size={16} className="text-[var(--accent-primary)]" aria-hidden />;
  }
  if (eventType.includes('ACCOUNT') || eventType.includes('ACADEMICS')) {
    return <ShieldCheck size={16} className="text-[var(--accent-primary)]" aria-hidden />;
  }
  return <Bell size={16} className="text-[var(--accent-primary)]" aria-hidden />;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function scopeLabel(scope: CommunicationTargetScope): string {
  switch (scope) {
    case 'all_students':
      return 'All Students';
    case 'all_mentors':
      return 'All Mentors';
    case 'selected_students':
      return 'Selected Students';
    case 'academic_session':
      return 'Academic Session';
    case 'department':
      return 'Department';
    case 'division':
      return 'Division';
    case 'teams':
      return 'Selected Teams';
    case 'assigned_students':
      return 'Assigned Students';
    case 'assigned_teams':
      return 'Assigned Teams';
    default:
      return scope;
  }
}

export function NotificationsPage() {
  const navigate = useNavigate();
  const { current } = useSession();
  const role = current?.user?.role ?? 'student';
  const canCompose = role === 'admin' || role === 'mentor';
  const { markRead, markAllRead, refreshUnread } = useNotifications();

  const [activeTab, setActiveTab] = useState<'messages' | 'sent' | 'activity'>('messages');
  const [commWorkspace, setCommWorkspace] = useState<CommunicationWorkspaceResponse | null>(null);
  const [commLoading, setCommLoading] = useState(true);
  const [commError, setCommError] = useState('');
  const [commFilter, setCommFilter] = useState<'all' | 'unread' | 'action' | 'important'>('all');
  const [commActionError, setCommActionError] = useState('');
  const [commActionSuccess, setCommActionSuccess] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedSentId, setExpandedSentId] = useState<string | null>(null);

  // Composer Modal state
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerSubmitting, setComposerSubmitting] = useState(false);
  const [composerError, setComposerError] = useState('');
  const [formCategory, setFormCategory] = useState<CommunicationCategory>('general_announcement');
  const [formTitle, setFormTitle] = useState('');
  const [formMessage, setFormMessage] = useState('');
  const [formImportant, setFormImportant] = useState(false);
  const [formScope, setFormScope] = useState<CommunicationTargetScope>(
    role === 'admin' ? 'all_students' : 'assigned_students',
  );
  const [formSessionId, setFormSessionId] = useState('');
  const [formDepartment, setFormDepartment] = useState('');
  const [formDivision, setFormDivision] = useState('');
  const [formTeamIds, setFormTeamIds] = useState<string[]>([]);
  const [formStudentIds, setFormStudentIds] = useState<string[]>([]);
  const [studentSearch, setStudentSearch] = useState('');
  const [formLink, setFormLink] = useState('');
  const [formInstructions, setFormInstructions] = useState('');
  const [formDeadline, setFormDeadline] = useState('');
  const [formRequireAck, setFormRequireAck] = useState(false);
  const [formRequireUpload, setFormRequireUpload] = useState(false);

  // Activity feed state (existing projexa.notifications)
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [category, setCategory] = useState<string>('');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [hasNext, setHasNext] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadCommunications = useCallback(async (signal?: AbortSignal) => {
    setCommLoading(true);
    setCommError('');
    try {
      const data = await api.getCommunicationWorkspace(signal);
      if (signal?.aborted) return;
      setCommWorkspace(data);
    } catch (err) {
      if (!signal?.aborted) setCommError(messageFor(err));
    } finally {
      if (!signal?.aborted) setCommLoading(false);
    }
  }, []);

  const loadPage = useCallback(
    async (targetPage: number, append: boolean, signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams({
          page: String(targetPage),
          pageSize: '20',
          ...(filter === 'unread' ? { unread: 'true' } : {}),
          ...(category ? { category } : {}),
        });
        const res = await api.getNotifications(params, signal);
        if (signal?.aborted) return;
        setItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setUnreadCount(res.unreadCount);
        setTotal(res.total);
        setPage(res.page);
        setHasNext(res.hasNext);
      } catch (err) {
        if (!signal?.aborted) setError(messageFor(err));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [filter, category],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadCommunications(controller.signal);
    void loadPage(1, false, controller.signal);
    return () => controller.abort();
  }, [loadCommunications, loadPage]);

  useEffect(() => {
    setFormScope(role === 'admin' ? 'all_students' : 'assigned_students');
  }, [role]);

  const filteredInbox = useMemo(() => {
    const list = commWorkspace?.inbox ?? [];
    if (commFilter === 'unread') return list.filter((item) => !item.readAt);
    if (commFilter === 'important') return list.filter((item) => item.isImportant);
    if (commFilter === 'action') {
      return list.filter(
        (item) =>
          (item.requiresAcknowledgement && !item.acknowledgedAt) ||
          ((item.requiresUpload || item.category === 'document_request') && item.uploads.length === 0),
      );
    }
    return list;
  }, [commWorkspace, commFilter]);

  const filteredStudents = useMemo(() => {
    const students = commWorkspace?.audienceOptions?.students ?? [];
    const q = studentSearch.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.fullName.toLowerCase().includes(q) ||
        (s.enrollmentNumber && s.enrollmentNumber.toLowerCase().includes(q)) ||
        (s.department && s.department.toLowerCase().includes(q)),
    );
  }, [commWorkspace, studentSearch]);

  function openComposer() {
    setComposerError('');
    setFormCategory('general_announcement');
    setFormTitle('');
    setFormMessage('');
    setFormImportant(false);
    setFormScope(role === 'admin' ? 'all_students' : 'assigned_students');
    setFormSessionId(commWorkspace?.audienceOptions?.sessions[0]?.id ?? '');
    setFormDepartment(commWorkspace?.audienceOptions?.departments[0] ?? '');
    setFormDivision(commWorkspace?.audienceOptions?.divisions[0] ?? '');
    setFormTeamIds([]);
    setFormStudentIds([]);
    setStudentSearch('');
    setFormLink('');
    setFormInstructions('');
    setFormDeadline('');
    setFormRequireAck(false);
    setFormRequireUpload(false);
    setComposerOpen(true);
  }

  async function handleSendBroadcast(e: React.FormEvent) {
    e.preventDefault();
    setComposerError('');
    if (formTitle.trim().length < 3) {
      setComposerError('Title must be at least 3 characters.');
      return;
    }
    if (formMessage.trim().length < 3) {
      setComposerError('Message description must be at least 3 characters.');
      return;
    }

    const targetFilters: Record<string, unknown> = {};
    if (formScope === 'academic_session') targetFilters.sessionId = formSessionId;
    if (formScope === 'department') targetFilters.department = formDepartment;
    if (formScope === 'division') {
      targetFilters.department = formDepartment;
      targetFilters.division = formDivision;
    }
    if (formScope === 'teams' || formScope === 'assigned_teams') targetFilters.teamIds = formTeamIds;
    if (formScope === 'selected_students') targetFilters.studentIds = formStudentIds;

    setComposerSubmitting(true);
    try {
      const res = await api.createCommunicationBroadcast({
        category: formCategory,
        title: formTitle.trim(),
        message: formMessage.trim(),
        isImportant: formImportant || formCategory === 'important_announcement',
        externalLink: formLink.trim() || undefined,
        submissionInstructions: formInstructions.trim() || undefined,
        submissionDeadline: formDeadline ? new Date(formDeadline).toISOString() : undefined,
        requiresAcknowledgement: formRequireAck,
        requiresUpload: formRequireUpload || formCategory === 'document_request',
        targetScope: formScope,
        targetFilters,
      });
      setComposerOpen(false);
      setActiveTab('sent');
      setCommActionSuccess(`Message sent to ${res.recipientCount} recipient${res.recipientCount === 1 ? '' : 's'}.`);
      await Promise.all([loadCommunications(), loadPage(1, false), refreshUnread()]);
    } catch (err) {
      setComposerError(messageFor(err));
    } finally {
      setComposerSubmitting(false);
    }
  }

  async function handleMarkCommRead(item: CommunicationInboxItem) {
    if (item.readAt) return;
    setBusyId(item.broadcastId);
    setCommActionError('');
    try {
      await api.markCommunicationRead(item.broadcastId);
      await Promise.all([loadCommunications(), refreshUnread()]);
    } catch (err) {
      setCommActionError(messageFor(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleAcknowledge(item: CommunicationInboxItem) {
    if (item.acknowledgedAt) return;
    setBusyId(item.broadcastId);
    setCommActionError('');
    setCommActionSuccess('');
    try {
      await api.acknowledgeCommunication(item.broadcastId);
      setCommActionSuccess(`Acknowledged "${item.title}".`);
      await Promise.all([loadCommunications(), refreshUnread()]);
    } catch (err) {
      setCommActionError(messageFor(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleUploadFiles(item: CommunicationInboxItem, files: FileList | null) {
    if (!files || files.length === 0) return;
    setBusyId(item.broadcastId);
    setCommActionError('');
    setCommActionSuccess('');
    try {
      let uploaded = 0;
      for (const file of Array.from(files)) {
        await api.uploadCommunicationDocument(item.broadcastId, file);
        uploaded += 1;
      }
      setCommActionSuccess(`Uploaded ${uploaded} document${uploaded === 1 ? '' : 's'} for "${item.title}".`);
      await Promise.all([loadCommunications(), refreshUnread()]);
    } catch (err) {
      setCommActionError(messageFor(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleRetryEmails(item: CommunicationSentItem) {
    setBusyId(item.id);
    setCommActionError('');
    setCommActionSuccess('');
    try {
      const res = await api.retryCommunicationEmails(item.id);
      setCommActionSuccess(
        `Email retry finished: ${res.sentCount} sent, ${res.failedCount} failed, ${res.unconfiguredCount} unconfigured.`,
      );
      await loadCommunications();
    } catch (err) {
      setCommActionError(messageFor(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleMarkRead(item: NotificationItem, shouldNavigate = false) {
    if (!item.readAt) {
      setBusy(true);
      try {
        await markRead(item.id);
        setItems((prev) =>
          prev.map((row) => (row.id === item.id ? { ...row, readAt: new Date().toISOString() } : row)),
        );
        setUnreadCount((c) => Math.max(0, c - 1));
      } finally {
        setBusy(false);
      }
    }
    if (shouldNavigate && item.href) {
      navigate(item.href);
    }
  }

  async function handleMarkAllRead() {
    setBusy(true);
    try {
      await markAllRead();
      const now = new Date().toISOString();
      setItems((prev) => prev.map((row) => ({ ...row, readAt: row.readAt ?? now })));
      setUnreadCount(0);
      await refreshUnread();
    } finally {
      setBusy(false);
    }
  }

  const grouped = items.reduce<Record<'Today' | 'Yesterday' | 'Earlier', NotificationItem[]>>(
    (acc, item) => {
      acc[getDateGroupLabel(item.createdAt)].push(item);
      return acc;
    },
    { Today: [], Yesterday: [], Earlier: [] },
  );

  const inboxUnread = (commWorkspace?.inbox ?? []).filter((i) => !i.readAt).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--ink)]">
            Notifications & Communication Center
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            {canCompose
              ? 'Send targeted announcements and document requests, track acknowledgements, and review activity alerts.'
              : 'View announcements, instructions, and document requests from your mentors and institution.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canCompose && (
            <Button type="button" onClick={openComposer}>
              <Send size={15} className="mr-1.5" aria-hidden />
              Send Message
            </Button>
          )}
          {activeTab === 'activity' && unreadCount > 0 && (
            <Button type="button" variant="secondary" onClick={() => void handleMarkAllRead()} disabled={busy}>
              <CheckCheck size={15} className="mr-1.5" aria-hidden />
              Mark all read
            </Button>
          )}
        </div>
      </div>

      {canCompose && commWorkspace && !commWorkspace.emailService.configured && (
        <Notice tone="info">
          <span className="font-semibold">Important email delivery is not configured:</span> SMTP settings are not
          configured on the server. Important messages are still delivered in-app, and email deliveries are marked as
          unconfigured.
        </Notice>
      )}

      {commActionError && <Notice tone="error">{commActionError}</Notice>}
      {commActionSuccess && <Notice tone="success">{commActionSuccess}</Notice>}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Communication Center sections">
        <TabButton active={activeTab === 'messages'} onClick={() => setActiveTab('messages')}>
          Messages & Requests
          {inboxUnread > 0 && (
            <span className="ml-2 rounded-full bg-white/20 px-1.5 py-0.5 text-[11px] font-semibold">
              {inboxUnread}
            </span>
          )}
        </TabButton>
        {canCompose && (
          <TabButton active={activeTab === 'sent'} onClick={() => setActiveTab('sent')}>
            Sent Messages ({commWorkspace?.sent.length ?? 0})
          </TabButton>
        )}
        <TabButton active={activeTab === 'activity'} onClick={() => setActiveTab('activity')}>
          Activity Alerts ({unreadCount})
        </TabButton>
      </div>

      {activeTab === 'messages' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['all', 'All'],
                ['unread', 'Unread'],
                ['action', 'Needs Action'],
                ['important', 'Important'],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                type="button"
                size="sm"
                variant={commFilter === key ? 'primary' : 'secondary'}
                onClick={() => setCommFilter(key)}
              >
                {label}
              </Button>
            ))}
          </div>

          {commLoading ? (
            <LoadingState label="Loading communication center..." />
          ) : commError ? (
            <ErrorState message={commError} onRetry={() => void loadCommunications()} />
          ) : filteredInbox.length === 0 ? (
            <EmptyState
              title="No messages here"
              description="Targeted announcements, task instructions, and document requests will appear here."
            />
          ) : (
            <div className="space-y-3">
              {filteredInbox.map((item) => {
                const needsUpload = item.requiresUpload || item.category === 'document_request';
                return (
                  <Card
                    key={item.deliveryId}
                    className={
                      item.isImportant
                        ? 'border-[var(--accent-primary)]/40 border-l-4 border-l-[var(--accent-primary)] bg-[#FFF9F4]'
                        : !item.readAt
                          ? 'border-[var(--accent-primary)]/30 border-l-4 border-l-[var(--accent-primary)]/70'
                          : undefined
                    }
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={item.isImportant ? 'accent' : 'neutral'}>
                            {COMM_CATEGORY_LABELS[item.category]}
                          </Badge>
                          {item.isImportant && (
                            <Badge tone="danger">
                              <AlertTriangle size={12} className="mr-1 inline" aria-hidden />
                              Important
                            </Badge>
                          )}
                          {!item.readAt ? (
                            <Badge tone="accent">Unread</Badge>
                          ) : (
                            <Badge tone="neutral">Read</Badge>
                          )}
                          {item.acknowledgedAt && (
                            <Badge tone="success">
                              <CheckCircle2 size={12} className="mr-1 inline" aria-hidden />
                              Acknowledged
                            </Badge>
                          )}
                        </div>

                        <h2 className="font-display text-base font-bold text-[var(--ink)]">{item.title}</h2>
                        <p className="whitespace-pre-wrap text-sm text-[var(--ink)]">{item.message}</p>

                        <p className="text-xs text-[var(--text-muted)]">
                          From <span className="font-medium text-[var(--ink)]">{item.senderName}</span> ({item.senderRole})
                          {' · '}
                          {formatRelativeTime(item.createdAt)}
                        </p>

                        {item.submissionInstructions && (
                          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs text-[var(--ink)]">
                            <p className="font-semibold">Submission instructions</p>
                            <p className="mt-1 whitespace-pre-wrap text-[var(--text-muted)]">
                              {item.submissionInstructions}
                            </p>
                            {item.submissionDeadline && (
                              <p className="mt-1.5 font-medium text-[var(--accent-primary)]">
                                Deadline: {new Date(item.submissionDeadline).toLocaleString()}
                              </p>
                            )}
                          </div>
                        )}

                        {!item.submissionInstructions && item.submissionDeadline && (
                          <p className="text-xs font-medium text-[var(--accent-primary)]">
                            Deadline: {new Date(item.submissionDeadline).toLocaleString()}
                          </p>
                        )}

                        {item.externalLink && (
                          <div>
                            {item.externalLink.startsWith('/') ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                onClick={() => navigate(item.externalLink!)}
                              >
                                <ExternalLink size={14} className="mr-1.5" aria-hidden />
                                Open attachment link
                              </Button>
                            ) : (
                              <a
                                href={item.externalLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-primary)] hover:bg-[var(--bg-canvas)]"
                              >
                                <ExternalLink size={14} aria-hidden />
                                Open attached link
                              </a>
                            )}
                          </div>
                        )}

                        {needsUpload && (
                          <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-[var(--ink)]">
                                Requested Documents ({item.uploads.length} uploaded)
                              </span>
                              {role === 'student' && (
                                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]">
                                  <FileUp size={14} aria-hidden />
                                  <span>{busyId === item.broadcastId ? 'Uploading...' : 'Upload Documents'}</span>
                                  <input
                                    type="file"
                                    multiple
                                    className="sr-only"
                                    disabled={busyId === item.broadcastId}
                                    onChange={(e) => {
                                      void handleUploadFiles(item, e.target.files);
                                      e.currentTarget.value = '';
                                    }}
                                  />
                                </label>
                              )}
                            </div>

                            {item.uploads.length === 0 ? (
                              <p className="text-xs text-[var(--text-muted)]">No documents uploaded yet.</p>
                            ) : (
                              <ul className="space-y-1.5">
                                {item.uploads.map((u) => (
                                  <li
                                    key={u.id}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
                                  >
                                    <div className="min-w-0">
                                      <p className="truncate font-medium text-[var(--ink)]">{u.originalName}</p>
                                      <p className="text-[var(--text-muted)]">
                                        {formatBytes(u.sizeBytes)} · Uploaded {formatRelativeTime(u.uploadedAt)}
                                      </p>
                                    </div>
                                    <a
                                      href={api.downloadCommunicationUploadUrl(u.id)}
                                      className="inline-flex items-center gap-1 font-semibold text-[var(--accent-primary)] hover:underline"
                                    >
                                      <Download size={13} aria-hidden />
                                      Download
                                    </a>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {!item.readAt && (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={busyId === item.broadcastId}
                            onClick={() => void handleMarkCommRead(item)}
                          >
                            Mark read
                          </Button>
                        )}
                        {!item.acknowledgedAt && (
                          <Button
                            type="button"
                            size="sm"
                            variant={item.requiresAcknowledgement ? 'primary' : 'secondary'}
                            disabled={busyId === item.broadcastId}
                            onClick={() => void handleAcknowledge(item)}
                          >
                            Acknowledge
                          </Button>
                        )}
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'sent' && canCompose && (
        <div className="space-y-3">
          {commLoading ? (
            <LoadingState label="Loading sent messages..." />
          ) : (commWorkspace?.sent.length ?? 0) === 0 ? (
            <EmptyState
              title="No sent messages yet"
              description="Use Send Message to broadcast announcements, instructions, or document requests."
            />
          ) : (
            commWorkspace!.sent.map((sent) => {
              const isExpanded = expandedSentId === sent.id;
              return (
                <Card key={sent.id}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={sent.isImportant ? 'accent' : 'neutral'}>
                          {COMM_CATEGORY_LABELS[sent.category]}
                        </Badge>
                        {sent.isImportant && <Badge tone="danger">Important</Badge>}
                        <Badge tone="neutral">{scopeLabel(sent.targetScope)}</Badge>
                      </div>
                      <h2 className="font-display text-base font-bold text-[var(--ink)]">{sent.title}</h2>
                      <p className="text-sm text-[var(--text-muted)]">{sent.message}</p>
                      <div className="flex flex-wrap gap-3 pt-1 text-xs text-[var(--text-muted)]">
                        <span>Recipients: {sent.totalRecipients}</span>
                        <span>Read: {sent.readCount}/{sent.totalRecipients}</span>
                        <span>Acknowledged: {sent.acknowledgedCount}/{sent.totalRecipients}</span>
                        {(sent.requiresUpload || sent.category === 'document_request') && (
                          <span>Uploads submitted: {sent.uploadedRecipientCount}/{sent.totalRecipients}</span>
                        )}
                        {sent.isImportant && (
                          <span>
                            Email: {sent.emailSentCount} sent · {sent.emailFailedCount} failed ·{' '}
                            {sent.emailUnconfiguredCount} unconfigured
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {sent.isImportant && (sent.emailFailedCount > 0 || sent.emailUnconfiguredCount > 0) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={busyId === sent.id}
                          onClick={() => void handleRetryEmails(sent)}
                        >
                          Retry Emails
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => setExpandedSentId(isExpanded ? null : sent.id)}
                      >
                        {isExpanded ? 'Hide Recipients' : 'View Recipients'}
                      </Button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-4 space-y-2 border-t border-[var(--border-subtle)] pt-3">
                      {sent.recipients.map((rec) => (
                        <div
                          key={rec.deliveryId}
                          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-semibold text-[var(--ink)]">{rec.recipientName}</span>
                              {(rec.department || rec.division) && (
                                <span className="ml-2 text-[var(--text-muted)]">
                                  {[rec.department, rec.division].filter(Boolean).join(' · Div ')}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge tone={rec.readAt ? 'success' : 'neutral'}>
                                {rec.readAt ? 'Read' : 'Unread'}
                              </Badge>
                              <Badge tone={rec.acknowledgedAt ? 'success' : 'neutral'}>
                                {rec.acknowledgedAt ? 'Acknowledged' : 'Pending Ack'}
                              </Badge>
                              {sent.isImportant && (
                                <Badge
                                  tone={
                                    rec.emailStatus === 'sent'
                                      ? 'success'
                                      : rec.emailStatus === 'failed'
                                        ? 'danger'
                                        : 'accent'
                                  }
                                >
                                  Email: {rec.emailStatus}
                                </Badge>
                              )}
                            </div>
                          </div>

                          {rec.uploads.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-2">
                              {rec.uploads.map((u) => (
                                <a
                                  key={u.id}
                                  href={api.downloadCommunicationUploadUrl(u.id)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-medium text-[var(--accent-primary)] hover:underline"
                                >
                                  <Download size={12} aria-hidden />
                                  {u.originalName} ({formatBytes(u.sizeBytes)})
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              );
            })
          )}
        </div>
      )}

      {activeTab === 'activity' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex gap-2">
              <Button
                type="button"
                variant={filter === 'all' ? 'primary' : 'secondary'}
                onClick={() => setFilter('all')}
              >
                All ({total})
              </Button>
              <Button
                type="button"
                variant={filter === 'unread' ? 'primary' : 'secondary'}
                onClick={() => setFilter('unread')}
              >
                Unread ({unreadCount})
              </Button>
            </div>
            <div className="w-48">
              <Select
                aria-label="Filter by category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="">All categories</option>
                <option value="announcement">Announcements</option>
                <option value="task_instruction">Task Instructions</option>
                <option value="document_request">Document Requests</option>
                <option value="team">Team</option>
                <option value="student_requests">Student Requests</option>
                <option value="account">Account</option>
                <option value="academic_updates">Academic Updates</option>
                <option value="project">Project</option>
                <option value="task">Tasks & Kanban</option>
                <option value="evidence">Evidence</option>
                <option value="milestone">Milestones & Planning</option>
                <option value="meeting">Meetings & Attendance</option>
                <option value="final_submission">Final Submission</option>
              </Select>
            </div>
          </div>

          {loading && items.length === 0 ? (
            <LoadingState label="Loading notifications..." />
          ) : error ? (
            <ErrorState message={error} onRetry={() => void loadPage(1, false)} />
          ) : items.length === 0 ? (
            <EmptyState
              title="No activity alerts"
              description={
                filter === 'unread'
                  ? 'Everything is caught up. Switch to All to see previous updates.'
                  : 'Notifications will appear here as academic events occur.'
              }
            />
          ) : (
            <div className="space-y-6">
              {(['Today', 'Yesterday', 'Earlier'] as const).map((group) => {
                const list = grouped[group];
                if (list.length === 0) return null;
                return (
                  <section key={group} className="space-y-2.5">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">{group}</h2>
                    <Card className="divide-y divide-[var(--border-subtle)] p-0">
                      {list.map((item) => {
                        const priority = PRIORITY_META[item.priority] ?? PRIORITY_META.normal;
                        return (
                          <div
                            key={item.id}
                            className={`flex flex-wrap items-start justify-between gap-3 p-4 transition-colors ${
                              !item.readAt ? 'bg-[var(--bg-canvas)]/70' : ''
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => void handleMarkRead(item, true)}
                              className="flex min-w-0 flex-1 items-start gap-3 text-left"
                            >
                              <div className="mt-0.5 rounded-xl bg-[var(--accent-soft)] p-2">
                                <NotificationEventIcon eventType={item.eventType} />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-display text-sm font-semibold text-[var(--ink)]">
                                    {item.title}
                                  </span>
                                  {!item.readAt && <span className="h-2 w-2 rounded-full bg-[var(--accent-primary)]" />}
                                  <Badge tone={priority.tone}>{priority.label}</Badge>
                                  <Badge tone="neutral">{CATEGORY_LABELS[item.category] ?? item.category}</Badge>
                                </div>
                                <p className="mt-1 text-sm text-[var(--text-muted)]">{item.message}</p>
                                <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                                  {formatRelativeTime(item.createdAt)}
                                </p>
                              </div>
                            </button>

                            {!item.readAt && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={busy}
                                onClick={() => void handleMarkRead(item, false)}
                              >
                                Mark read
                              </Button>
                            )}
                          </div>
                        );
                      })}
                    </Card>
                  </section>
                );
              })}

              {hasNext && (
                <div className="flex justify-center">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={loading}
                    onClick={() => void loadPage(page + 1, true)}
                  >
                    Load more
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <Modal
        open={composerOpen}
        onClose={() => !composerSubmitting && setComposerOpen(false)}
        title="Send Communication"
        description="Deliver targeted announcements, task instructions, or document requests."
      >
        <form className="space-y-4" onSubmit={handleSendBroadcast}>
          {composerError && <Notice tone="error">{composerError}</Notice>}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Message Category" required>
              <Select
                value={formCategory}
                onChange={(e) => {
                  const next = e.target.value as CommunicationCategory;
                  setFormCategory(next);
                  if (next === 'important_announcement') setFormImportant(true);
                  if (next === 'document_request') setFormRequireUpload(true);
                }}
              >
                <option value="general_announcement">General Announcement</option>
                <option value="important_announcement">Important Announcement</option>
                <option value="task_instruction">Task Instruction</option>
                <option value="document_request">Document Request</option>
                <option value="institutional_message">Institutional Message</option>
              </Select>
            </Field>

            <Field label="Target Audience" required>
              <Select
                value={formScope}
                onChange={(e) => setFormScope(e.target.value as CommunicationTargetScope)}
              >
                {role === 'admin' ? (
                  <>
                    <option value="all_students">All Students</option>
                    <option value="all_mentors">All Mentors</option>
                    <option value="academic_session">Specific Academic Session</option>
                    <option value="department">Specific Department</option>
                    <option value="division">Specific Division</option>
                    <option value="teams">Specific Teams</option>
                    <option value="selected_students">Selected Students</option>
                  </>
                ) : (
                  <>
                    <option value="assigned_students">All My Assigned Students</option>
                    <option value="assigned_teams">My Assigned Teams</option>
                    <option value="selected_students">Selected Eligible Students</option>
                  </>
                )}
              </Select>
            </Field>
          </div>

          {formScope === 'academic_session' && (
            <Field label="Academic Session" required>
              <Select value={formSessionId} onChange={(e) => setFormSessionId(e.target.value)}>
                {(commWorkspace?.audienceOptions?.sessions ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} ({s.code})
                  </option>
                ))}
              </Select>
            </Field>
          )}

          {(formScope === 'department' || formScope === 'division') && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Department" required={formScope === 'department'}>
                <Select value={formDepartment} onChange={(e) => setFormDepartment(e.target.value)}>
                  <option value="">All Departments</option>
                  {(commWorkspace?.audienceOptions?.departments ?? []).map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </Select>
              </Field>
              {formScope === 'division' && (
                <Field label="Division" required>
                  <Select value={formDivision} onChange={(e) => setFormDivision(e.target.value)}>
                    {(commWorkspace?.audienceOptions?.divisions ?? []).map((div) => (
                      <option key={div} value={div}>
                        Division {div}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
            </div>
          )}

          {(formScope === 'teams' || formScope === 'assigned_teams') && (
            <Field label="Select Teams" required>
              <div className="max-h-36 space-y-1.5 overflow-y-auto rounded-xl border border-[var(--border-subtle)] p-2.5">
                {(commWorkspace?.audienceOptions?.teams ?? []).map((t) => {
                  const checked = formTeamIds.includes(t.id);
                  return (
                    <label key={t.id} className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ink)]">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setFormTeamIds((prev) =>
                            e.target.checked ? [...prev, t.id] : prev.filter((id) => id !== t.id),
                          )
                        }
                      />
                      <span>
                        {t.groupNumber ? `${t.groupNumber} — ` : ''}
                        {t.name} ({t.sessionLabel})
                      </span>
                    </label>
                  );
                })}
              </div>
            </Field>
          )}

          {formScope === 'selected_students' && (
            <Field label="Select Students" required>
              <div className="space-y-2">
                <SearchField
                  placeholder="Search student by name, enrollment, or department"
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                />
                <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-xl border border-[var(--border-subtle)] p-2.5">
                  {filteredStudents.map((s) => {
                    const checked = formStudentIds.includes(s.id);
                    return (
                      <label key={s.id} className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ink)]">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setFormStudentIds((prev) =>
                              e.target.checked ? [...prev, s.id] : prev.filter((id) => id !== s.id),
                            )
                          }
                        />
                        <span>
                          {s.fullName}
                          {s.enrollmentNumber ? ` (${s.enrollmentNumber})` : ''}
                          {s.department ? ` · ${s.department}${s.division ? `-${s.division}` : ''}` : ''}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </Field>
          )}

          <Field label="Title" required>
            <Input
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              placeholder="e.g., Mid-term synopsis submission"
              maxLength={140}
            />
          </Field>

          <Field label="Message" required>
            <Textarea
              rows={3}
              value={formMessage}
              onChange={(e) => setFormMessage(e.target.value)}
              placeholder="Clear instructions or announcement details..."
              maxLength={2000}
            />
          </Field>

          <Field label="Attachment or Reference Link (optional)">
            <Input
              value={formLink}
              onChange={(e) => setFormLink(e.target.value)}
              placeholder="https://... or /student/work"
            />
          </Field>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--ink)]">
              <input
                type="checkbox"
                checked={formImportant}
                onChange={(e) => setFormImportant(e.target.checked)}
              />
              Mark as Important (triggers email if configured)
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--ink)]">
              <input
                type="checkbox"
                checked={formRequireAck}
                onChange={(e) => setFormRequireAck(e.target.checked)}
              />
              Require student acknowledgement
            </label>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--ink)]">
            <input
              type="checkbox"
              checked={formRequireUpload}
              onChange={(e) => setFormRequireUpload(e.target.checked)}
            />
            Request document upload(s) from recipients
          </label>

          {(formRequireUpload || formCategory === 'document_request' || formInstructions || formDeadline) && (
            <div className="grid gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 sm:grid-cols-2">
              <Field label="Submission Instructions (optional)">
                <Input
                  value={formInstructions}
                  onChange={(e) => setFormInstructions(e.target.value)}
                  placeholder="PDF or DOCX format"
                />
              </Field>
              <Field label="Submission Deadline (optional)">
                <Input
                  type="datetime-local"
                  value={formDeadline}
                  onChange={(e) => setFormDeadline(e.target.value)}
                />
              </Field>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              disabled={composerSubmitting}
              onClick={() => setComposerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={composerSubmitting}>
              {composerSubmitting ? 'Sending...' : 'Send Message'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
