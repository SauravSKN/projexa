import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  CalendarDays,
  ChartNoAxesCombined,
  CheckCheck,
  ClipboardCheck,
  ClipboardList,
  FileCheck2,
  FileText,
  FolderOpen,
  Home,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
  UserRound,
  UsersRound,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { roleLabels, type NotificationItem, type Role } from '../../../packages/contracts';
import { Avatar, Badge, Button, cn } from '../components/ui';
import { useSession } from '../features/auth/session';
import { useNotifications } from '../features/notifications/NotificationContext';
import { formatRelativeTime, NotificationEventIcon } from '../pages/NotificationsPage';

interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
}

const ROLE_NAV: Record<Role, NavItem[]> = {
  student: [
    { label: 'Home', to: '/student/home', icon: Home },
    { label: 'Team & Project', to: '/student/project', icon: FolderOpen },
    { label: 'Tasks & Evidence', to: '/student/work', icon: ClipboardList },
    { label: 'Meetings & Attendance', to: '/student/meetings', icon: CalendarDays },
    { label: 'Progress & Reports', to: '/student/progress', icon: ChartNoAxesCombined },
    { label: 'Final Submission', to: '/student/final-submission', icon: FileCheck2 },
    { label: 'Notifications', to: '/student/notifications', icon: Bell },
    { label: 'Profile', to: '/student/profile', icon: UserRound },
  ],
  mentor: [
    { label: 'Home', to: '/mentor/home', icon: Home },
    { label: 'Student Directory', to: '/mentor/students', icon: UsersRound },
    { label: 'Teams & Proposals', to: '/mentor/teams', icon: FolderOpen },
    { label: 'Tasks & Kanban', to: '/mentor/tasks', icon: ClipboardList },
    { label: 'Review Inbox', to: '/mentor/reviews', icon: ClipboardCheck },
    { label: 'Meetings & Attendance', to: '/mentor/meetings', icon: CalendarDays },
    { label: 'Progress & Evaluation', to: '/mentor/progress', icon: ChartNoAxesCombined },
    { label: 'Final Submissions', to: '/mentor/final-submissions', icon: FileCheck2 },
    { label: 'Notifications', to: '/mentor/notifications', icon: Bell },
  ],
  admin: [
    { label: 'Overview', to: '/admin/home', icon: Home },
    { label: 'Accounts', to: '/admin/accounts', icon: UsersRound },
    { label: 'Academic Sessions', to: '/admin/sessions', icon: CalendarDays },
    { label: 'Teams & Projects', to: '/admin/projects', icon: FolderOpen },
    { label: 'Policies & Reports', to: '/admin/reports', icon: FileText },
    { label: 'Notifications', to: '/admin/notifications', icon: Bell },
    { label: 'Audit & Settings', to: '/admin/settings', icon: Settings },
  ],
};

export function AppShell() {
  const { current, hasAvatar, avatarVersion } = useSession();
  const { unreadCount, recent, panelLoading, panelError, loadPanel, markRead, markAllRead } = useNotifications();
  const navigate = useNavigate();
  const location = useLocation();
  const [compact, setCompact] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setAvatarLoadFailed(false);
  }, [avatarVersion, hasAvatar]);

  useEffect(() => {
    setMobileOpen(false);
    setBellOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileOpen && !bellOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileOpen(false);
        setBellOpen(false);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (bellOpen && bellRef.current && !bellRef.current.contains(e.target as Node)) {
        setBellOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [mobileOpen, bellOpen]);

  if (current.state !== 'ready') return null;
  const user = current.user;
  const items = ROLE_NAV[user.role];

  async function handleNotificationClick(item: NotificationItem) {
    if (!item.readAt) {
      await markRead(item.id);
    }
    setBellOpen(false);
    navigate(item.href || `/${user.role}/notifications`);
  }

  function toggleBell() {
    const next = !bellOpen;
    setBellOpen(next);
    if (next) {
      void loadPanel();
    }
  }

  const badgeLabel = unreadCount > 99 ? '99+' : String(unreadCount);

  const renderUserAvatar = () =>
    user.role === 'student' && hasAvatar && !avatarLoadFailed ? (
      <img
        src={`/api/v1/me/profile/avatar?v=${avatarVersion}`}
        alt={user.fullName}
        onError={() => setAvatarLoadFailed(true)}
        className="h-8 w-8 shrink-0 rounded-full border border-[var(--border-strong)] object-cover"
      />
    ) : (
      <Avatar name={user.fullName} />
    );

  const sidebarContent = (isCompact: boolean) => (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 flex items-center justify-between px-3 py-4">
        <Link
          to={`/${user.role}/home`}
          className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-[var(--text-ink)]"
        >
          <img src="/projexa-mark.svg" alt="" className="h-7 w-7 shrink-0 rounded-lg" />
          {!isCompact && <span>PROJEXA</span>}
        </Link>
      </div>

      <nav aria-label={`${roleLabels[user.role]} navigation`} className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-2">
        {items.map((item) => {
          const Icon = item.icon;
          const isNotifications = item.to.endsWith('/notifications');
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  isActive
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-ink)] shadow-sm'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <Icon size={18} aria-hidden className="shrink-0" />
                  {!isCompact && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
                  {!isCompact && isNotifications && unreadCount > 0 && (
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums',
                        isActive
                          ? 'bg-white/20 text-white'
                          : 'bg-[var(--bg-cream)] text-[#6C321E]',
                      )}
                    >
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      <div data-testid="sidebar-user-footer" className="shrink-0 border-t border-[var(--border-warm)] p-3">
        <Link
          to={`/${user.role}/profile`}
          className={cn(
            'flex items-center gap-2.5 rounded-lg p-1 transition-colors hover:bg-[var(--bg-subtle)]',
            isCompact && 'justify-center',
          )}
          title={`${user.fullName} — Open profile`}
        >
          {renderUserAvatar()}
          {!isCompact && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-[var(--text-ink)]">{user.fullName}</p>
              <p className="truncate text-xs text-[var(--text-muted)]">{user.email}</p>
            </div>
          )}
        </Link>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 flex h-viewport w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-ink)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[var(--accent-primary)] focus:px-3 focus:py-2 focus:text-sm focus:text-[var(--accent-ink)]"
      >
        Skip to content
      </a>

      {/* Desktop Sidebar */}
      <aside
        className={cn(
          'hidden h-full shrink-0 border-r border-[var(--border-warm)] bg-[var(--bg-surface)] transition-all md:flex md:flex-col',
          compact ? 'w-16' : 'w-64',
        )}
      >
        {sidebarContent(compact)}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div className="fixed inset-0 bg-black/30" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col bg-[var(--bg-surface)] shadow-xl">
            <div className="shrink-0 flex justify-end p-2">
              <Button variant="ghost" size="icon" aria-label="Close navigation" onClick={() => setMobileOpen(false)}>
                <X size={18} />
              </Button>
            </div>
            <div className="min-h-0 flex-1">{sidebarContent(false)}</div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="shrink-0 z-20 flex h-14 items-center justify-between border-b border-[var(--border-warm)] bg-[var(--bg-surface)] px-4">
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              className="hidden md:inline-flex"
              aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={() => setCompact((prev) => !prev)}
            >
              {compact ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
            >
              <Menu size={20} />
            </Button>
            <Badge tone="accent" className="gap-1">
              <ShieldCheck size={12} aria-hidden />
              {roleLabels[user.role]}
            </Badge>
            {user.department && <span className="hidden text-xs text-[var(--text-muted)] sm:inline">{user.department}</span>}
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden text-sm font-medium text-[var(--text-ink)] sm:inline">{user.fullName}</span>

            {/* Global Notification Bell */}
            <div ref={bellRef} className="relative">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
                aria-expanded={bellOpen}
                aria-haspopup="dialog"
                onClick={toggleBell}
                className="relative"
              >
                <Bell size={19} aria-hidden />
                {unreadCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 inline-flex min-w-[1.1rem] items-center justify-center rounded-full bg-[var(--accent-primary)] px-1 text-[10px] font-bold leading-4 text-[var(--accent-ink)] tabular-nums">
                    {badgeLabel}
                  </span>
                )}
              </Button>

              {bellOpen && (
                <div
                  role="dialog"
                  aria-label="Notifications"
                  className="absolute right-0 top-11 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-[var(--border-warm)] bg-[var(--bg-surface)] shadow-xl"
                >
                  <div className="flex items-center justify-between border-b border-[var(--border-warm)] px-4 py-3">
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-[var(--text-ink)]">Notifications</h2>
                      {unreadCount > 0 && <Badge tone="accent">{unreadCount} unread</Badge>}
                    </div>
                    <button
                      type="button"
                      disabled={unreadCount === 0}
                      onClick={() => void markAllRead()}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-primary)] hover:underline disabled:opacity-40"
                    >
                      <CheckCheck size={13} aria-hidden />
                      Mark all read
                    </button>
                  </div>

                  <div className="max-h-80 overflow-y-auto divide-y divide-[var(--border-warm)]">
                    {panelLoading && recent.length === 0 ? (
                      <p className="p-4 text-center text-xs text-[var(--text-muted)]">Loading notifications...</p>
                    ) : panelError ? (
                      <p className="p-4 text-xs text-[#8B261D]">{panelError}</p>
                    ) : recent.length === 0 ? (
                      <p className="p-4 text-center text-xs text-[var(--text-muted)]">You are all caught up.</p>
                    ) : (
                      recent.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => void handleNotificationClick(item)}
                          className={`flex w-full items-start gap-2.5 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-subtle)] ${
                            !item.readAt ? 'bg-[var(--bg-cream)]/35' : ''
                          }`}
                        >
                          <span className="mt-0.5 shrink-0">
                            <NotificationEventIcon eventType={item.eventType} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-semibold text-[var(--text-ink)]">{item.title}</span>
                              {!item.readAt && <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent-primary)]" aria-label="Unread" />}
                            </div>
                            <p className="mt-0.5 line-clamp-2 text-xs text-[var(--text-muted)]">{item.message}</p>
                            <p className="mt-1 text-[11px] text-[var(--text-muted)]">{formatRelativeTime(item.createdAt)}</p>
                          </div>
                        </button>
                      ))
                    )}
                  </div>

                  <div className="border-t border-[var(--border-warm)] px-4 py-2.5 text-center">
                    <Link
                      to={`/${user.role}/notifications`}
                      onClick={() => setBellOpen(false)}
                      className="text-xs font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      View all notifications
                    </Link>
                  </div>
                </div>
              )}
            </div>

            <Link
              to={`/${user.role}/profile`}
              aria-label={`Open my ${roleLabels[user.role].toLowerCase()} profile`}
              title="Open my profile"
              className="inline-flex rounded-full ring-offset-2 transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
            >
              {renderUserAvatar()}
            </Link>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden focus:outline-none"
        >
          <div className="mx-auto w-full max-w-6xl p-4 sm:p-6">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
