import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, Crown, Mail, ShieldCheck, UsersRound } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { NotificationItem } from '../../../packages/contracts';
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState } from '../components/ui';
import { useNotifications } from '../features/notifications/NotificationContext';
import { api, messageFor } from '../services/api';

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
    [filter],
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
            disabled={busy || unreadCount === 0}
            onClick={() => void handleMarkAll()}
          >
            <CheckCheck size={15} aria-hidden />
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
        <Card className="divide-y divide-[var(--border-warm)] p-0">
          {items.map((item) => (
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
                  </div>
                  <p className="text-sm text-[var(--text-muted)]">{item.message}</p>
                  <p className="text-xs text-[var(--text-muted)]">
                    {formatRelativeTime(item.createdAt)} · {new Date(item.createdAt).toLocaleString()}
                  </p>
                </div>
              </button>

              {!item.readAt && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleMarkRead(item, false)}
                >
                  Mark read
                </Button>
              )}
            </div>
          ))}
        </Card>
      )}

      {hasNext && (
        <div className="flex justify-center">
          <Button variant="secondary" size="sm" disabled={loading} onClick={() => void loadPage(page + 1, true)}>
            {loading ? 'Loading...' : 'Load more'}
          </Button>
        </div>
      )}
    </div>
  );
}
