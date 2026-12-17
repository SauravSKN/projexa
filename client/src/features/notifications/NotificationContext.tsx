import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { NotificationItem } from '../../../../packages/contracts';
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

export function NotificationProvider({ children }: { children: ReactNode }) {
  const { current } = useSession();
  const enabled = current.state === 'ready' && !current.user.mustChangePassword;

  const [unreadCount, setUnreadCount] = useState(0);
  const [recent, setRecent] = useState<NotificationItem[]>([]);
  const [panelLoading, setPanelLoading] = useState(false);
  const [panelError, setPanelError] = useState('');

  const refreshUnread = useCallback(async () => {
    if (!enabled) return;
    try {
      const res = await api.getUnreadNotificationCount();
      setUnreadCount(res.count);
    } catch {
      /* ignore background poll failure */
    }
  }, [enabled]);

  const loadPanel = useCallback(async () => {
    if (!enabled) return;
    setPanelLoading(true);
    setPanelError('');
    try {
      const res = await api.getNotifications(new URLSearchParams({ page: '1', pageSize: '8' }));
      setRecent(res.items);
      setUnreadCount(res.unreadCount);
    } catch (err) {
      setPanelError(messageFor(err));
    } finally {
      setPanelLoading(false);
    }
  }, [enabled]);

  const markRead = useCallback(async (id: string) => {
    const res = await api.markNotificationRead(id);
    setRecent((prev) => prev.map((item) => (item.id === id ? { ...item, readAt: res.readAt } : item)));
    await refreshUnread();
  }, [refreshUnread]);

  const markAllRead = useCallback(async () => {
    await api.markAllNotificationsRead();
    const nowIso = new Date().toISOString();
    setRecent((prev) => prev.map((item) => ({ ...item, readAt: item.readAt ?? nowIso })));
    setUnreadCount(0);
  }, []);

  useEffect(() => {
    if (!enabled) {
      setUnreadCount(0);
      setRecent([]);
      return;
    }
    void refreshUnread();
    const timer = window.setInterval(() => void refreshUnread(), POLL_INTERVAL_MS);
    const onFocus = () => void refreshUnread();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [enabled, refreshUnread]);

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
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const ctx = useContext(NotificationContext);
  if (!ctx) throw new Error('useNotifications must be used inside NotificationProvider');
  return ctx;
}
