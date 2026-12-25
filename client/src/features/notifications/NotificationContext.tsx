import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Bell, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { NotificationItem } from '../../../../packages/contracts';
import { cn, prefersReducedMotion } from '../../components/ui';
import { useSession } from '../auth/session';
import { api, messageFor } from '../../services/api';

interface NotificationContextValue {
  unreadCount: number;
  recent: NotificationItem[];
  panelLoading: boolean;
  panelError: string;
  loadPanel: () => Promise<void>;
  refreshUnread: () => Promise<void>;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);
const POLL_INTERVAL_MS = 20_000;
const TOAST_DURATION_MS = 6_000;
const TOAST_EXIT_MS = 200;

export function NotificationProvider({ children }: { children: ReactNode }) {
  const { current } = useSession();
  const navigate = useNavigate();
  const enabled = current.state === 'ready' && !current.user.mustChangePassword;
  const activeUserId = current.state === 'ready' ? current.user.id : null;

  const [unreadCount, setUnreadCount] = useState(0);
  const [recent, setRecent] = useState<NotificationItem[]>([]);
  const [panelLoading, setPanelLoading] = useState(false);
  const [panelError, setPanelError] = useState('');
  const [toastItem, setToastItem] = useState<NotificationItem | null>(null);
  const [toastClosing, setToastClosing] = useState(false);

  const initializedUserRef = useRef<string | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const toastTimerRef = useRef<number | null>(null);
  const toastExitTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    if (toastExitTimerRef.current !== null) {
      window.clearTimeout(toastExitTimerRef.current);
      toastExitTimerRef.current = null;
    }
  }, []);

  const dismissToast = useCallback(
    (immediate = false) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      if (immediate || prefersReducedMotion()) {
        if (toastExitTimerRef.current !== null) {
          window.clearTimeout(toastExitTimerRef.current);
          toastExitTimerRef.current = null;
        }
        setToastClosing(false);
        setToastItem(null);
        return;
      }
      setToastClosing(true);
      if (toastExitTimerRef.current !== null) {
        window.clearTimeout(toastExitTimerRef.current);
      }
      toastExitTimerRef.current = window.setTimeout(() => {
        setToastItem(null);
        setToastClosing(false);
        toastExitTimerRef.current = null;
      }, TOAST_EXIT_MS);
    },
    [],
  );

  const showToast = useCallback(
    (item: NotificationItem) => {
      clearTimers();
      setToastClosing(false);
      setToastItem(item);
      toastTimerRef.current = window.setTimeout(() => {
        dismissToast(false);
      }, TOAST_DURATION_MS);
    },
    [clearTimers, dismissToast],
  );

  const refreshUnread = useCallback(async () => {
    if (!enabled || !activeUserId) return;
    try {
      const res = await api.getUnreadNotificationCount();
      setUnreadCount(res.count);

      // Baseline seed on initial session load so historical unread items do not replay as toasts
      if (initializedUserRef.current !== activeUserId) {
        const baseline = await api.getNotifications(new URLSearchParams({ page: '1', pageSize: '20', unread: 'true' }));
        seenIdsRef.current = new Set(baseline.items.map((i) => i.id));
        initializedUserRef.current = activeUserId;
        return;
      }

      if (res.count > 0) {
        const latest = await api.getNotifications(new URLSearchParams({ page: '1', pageSize: '5', unread: 'true' }));
        const unseen = latest.items.filter((i) => !seenIdsRef.current.has(i.id));
        for (const item of latest.items) {
          seenIdsRef.current.add(item.id);
        }
        if (unseen.length > 0) {
          showToast(unseen[0]);
        }
      }
    } catch {
      /* ignore background poll failure */
    }
  }, [enabled, activeUserId, showToast]);

  const loadPanel = useCallback(async () => {
    if (!enabled) return;
    setPanelLoading(true);
    setPanelError('');
    try {
      const res = await api.getNotifications(new URLSearchParams({ page: '1', pageSize: '8' }));
      setRecent(res.items);
      setUnreadCount(res.unreadCount);
      for (const item of res.items) {
        seenIdsRef.current.add(item.id);
      }
    } catch (err) {
      setPanelError(messageFor(err));
    } finally {
      setPanelLoading(false);
    }
  }, [enabled]);

  const markRead = useCallback(
    async (id: string) => {
      const res = await api.markNotificationRead(id);
      setRecent((prev) => prev.map((item) => (item.id === id ? { ...item, readAt: res.readAt } : item)));
      await refreshUnread();
    },
    [refreshUnread],
  );

  const markAllRead = useCallback(async () => {
    await api.markAllNotificationsRead();
    const nowIso = new Date().toISOString();
    setRecent((prev) => prev.map((item) => ({ ...item, readAt: item.readAt ?? nowIso })));
    setUnreadCount(0);
  }, []);

  useEffect(() => {
    if (!enabled || !activeUserId) {
      setUnreadCount(0);
      setRecent([]);
      initializedUserRef.current = null;
      seenIdsRef.current.clear();
      dismissToast(true);
      return;
    }
    if (initializedUserRef.current && initializedUserRef.current !== activeUserId) {
      initializedUserRef.current = null;
      seenIdsRef.current.clear();
      dismissToast(true);
    }
    void refreshUnread();
    const timer = window.setInterval(() => void refreshUnread(), POLL_INTERVAL_MS);
    const onFocus = () => void refreshUnread();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [enabled, activeUserId, refreshUnread, dismissToast]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  return (
    <NotificationContext.Provider
      value={{
        unreadCount,
        recent,
        panelLoading,
        panelError,
        loadPanel,
        refreshUnread,
        markRead,
        markAllRead,
      }}
    >
      {children}

      {toastItem && (
        <div
          key={toastItem.id}
          role="status"
          aria-live="polite"
          style={{ background: 'var(--card-glass-bg-strong)' }}
          className={cn(
            'fixed right-4 top-16 z-50 w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-[var(--card-glass-border)] p-3.5 shadow-[var(--shadow-dropdown)] backdrop-blur-xl sm:bottom-4 sm:top-auto',
            toastClosing ? 'toast-out pointer-events-none' : 'toast-in',
          )}
        >
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 rounded-lg bg-[var(--accent-soft)] p-1.5 text-[var(--accent-text)]">
              <Bell size={15} aria-hidden />
            </span>
            <button
              type="button"
              onClick={() => {
                const target = toastItem.href || '/notifications';
                dismissToast();
                navigate(target);
              }}
              className="min-w-0 flex-1 text-left"
            >
              <p className="truncate text-xs font-semibold text-[var(--text-ink)]">{toastItem.title}</p>
              <p className="mt-0.5 line-clamp-2 text-xs text-[var(--text-muted)]">{toastItem.message}</p>
            </button>
            <button
              type="button"
              aria-label="Dismiss notification toast"
              onClick={() => dismissToast()}
              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]"
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        </div>
      )}
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const ctx = useContext(NotificationContext);
  if (!ctx) throw new Error('useNotifications must be used inside NotificationProvider');
  return ctx;
}
