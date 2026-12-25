import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CalendarDays,
  CheckCheck,
  ClipboardList,
  Crown,
  FileCheck2,
  FileText,
  Flag,
  FolderOpen,
  GraduationCap,
  Inbox,
  Mail,
  ShieldCheck,
  UsersRound,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { NotificationCategory, NotificationItem, NotificationPriority } from '../../../packages/contracts';
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState, Select, cn } from '../components/ui';
import { useNotifications } from '../features/notifications/NotificationContext';
import { api, messageFor } from '../services/api';

export const CATEGORY_LABELS: Record<NotificationCategory, string> = {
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

export function NotificationCategoryIcon({
  category,
  className,
  size = 17,
}: {
  category?: NotificationCategory;
  className?: string;
  size?: number;
}) {
  const cls = cn('text-[var(--accent-text)]', className);
  switch (category) {
    case 'team':
      return <UsersRound size={size} className={cls} aria-hidden />;
    case 'project':
      return <FolderOpen size={size} className={cls} aria-hidden />;
    case 'task':
      return <ClipboardList size={size} className={cls} aria-hidden />;
    case 'evidence':
      return <FileText size={size} className={cls} aria-hidden />;
    case 'milestone':
      return <Flag size={size} className={cls} aria-hidden />;
    case 'meeting':
      return <CalendarDays size={size} className={cls} aria-hidden />;
    case 'final_submission':
      return <FileCheck2 size={size} className={cls} aria-hidden />;
    case 'student_requests':
      return <Inbox size={size} className={cls} aria-hidden />;
    case 'account':
      return <ShieldCheck size={size} className={cls} aria-hidden />;
    case 'academic_updates':
      return <GraduationCap size={size} className={cls} aria-hidden />;
    default:
      return <Bell size={size} className={cls} aria-hidden />;
  }
}

export function NotificationEventIcon({
  eventType,
  category,
}: {
  eventType: string;
  category?: NotificationCategory;
}) {
  if (eventType.includes('LEADER')) return <Crown size={17} className="text-[var(--accent-text)]" aria-hidden />;
  if (eventType.includes('INVITATION')) return <Mail size={17} className="text-[var(--accent-text)]" aria-hidden />;
  return <NotificationCategoryIcon category={category} size={17} />;
}

export function NotificationsPage() {
  const navigate = useNavigate();
  const { markRead, markAllRead, refreshUnread } = useNotifications();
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
    void loadPage(1, false, controller.signal);
    return () => controller.abort();
  }, [loadPage]);

  async function handleMarkRead(item: NotificationItem, shouldNavigate = false) {
    if (!item.readAt) {
      setBusy(true);
      try {
        await markRead(item.id);
        setItems((prev) => {
          const updated = prev.map((n) => (n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n));
          return filter === 'unread' ? updated.filter((n) => !n.readAt) : updated;
        });
        setUnreadCount((c) => Math.max(0, c - 1));
      } finally {
        setBusy(false);
      }
    }
    if (shouldNavigate && item.href) {
      navigate(item.href);
    }
  }

  async function handleMarkAll() {
    setBusy(true);
    try {
      await markAllRead();
      await loadPage(1, false);
      await refreshUnread();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header & Filter Bar */}
      <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-center gap-3.5">
          <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] bg-[var(--accent-soft)] text-[var(--accent-text)] shadow-sm">
            <Bell size={20} aria-hidden />
          </span>
          <div>
            <h1 className="font-display text-2xl font-bold leading-tight text-[var(--text-ink)]">Notifications</h1>
            <p className="mt-0.5 text-sm text-[var(--text-muted)]">
              <span className="font-semibold text-[var(--accent-text)] tabular-nums">{unreadCount} unread</span> ·{' '}
              <span className="tabular-nums">{total}</span> {filter === 'unread' ? 'unread' : 'total'} notifications
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Filter by notification category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="h-9 w-auto min-w-[10rem] text-xs font-medium"
          >
            <option value="">All categories</option>
            <option value="team">Team</option>
            <option value="project">Project</option>
            <option value="student_requests">Student Requests</option>
            <option value="account">Account</option>
            <option value="academic_updates">Academic Updates</option>
          </Select>

          <div
            role="group"
            aria-label="Read status filter"
            className="inline-flex items-center gap-1 rounded-[12px] border border-[var(--border-warm)] bg-[var(--bg-raised)] p-1"
          >
            <Button
              variant={filter === 'all' ? 'primary' : 'ghost'}
              size="sm"
              className="min-h-[1.875rem] px-3 py-1 text-xs"
              onClick={() => setFilter('all')}
            >
              All
            </Button>
            <Button
              variant={filter === 'unread' ? 'primary' : 'ghost'}
              size="sm"
              className="min-h-[1.875rem] px-3 py-1 text-xs"
              onClick={() => setFilter('unread')}
            >
              Unread
            </Button>
          </div>

          <Button
            variant="secondary"
            size="sm"
            loading={busy}
            disabled={unreadCount === 0}
            onClick={() => void handleMarkAll()}
          >
            {!busy && <CheckCheck size={15} aria-hidden />}
            Mark all as read
          </Button>
        </div>
      </Card>

      {error ? (
        <ErrorState message={error} onRetry={() => void loadPage(1, false)} />
      ) : loading && items.length === 0 ? (
        <LoadingState label="Loading notifications..." />
      ) : items.length === 0 ? (
        <EmptyState
          title={filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}
          description="Updates about your team invitations, role assignments, and academic records will appear here."
        />
      ) : (
        <div className="space-y-6">
          {(['Today', 'Yesterday', 'Earlier'] as const).map((groupLabel) => {
            const groupItems = items.filter((item) => getDateGroupLabel(item.createdAt) === groupLabel);
            if (groupItems.length === 0) return null;
            return (
              <section key={groupLabel} className="space-y-3">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--text-muted)]">
                    {groupLabel}
                  </h2>
                  <span className="h-px flex-1 bg-[var(--border-warm)]" aria-hidden="true" />
                  <span className="text-xs font-medium text-[var(--text-muted)] tabular-nums">
                    {groupItems.length}
                  </span>
                </div>

                <div className="stagger-grid space-y-3">
                  {groupItems.map((item) => {
                    const pMeta = PRIORITY_META[item.priority ?? 'normal'];
                    const isUnread = !item.readAt;
                    return (
                      <Card
                        key={item.id}
                        className={cn(
                          'card-interactive flex flex-wrap items-start justify-between gap-4 border p-4 sm:p-5',
                          isUnread
                            ? 'border-l-4 border-l-[var(--accent-primary)] border-[var(--accent-border)] bg-[var(--accent-soft)]/55'
                            : 'bg-[var(--card-glass-bg)]',
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => void handleMarkRead(item, true)}
                          className="group flex min-w-0 flex-1 items-start gap-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-canvas)] rounded-lg"
                        >
                          <span
                            className={cn(
                              'mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border transition-transform duration-150 group-hover:scale-105',
                              isUnread
                                ? 'border-[var(--accent-border)] bg-[var(--bg-surface)] shadow-sm'
                                : 'border-[var(--border-warm)] bg-[var(--bg-raised)]',
                            )}
                          >
                            <NotificationEventIcon eventType={item.eventType} category={item.category} />
                          </span>

                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <span
                                  className={cn(
                                    'text-sm sm:text-[15px] text-[var(--text-ink)]',
                                    isUnread ? 'font-bold' : 'font-semibold',
                                  )}
                                >
                                  {item.title}
                                </span>
                                {isUnread && (
                                  <span
                                    aria-hidden="true"
                                    className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent-primary)]"
                                  />
                                )}
                              </div>
                              <span className="shrink-0 text-xs font-medium text-[var(--text-muted)] tabular-nums">
                                {formatRelativeTime(item.createdAt)}
                              </span>
                            </div>

                            <p className="text-sm leading-relaxed text-[var(--text-muted)]">{item.message}</p>

                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              {isUnread && <Badge tone="accent">Unread</Badge>}
                              <Badge tone="neutral">{CATEGORY_LABELS[item.category ?? 'team']}</Badge>
                              {item.priority !== 'normal' && <Badge tone={pMeta.tone}>{pMeta.label}</Badge>}
                              <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                                {new Date(item.createdAt).toLocaleString()}
                              </span>
                            </div>
                          </div>
                        </button>

                        {isUnread && (
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={busy}
                            onClick={() => void handleMarkRead(item, false)}
                          >
                            Mark read
                          </Button>
                        )}
                      </Card>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {hasNext && (
        <div className="flex justify-center">
          <Button variant="secondary" size="sm" loading={loading} onClick={() => void loadPage(page + 1, true)}>
            {loading ? 'Loading...' : 'Load more'}
          </Button>
        </div>
      )}
    </div>
  );
}
