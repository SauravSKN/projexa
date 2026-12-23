import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, Crown, Mail, ShieldCheck, UsersRound } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { NotificationCategory, NotificationItem, NotificationPriority } from '../../../packages/contracts';
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState, Select } from '../components/ui';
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[var(--text-ink)]">Notifications</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            {unreadCount} unread · {total} {filter === 'unread' ? 'unread' : 'total'} notifications
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Filter by notification category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="h-8 w-auto text-xs"
          >
            <option value="">All categories</option>
            <option value="team">Team</option>
            <option value="project">Project</option>
            <option value="student_requests">Student Requests</option>
            <option value="account">Account</option>
            <option value="academic_updates">Academic Updates</option>
          </Select>
          <Button
            variant={filter === 'all' ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setFilter('all')}
          >
            All
          </Button>
          <Button
            variant={filter === 'unread' ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setFilter('unread')}
          >
            Unread
          </Button>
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
      </div>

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
        <div className="space-y-4">
          {(['Today', 'Yesterday', 'Earlier'] as const).map((groupLabel) => {
            const groupItems = items.filter((item) => getDateGroupLabel(item.createdAt) === groupLabel);
            if (groupItems.length === 0) return null;
            return (
              <div key={groupLabel} className="space-y-2">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  {groupLabel}
                </h2>
                <Card className="divide-y divide-[var(--border-warm)] p-0">
                  {groupItems.map((item) => {
                    const pMeta = PRIORITY_META[item.priority ?? 'normal'];
                    return (
                      <div
                        key={item.id}
                        className={`flex flex-wrap items-start justify-between gap-3 p-4 ${
                          !item.readAt ? 'bg-[var(--bg-cream)]/30' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => void handleMarkRead(item, true)}
                          className="flex min-w-0 flex-1 items-start gap-3 text-left"
                        >
                          <span className="mt-0.5 rounded-lg bg-[var(--bg-subtle)] p-2">
                            <NotificationEventIcon eventType={item.eventType} />
                          </span>
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-[var(--text-ink)]">{item.title}</span>
                              {!item.readAt && <Badge tone="accent">Unread</Badge>}
                              <Badge tone="neutral">{CATEGORY_LABELS[item.category ?? 'team']}</Badge>
                              {item.priority !== 'normal' && <Badge tone={pMeta.tone}>{pMeta.label}</Badge>}
                            </div>
                            <p className="text-sm text-[var(--text-muted)]">{item.message}</p>
                            <p className="text-xs text-[var(--text-muted)]">
                              {formatRelativeTime(item.createdAt)} · {new Date(item.createdAt).toLocaleString()}
                            </p>
                          </div>
                        </button>

                        {!item.readAt && (
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={busy}
                            onClick={() => void handleMarkRead(item, false)}
                          >
                            Mark read
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </Card>
              </div>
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
