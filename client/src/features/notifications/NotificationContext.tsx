import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  Bell,
  CalendarDays,
  ClipboardList,
  FileCheck2,
  FileText,
  Flag,
  FolderOpen,
  GraduationCap,
  Inbox,
  ShieldCheck,
  UsersRound,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { NotificationCategory, NotificationItem } from '../../../../packages/contracts';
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

interface ToastEntry {
  item: NotificationItem;
  closing: boolean;
  paused: boolean;
  isPinned: boolean;
  remainingMs: number;
  startedAt: number | null;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);
const POLL_INTERVAL_MS = 20_000;
const TOAST_DURATION_MS = 6_000;
const TOAST_EXIT_MS = 200;
const MAX_TOASTS = 3;

function formatPopupTime(iso: string): string {
  const diffMs = Date.now() - Date.parse(iso);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(iso).toLocaleDateString();
}

function PopupCategoryIcon({ category }: { category?: NotificationCategory }) {
  const cls = 'text-[#DDD6FE]';
  switch (category) {
    case 'team':
      return <UsersRound size={17} className={cls} aria-hidden />;
    case 'project':
      return <FolderOpen size={17} className={cls} aria-hidden />;
    case 'task':
      return <ClipboardList size={17} className={cls} aria-hidden />;
    case 'evidence':
      return <FileText size={17} className={cls} aria-hidden />;
    case 'milestone':
      return <Flag size={17} className={cls} aria-hidden />;
    case 'meeting':
      return <CalendarDays size={17} className={cls} aria-hidden />;
    case 'final_submission':
      return <FileCheck2 size={17} className={cls} aria-hidden />;
    case 'student_requests':
      return <Inbox size={17} className={cls} aria-hidden />;
    case 'account':
      return <ShieldCheck size={17} className={cls} aria-hidden />;
    case 'academic_updates':
      return <GraduationCap size={17} className={cls} aria-hidden />;
    default:
      return <Bell size={17} className={cls} aria-hidden />;
  }
}

export function NotificationProvider({ children }: { children: ReactNode }) {
  const { current } = useSession();
  const navigate = useNavigate();
  const enabled = current.state === 'ready' && !current.user.mustChangePassword;
  const activeUserId = current.state === 'ready' ? current.user.id : null;

  const [unreadCount, setUnreadCount] = useState(0);
  const [recent, setRecent] = useState<NotificationItem[]>([]);
  const [panelLoading, setPanelLoading] = useState(false);
  const [panelError, setPanelError] = useState('');
  const [toasts, setToasts] = useState<ToastEntry[]>([]);

  const initializedUserRef = useRef<string | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const timersRef = useRef<Map<string, number>>(new Map());
  const exitTimersRef = useRef<Map<string, number>>(new Map());

  const clearItemTimers = useCallback((id: string) => {
    const t = timersRef.current.get(id);
    if (t !== undefined) {
      window.clearTimeout(t);
      timersRef.current.delete(id);
    }
    const e = exitTimersRef.current.get(id);
    if (e !== undefined) {
      window.clearTimeout(e);
      exitTimersRef.current.delete(id);
    }
  }, []);

  const clearAllTimers = useCallback(() => {
    for (const t of timersRef.current.values()) window.clearTimeout(t);
    for (const e of exitTimersRef.current.values()) window.clearTimeout(e);
    timersRef.current.clear();
    exitTimersRef.current.clear();
  }, []);

  const dismissToast = useCallback(
    (id: string, immediate = false) => {
      const t = timersRef.current.get(id);
      if (t !== undefined) {
        window.clearTimeout(t);
        timersRef.current.delete(id);
      }
      if (immediate || prefersReducedMotion()) {
        const e = exitTimersRef.current.get(id);
        if (e !== undefined) {
          window.clearTimeout(e);
          exitTimersRef.current.delete(id);
        }
        setToasts((prev) => prev.filter((entry) => entry.item.id !== id));
        return;
      }
      setToasts((prev) =>
        prev.map((entry) => (entry.item.id === id ? { ...entry, closing: true } : entry)),
      );
      if (!exitTimersRef.current.has(id)) {
        const exitTimer = window.setTimeout(() => {
          exitTimersRef.current.delete(id);
          setToasts((prev) => prev.filter((entry) => entry.item.id !== id));
        }, TOAST_EXIT_MS);
        exitTimersRef.current.set(id, exitTimer);
      }
    },
    [],
  );

  const scheduleAutoClose = useCallback(
    (id: string, durationMs: number) => {
      const existing = timersRef.current.get(id);
      if (existing !== undefined) window.clearTimeout(existing);
      const timer = window.setTimeout(() => {
        timersRef.current.delete(id);
        dismissToast(id, false);
      }, Math.max(0, durationMs));
      timersRef.current.set(id, timer);
    },
    [dismissToast],
  );

  const enqueueToasts = useCallback(
    (incoming: NotificationItem[]) => {
      if (incoming.length === 0) return;
      const now = Date.now();
      const newEntries: ToastEntry[] = incoming.slice(0, MAX_TOASTS).map((item) => {
        const isPinned = item.priority === 'important' || item.priority === 'urgent';
        return {
          item,
          closing: false,
          paused: false,
          isPinned,
          remainingMs: TOAST_DURATION_MS,
          startedAt: isPinned ? null : now,
        };
      });

      setToasts((prev) => {
        const existingIds = new Set(prev.map((e) => e.item.id));
        const unique = newEntries.filter((e) => !existingIds.has(e.item.id));
        if (unique.length === 0) return prev;
        const combined = [...unique, ...prev];
        const kept = combined.slice(0, MAX_TOASTS);
        const dropped = combined.slice(MAX_TOASTS);
        for (const d of dropped) clearItemTimers(d.item.id);
        for (const entry of unique) {
          if (!entry.isPinned && kept.some((k) => k.item.id === entry.item.id)) {
            scheduleAutoClose(entry.item.id, TOAST_DURATION_MS);
          }
        }
        return kept;
      });
    },
    [clearItemTimers, scheduleAutoClose],
  );

  const pauseToast = useCallback((id: string) => {
    const t = timersRef.current.get(id);
    if (t !== undefined) {
      window.clearTimeout(t);
      timersRef.current.delete(id);
    }
    const now = Date.now();
    setToasts((prev) =>
      prev.map((entry) => {
        if (entry.item.id !== id || entry.isPinned || entry.paused || entry.closing) return entry;
        const elapsed = entry.startedAt !== null ? now - entry.startedAt : 0;
        return {
          ...entry,
          paused: true,
          remainingMs: Math.max(0, entry.remainingMs - elapsed),
          startedAt: null,
        };
      }),
    );
  }, []);

  const resumeToast = useCallback(
    (id: string) => {
      const now = Date.now();
      let scheduleFor: number | null = null;
      setToasts((prev) =>
        prev.map((entry) => {
          if (entry.item.id !== id || entry.isPinned || !entry.paused || entry.closing) return entry;
          scheduleFor = entry.remainingMs;
          return {
            ...entry,
            paused: false,
            startedAt: now,
          };
        }),
      );
      if (scheduleFor !== null) {
        scheduleAutoClose(id, scheduleFor);
      }
    },
    [scheduleAutoClose],
  );

  const refreshUnread = useCallback(async () => {
    if (!enabled || !activeUserId) return;
    try {
      const res = await api.getUnreadNotificationCount();
      setUnreadCount(res.count);

      // Baseline seed on initial load so historical unread items never replay as popups
      if (initializedUserRef.current !== activeUserId) {
        const baseline = await api.getNotifications(
          new URLSearchParams({ page: '1', pageSize: '50', unread: 'true' }),
        );
        seenIdsRef.current = new Set(baseline.items.map((i) => i.id));
        initializedUserRef.current = activeUserId;
        return;
      }

      if (res.count > 0) {
        const latest = await api.getNotifications(
          new URLSearchParams({ page: '1', pageSize: '5', unread: 'true' }),
        );
        const unseen = latest.items.filter((i) => !seenIdsRef.current.has(i.id));
        for (const item of latest.items) {
          seenIdsRef.current.add(item.id);
        }
        if (unseen.length > 0) {
          enqueueToasts(unseen);
        }
      }
    } catch {
      /* ignore background poll failure */
    }
  }, [enabled, activeUserId, enqueueToasts]);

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
      clearAllTimers();
      setToasts([]);
      return;
    }
    if (initializedUserRef.current && initializedUserRef.current !== activeUserId) {
      initializedUserRef.current = null;
      seenIdsRef.current.clear();
      clearAllTimers();
      setToasts([]);
    }
    void refreshUnread();
    const timer = window.setInterval(() => void refreshUnread(), POLL_INTERVAL_MS);
    const onFocus = () => void refreshUnread();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [enabled, activeUserId, refreshUnread, clearAllTimers]);

  useEffect(() => () => clearAllTimers(), [clearAllTimers]);

  const userRole = current.state === 'ready' ? current.user.role : 'student';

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

      {toasts.length > 0 && (
        <div
          aria-live="polite"
          aria-atomic="false"
          className="pointer-events-none fixed bottom-4 left-4 right-4 z-[60] flex flex-col gap-2.5 sm:bottom-auto sm:left-auto sm:right-5 sm:top-20 sm:w-[23rem]"
        >
          {toasts.map(({ item, closing, paused, isPinned }) => (
            <div
              key={item.id}
              role="status"
              onMouseEnter={() => pauseToast(item.id)}
              onMouseLeave={() => resumeToast(item.id)}
              onFocus={() => pauseToast(item.id)}
              onBlur={() => resumeToast(item.id)}
              style={{ background: 'var(--notif-popup-bg)' }}
              className={cn(
                'pointer-events-auto relative overflow-hidden rounded-2xl border border-white/15 p-4 text-[#EDEBFA] shadow-[0_20px_48px_rgba(15,14,26,0.48)] backdrop-blur-xl',
                closing ? 'toast-out pointer-events-none' : 'toast-in',
              )}
            >
              <div className="flex items-start gap-3">
                <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-white/15 bg-white/10">
                  <PopupCategoryIcon category={item.category} />
                </span>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-white">{item.title}</p>
                      <p className="text-[11px] font-medium text-[#C4B5FD]">
                        {formatPopupTime(item.createdAt)}
                        {isPinned ? ` · ${item.priority === 'urgent' ? 'Urgent' : 'Important'}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Close notification"
                      onClick={() => dismissToast(item.id)}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[#B4B0D0] transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                    >
                      <X size={15} aria-hidden />
                    </button>
                  </div>

                  <p className="line-clamp-2 text-xs leading-relaxed text-[#E2DFFE]">{item.message}</p>

                  <div className="flex items-center gap-2 pt-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const target = item.href || `/${userRole}/notifications`;
                        void markRead(item.id).catch(() => undefined);
                        dismissToast(item.id);
                        navigate(target);
                      }}
                      className="arrow-cta inline-flex items-center gap-1.5 rounded-[10px] bg-white px-3 py-1 text-xs font-semibold text-[#1E1B4B] transition-colors hover:bg-[#EDE9FE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/90"
                    >
                      <span>View</span>
                      <ArrowRight size={13} className="arrow-slide-right shrink-0" aria-hidden />
                    </button>
                    {isPinned && (
                      <span className="text-[11px] text-[#B4B0D0]">Pinned until closed</span>
                    )}
                  </div>
                </div>
              </div>

              {!isPinned && (
                <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/10" aria-hidden="true">
                  <div
                    className="toast-countdown-bar h-full bg-gradient-to-r from-[#A78BFA] to-[#E879F9]"
                    style={{ animationPlayState: paused ? 'paused' : 'running' }}
                  />
                </div>
              )}
            </div>
          ))}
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
