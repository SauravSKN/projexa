import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
import { Avatar, Badge, Button, ProjexaMark, cn, prefersReducedMotion } from '../components/ui';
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
  ],
  admin: [
    { label: 'Overview', to: '/admin/home', icon: Home },
    { label: 'Accounts', to: '/admin/accounts', icon: UsersRound },
    { label: 'Academic Sessions', to: '/admin/sessions', icon: CalendarDays },
    { label: 'Teams & Projects', to: '/admin/projects', icon: FolderOpen },
    { label: 'Policies & Reports', to: '/admin/reports', icon: FileText },
    { label: 'Audit & Settings', to: '/admin/settings', icon: Settings },
  ],
};

function SidebarNav({
  items,
  roleLabel,
  isCompact,
  pathname,
}: {
  items: NavItem[];
  roleLabel: string;
  isCompact: boolean;
  pathname: string;
}) {
  const navRef = useRef<HTMLElement>(null);
  const linkRefs = useRef<Record<string, HTMLAnchorElement | null>>({});
  const [indicator, setIndicator] = useState<{ top: number; height: number; ready: boolean }>({
    top: 0,
    height: 36,
    ready: false,
  });

  const activeItem = items.find((item) => pathname === item.to || pathname.startsWith(`${item.to}/`));

  useLayoutEffect(() => {
    const measure = () => {
      if (!activeItem) {
        setIndicator((prev) => ({ ...prev, ready: false }));
        return;
      }
      const el = linkRefs.current[activeItem.to];
      if (!el) {
        setIndicator((prev) => ({ ...prev, ready: false }));
        return;
      }
      setIndicator({ top: el.offsetTop, height: el.offsetHeight, ready: true });
    };

    measure();
    const navEl = navRef.current;
    if (!navEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(navEl);
    return () => ro.disconnect();
  }, [activeItem, isCompact, pathname]);

  return (
    <nav
      ref={navRef}
      aria-label={`${roleLabel} navigation`}
      className="relative min-h-0 flex-1 space-y-1 overflow-y-auto px-2.5 pb-3"
    >
      {/* Sliding active pill & edge indicator — adapts to expanded, collapsed, and mobile drawer */}
      {indicator.ready && (
        <div
          aria-hidden="true"
          style={{
            transform: `translateY(${indicator.top}px)`,
            height: `${indicator.height}px`,
          }}
          className="pointer-events-none absolute left-2.5 right-2.5 top-0 rounded-lg bg-[var(--sidebar-active-bg)] shadow-sm transition-[transform,height] duration-[240ms] ease-out"
        >
          <span className="absolute bottom-1.5 left-0 top-1.5 w-1 rounded-r-full bg-[var(--sidebar-active-indicator)]" />
        </div>
      )}

      {items.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            ref={(el) => {
              linkRefs.current[item.to] = el;
            }}
            title={isCompact ? item.label : undefined}
            aria-label={isCompact ? item.label : undefined}
            className={({ isActive }) =>
              cn(
                'relative z-10 flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150 ease-out active:scale-[0.98]',
                isCompact && 'justify-center px-2',
                isActive
                  ? 'text-[var(--sidebar-active-text)]'
                  : 'text-[var(--sidebar-muted)] hover:bg-[var(--sidebar-hover-bg)] hover:text-[var(--sidebar-text)]',
              )
            }
          >
            <Icon size={18} aria-hidden className="shrink-0" />
            {!isCompact && <span className="truncate">{item.label}</span>}
          </NavLink>
        );
      })}
    </nav>
  );
}

const DRAWER_EXIT_MS = 200;
const DROPDOWN_EXIT_MS = 160;

export function AppShell() {
  const { current, hasAvatar, avatarVersion } = useSession();
  const { unreadCount, recent, panelLoading, panelError, loadPanel, markRead, markAllRead } = useNotifications();
  const navigate = useNavigate();
  const location = useLocation();
  const [compact, setCompact] = useState(false);

  // Mobile drawer open + animated exit state
  const [mobileOpen, setMobileOpen] = useState(false);
  const [drawerRendered, setDrawerRendered] = useState(false);
  const [drawerClosing, setDrawerClosing] = useState(false);

  // Notification bell dropdown open + animated exit state
  const [bellOpen, setBellOpen] = useState(false);
  const [bellRendered, setBellRendered] = useState(false);
  const [bellClosing, setBellClosing] = useState(false);

  // One-time unread badge pulse triggered strictly when count increases
  const prevUnreadRef = useRef<number>(unreadCount);
  const [pulseKey, setPulseKey] = useState(0);

  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);
  const mobileMenuBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (unreadCount > prevUnreadRef.current) {
      setPulseKey((k) => k + 1);
    }
    prevUnreadRef.current = unreadCount;
  }, [unreadCount]);

  useEffect(() => {
    setAvatarLoadFailed(false);
  }, [avatarVersion, hasAvatar]);

  useEffect(() => {
    setMobileOpen(false);
    setBellOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (mobileOpen) {
      setDrawerRendered(true);
      setDrawerClosing(false);
      return;
    }
    if (!drawerRendered) return;
    if (prefersReducedMotion()) {
      setDrawerRendered(false);
      setDrawerClosing(false);
      mobileMenuBtnRef.current?.focus();
      return;
    }
    setDrawerClosing(true);
    const timer = window.setTimeout(() => {
      setDrawerRendered(false);
      setDrawerClosing(false);
      mobileMenuBtnRef.current?.focus();
    }, DRAWER_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [mobileOpen, drawerRendered]);

  useEffect(() => {
    if (bellOpen) {
      setBellRendered(true);
      setBellClosing(false);
      return;
    }
    if (!bellRendered) return;
    if (prefersReducedMotion()) {
      setBellRendered(false);
      setBellClosing(false);
      return;
    }
    setBellClosing(true);
    const timer = window.setTimeout(() => {
      setBellRendered(false);
      setBellClosing(false);
    }, DROPDOWN_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [bellOpen, bellRendered]);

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
      <div className={cn('shrink-0 flex items-center px-3.5 py-4', isCompact ? 'justify-center' : 'justify-between')}>
        <Link
          to={`/${user.role}/home`}
          className="flex items-center gap-2.5 rounded-lg text-lg font-bold tracking-tight text-[var(--sidebar-text)] transition-opacity hover:opacity-90"
        >
          <ProjexaMark size={30} className="shrink-0 shadow-sm ring-1 ring-white/15" />
          {!isCompact && <span className="font-display tracking-wide">PROJEXA</span>}
        </Link>
      </div>

      <SidebarNav
        items={items}
        roleLabel={roleLabels[user.role]}
        isCompact={isCompact}
        pathname={location.pathname}
      />

      <div data-testid="sidebar-user-footer" className="shrink-0 border-t border-[var(--sidebar-border)] p-3">
        <Link
          to={`/${user.role}/profile`}
          className={cn(
            'flex items-center gap-2.5 rounded-lg p-1.5 transition-colors hover:bg-[var(--sidebar-hover-bg)]',
            isCompact && 'justify-center',
          )}
          title={`${user.fullName} — Open profile`}
        >
          {renderUserAvatar()}
          {!isCompact && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-[var(--sidebar-text)]">{user.fullName}</p>
              <p className="truncate text-xs text-[var(--sidebar-muted)]">{user.email}</p>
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
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[var(--accent-primary)] focus:px-3 focus:py-2 focus:text-sm focus:text-[var(--accent-ink)] focus:shadow-lg"
      >
        Skip to content
      </a>

      {/* Desktop Sidebar */}
      <aside
        data-sidebar-surface=""
        className={cn(
          'hidden h-full shrink-0 border-r border-[var(--sidebar-border)] bg-[var(--sidebar-bg)] text-[var(--sidebar-text)] transition-[width] duration-[240ms] ease-out md:flex md:flex-col',
          compact ? 'w-16' : 'w-64',
        )}
      >
        {sidebarContent(compact)}
      </aside>

      {/* Mobile Drawer */}
      {drawerRendered && (
        <div
          className="fixed inset-0 z-40 flex md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className={cn(
              'fixed inset-0 bg-black/40 backdrop-blur-[1px]',
              drawerClosing ? 'modal-overlay-out pointer-events-none' : 'modal-overlay-in',
            )}
            onClick={() => setMobileOpen(false)}
          />
          <aside
            data-sidebar-surface=""
            className={cn(
              'relative z-10 flex h-full w-72 max-w-[85vw] flex-col bg-[var(--sidebar-bg)] text-[var(--sidebar-text)] shadow-2xl',
              drawerClosing ? 'drawer-out pointer-events-none' : 'drawer-in',
            )}
          >
            <div className="shrink-0 flex justify-end p-2 pb-0">
              <button
                type="button"
                aria-label="Close navigation"
                onClick={() => setMobileOpen(false)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--sidebar-text)] hover:bg-[var(--sidebar-hover-bg)]"
              >
                <X size={18} />
              </button>
            </div>
            <div className="min-h-0 flex-1">{sidebarContent(false)}</div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="shrink-0 z-20 flex h-14 items-center justify-between border-b border-[var(--border-warm)] bg-[var(--bg-surface)] px-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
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
            <button
              ref={mobileMenuBtnRef}
              type="button"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-transparent text-[var(--text-ink)] hover:border-[var(--border-warm)] hover:bg-[var(--bg-subtle)] md:hidden"
            >
              <Menu size={20} />
            </button>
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
                  <span
                    key={pulseKey}
                    className={cn(
                      'absolute -right-0.5 -top-0.5 inline-flex min-w-[1.1rem] items-center justify-center rounded-full bg-[var(--accent-primary)] px-1 text-[10px] font-bold leading-4 text-[var(--accent-ink)] tabular-nums',
                      pulseKey > 0 && 'badge-pulse-once',
                    )}
                  >
                    {badgeLabel}
                  </span>
                )}
              </Button>

              {bellRendered && (
                <div
                  role="dialog"
                  aria-label="Notifications"
                  className={cn(
                    'absolute right-0 top-11 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-[var(--border-warm)] bg-[var(--bg-surface)] shadow-[var(--shadow-dropdown)]',
                    bellClosing ? 'dropdown-out pointer-events-none' : 'dropdown-in',
                  )}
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
                      className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-xs font-medium text-[var(--accent-text)] hover:underline disabled:opacity-40"
                    >
                      <CheckCheck size={13} aria-hidden />
                      Mark all read
                    </button>
                  </div>

                  <div className="max-h-80 overflow-y-auto divide-y divide-[var(--border-warm)]">
                    {panelLoading && recent.length === 0 ? (
                      <p className="p-4 text-center text-xs text-[var(--text-muted)]">Loading notifications...</p>
                    ) : panelError ? (
                      <p className="p-4 text-xs text-[var(--color-danger-text)]">{panelError}</p>
                    ) : recent.length === 0 ? (
                      <p className="p-4 text-center text-xs text-[var(--text-muted)]">You are all caught up.</p>
                    ) : (
                      recent.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => void handleNotificationClick(item)}
                          className={cn(
                            'flex w-full items-start gap-2.5 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-subtle)]',
                            !item.readAt && 'bg-[var(--accent-soft)]/50',
                          )}
                        >
                          <span className="mt-0.5 shrink-0">
                            <NotificationEventIcon eventType={item.eventType} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-semibold text-[var(--text-ink)]">{item.title}</span>
                              {!item.readAt && (
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent-primary)]"
                                  aria-label="Unread"
                                />
                              )}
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
                      className="text-xs font-medium text-[var(--accent-text)] hover:underline"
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
              className="inline-flex rounded-full ring-offset-2 transition-transform duration-150 hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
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
          {/* Keyed strictly on pathname so tab/filter/query changes never remount pages; animation ends with transform: none */}
          <div key={location.pathname} className="page-enter mx-auto w-full max-w-6xl p-4 sm:p-6">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
