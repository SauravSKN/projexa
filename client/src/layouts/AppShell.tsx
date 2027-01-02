import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
  Sun,
  UserRound,
  UsersRound,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { roleLabels, type NotificationItem, type Role } from '../../../packages/contracts';
import { Avatar, Badge, Button, ProjexaMark, cn, prefersReducedMotion } from '../components/ui';
import { VideoBackground } from '../components/VideoBackground';
import { useSession } from '../features/auth/session';
import { useScrollMotion } from '../features/motion/useScrollMotion';
import { useNotifications } from '../features/notifications/NotificationContext';
import { useColorMode } from '../features/theme/colorMode';
import { api } from '../services/api';
import { formatRelativeTime, NotificationEventIcon } from '../pages/NotificationsPage';

const PROFILE_ROUTES: Partial<Record<Role, string>> = {
  student: '/student/profile',
  mentor: '/mentor/profile',
  admin: '/admin/profile',
};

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

interface TooltipState {
  label: string;
  top: number;
  left: number;
}

function SidebarNav({
  items,
  roleLabel,
  isCompact,
  pathname,
  unreadCount,
}: {
  items: NavItem[];
  roleLabel: string;
  isCompact: boolean;
  pathname: string;
  unreadCount: number;
}) {
  const navRef = useRef<HTMLElement>(null);
  const linkRefs = useRef<Record<string, HTMLAnchorElement | null>>({});
  const [indicator, setIndicator] = useState<{ top: number; height: number; ready: boolean }>({
    top: 0,
    height: 42,
    ready: false,
  });
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  const activeItem = items.find((item) => pathname === item.to || pathname.startsWith(`${item.to}/`));

  useEffect(() => {
    if (!isCompact) {
      setTooltip(null);
    }
  }, [isCompact, pathname]);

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

  const showTooltip = (label: string, el: HTMLElement) => {
    if (!isCompact) return;
    const rect = el.getBoundingClientRect();
    setTooltip({
      label,
      top: rect.top + rect.height / 2,
      left: rect.right + 14,
    });
  };

  return (
    <>
      <nav
        ref={navRef}
        aria-label={`${roleLabel} navigation`}
        onScroll={() => setTooltip(null)}
        className="relative min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 pb-4"
      >
        {/* Sliding active pill & edge indicator — adapts to expanded, collapsed, and mobile drawer */}
        {indicator.ready && (
          <div
            aria-hidden="true"
            style={{
              transform: `translateY(${indicator.top}px)`,
              height: `${indicator.height}px`,
            }}
            className="pointer-events-none absolute left-3 right-3 top-0 rounded-xl bg-[var(--sidebar-active-bg)] shadow-[0_6px_16px_rgba(0,0,0,0.16)] ring-1 ring-white/25 backdrop-blur-sm transition-[transform,height] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
          >
            <span className="absolute bottom-2 left-0 top-2 w-1 rounded-r-full bg-[var(--sidebar-active-indicator)]" />
          </div>
        )}

        {items.map((item) => {
          const Icon = item.icon;
          const isNotifications = item.to.endsWith('/notifications');
          const navBadge = unreadCount > 99 ? '99+' : String(unreadCount);
          const tooltipLabel =
            isNotifications && unreadCount > 0 ? `${item.label} (${navBadge} unread)` : item.label;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              ref={(el) => {
                linkRefs.current[item.to] = el;
              }}
              aria-label={isCompact ? tooltipLabel : undefined}
              onMouseEnter={(e) => showTooltip(tooltipLabel, e.currentTarget)}
              onMouseLeave={() => setTooltip(null)}
              onFocus={(e) => showTooltip(tooltipLabel, e.currentTarget)}
              onBlur={() => setTooltip(null)}
              className={({ isActive }) =>
                cn(
                  'group relative z-10 flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors duration-150 ease-out active:scale-[0.98]',
                  isCompact && 'justify-center px-2.5',
                  isActive
                    ? 'font-semibold text-[var(--sidebar-active-text)]'
                    : 'text-[var(--sidebar-muted)] hover:bg-[var(--sidebar-hover-bg)] hover:text-[var(--sidebar-text)]',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span className="relative inline-flex shrink-0">
                    <Icon
                      size={19}
                      aria-hidden
                      className={cn(
                        'shrink-0 transition-transform duration-150 ease-out',
                        isCompact ? 'group-hover:scale-110' : 'group-hover:translate-x-0.5 group-hover:scale-105',
                      )}
                    />
                    {isCompact && isNotifications && unreadCount > 0 && (
                      <span
                        aria-hidden="true"
                        className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-[var(--sidebar-active-indicator)] ring-2 ring-[var(--sidebar-bg)]"
                      />
                    )}
                  </span>
                  {!isCompact && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
                  {!isCompact && isNotifications && unreadCount > 0 && (
                    <span
                      data-testid="sidebar-notifications-badge"
                      className={cn(
                        'shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none tabular-nums',
                        isActive
                          ? 'bg-white/25 text-white'
                          : 'bg-white/20 text-white ring-1 ring-white/25',
                      )}
                    >
                      {navBadge}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Portal tooltip avoids clipping and stacking-context overlap when sidebar is collapsed */}
      {isCompact &&
        tooltip &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            style={{ top: tooltip.top, left: tooltip.left }}
            className="pointer-events-none fixed z-50 -translate-y-1/2 whitespace-nowrap rounded-lg border border-white/15 bg-[var(--text-ink)] px-3 py-1.5 text-xs font-medium text-white shadow-[var(--shadow-dropdown)]"
          >
            {tooltip.label}
          </div>,
          document.body,
        )}
    </>
  );
}

const DRAWER_EXIT_MS = 200;
const DROPDOWN_EXIT_MS = 160;

export function AppShell() {
  const { current, setUser, hasAvatar, avatarVersion } = useSession();
  const { mode, toggleMode } = useColorMode();
  const { unreadCount, recent, panelLoading, panelError, loadPanel, markRead, markAllRead } = useNotifications();
  const navigate = useNavigate();
  const location = useLocation();
  const [compact, setCompact] = useState(false);

  // Scroll container ref for parallax, button gradient shift, top bar solidity, and one-time reveals
  const mainRef = useRef<HTMLElement>(null);
  const { isScrolled } = useScrollMotion(mainRef, location.pathname);

  // Mobile drawer open + animated exit state
  const [mobileOpen, setMobileOpen] = useState(false);
  const [drawerRendered, setDrawerRendered] = useState(false);
  const [drawerClosing, setDrawerClosing] = useState(false);

  // Notification bell dropdown open + animated exit state
  const [bellOpen, setBellOpen] = useState(false);
  const [bellRendered, setBellRendered] = useState(false);
  const [bellClosing, setBellClosing] = useState(false);

  // Profile menu dropdown (hover with grace delay + click/tap + keyboard)
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileRendered, setProfileRendered] = useState(false);
  const [profileClosing, setProfileClosing] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const profileHoverTimerRef = useRef<number | null>(null);
  const profileOpenedByHoverRef = useRef(false);
  const profileOpenRef = useRef(false);
  const profileRef = useRef<HTMLDivElement>(null);
  const profileTriggerRef = useRef<HTMLButtonElement>(null);

  const setProfileMenuOpen = (next: boolean, fromHover = false) => {
    profileOpenRef.current = next;
    profileOpenedByHoverRef.current = next ? fromHover : false;
    setProfileOpen(next);
  };

  // One-time unread badge pulse triggered strictly when count increases
  const prevUnreadRef = useRef<number>(unreadCount);
  const [pulseKey, setPulseKey] = useState(0);

  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false);
  const [userTooltip, setUserTooltip] = useState<TooltipState | null>(null);
  const bellRef = useRef<HTMLDivElement>(null);
  const mobileMenuBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!compact) setUserTooltip(null);
  }, [compact, location.pathname]);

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
    profileOpenRef.current = false;
    profileOpenedByHoverRef.current = false;
    setMobileOpen(false);
    setBellOpen(false);
    setProfileOpen(false);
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
    if (profileOpen) {
      setProfileRendered(true);
      setProfileClosing(false);
      return;
    }
    if (!profileRendered) return;
    if (prefersReducedMotion()) {
      setProfileRendered(false);
      setProfileClosing(false);
      return;
    }
    setProfileClosing(true);
    const timer = window.setTimeout(() => {
      setProfileRendered(false);
      setProfileClosing(false);
    }, DROPDOWN_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [profileOpen, profileRendered]);

  useEffect(
    () => () => {
      if (profileHoverTimerRef.current !== null) {
        window.clearTimeout(profileHoverTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (!mobileOpen && !bellOpen && !profileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const hadProfile = profileOpenRef.current;
        setMobileOpen(false);
        setBellOpen(false);
        setProfileMenuOpen(false);
        if (hadProfile) profileTriggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (bellOpen && bellRef.current && !bellRef.current.contains(e.target as Node)) {
        setBellOpen(false);
      }
      if (profileOpenRef.current && profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [mobileOpen, bellOpen, profileOpen]);

  if (current.state !== 'ready') return null;
  const user = current.user;
  const items = ROLE_NAV[user.role];
  const profileRoute = PROFILE_ROUTES[user.role];

  const openProfileHover = () => {
    if (profileHoverTimerRef.current !== null) {
      window.clearTimeout(profileHoverTimerRef.current);
      profileHoverTimerRef.current = null;
    }
    setBellOpen(false);
    setProfileMenuOpen(true, !profileOpenRef.current || profileOpenedByHoverRef.current);
  };

  const closeProfileHover = () => {
    if (profileHoverTimerRef.current !== null) {
      window.clearTimeout(profileHoverTimerRef.current);
    }
    if (!profileOpenedByHoverRef.current) return;
    profileHoverTimerRef.current = window.setTimeout(() => {
      setProfileMenuOpen(false);
      profileHoverTimerRef.current = null;
    }, 180);
  };

  async function handleLogout() {
    setSigningOut(true);
    try {
      await api.logout();
    } finally {
      setProfileMenuOpen(false);
      setUser(null);
      setSigningOut(false);
      navigate('/login', { replace: true });
    }
  }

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
      {/* Prominent logo tile */}
      <div className={cn('shrink-0 px-3.5 pb-4 pt-5', isCompact && 'flex justify-center px-2')}>
        <Link
          to={`/${user.role}/home`}
          aria-label={isCompact ? 'PROJEXA Home' : undefined}
          onMouseEnter={(e) => {
            if (!isCompact) return;
            const rect = e.currentTarget.getBoundingClientRect();
            setUserTooltip({ label: 'PROJEXA Home', top: rect.top + rect.height / 2, left: rect.right + 14 });
          }}
          onMouseLeave={() => setUserTooltip(null)}
          onFocus={(e) => {
            if (!isCompact) return;
            const rect = e.currentTarget.getBoundingClientRect();
            setUserTooltip({ label: 'PROJEXA Home', top: rect.top + rect.height / 2, left: rect.right + 14 });
          }}
          onBlur={() => setUserTooltip(null)}
          className={cn(
            'group flex items-center gap-3 rounded-2xl text-[var(--sidebar-text)] transition-opacity hover:opacity-95',
            isCompact ? 'justify-center' : 'px-1',
          )}
        >
          <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/25 bg-white/15 shadow-[0_8px_20px_rgba(0,0,0,0.18)] backdrop-blur-sm transition-transform duration-150 ease-out group-hover:scale-105">
            <ProjexaMark size={30} className="shrink-0" />
          </span>
          {!isCompact && (
            <div className="min-w-0">
              <span className="block font-display text-lg font-bold leading-none tracking-wide text-white">
                PROJEXA
              </span>
              <span className="mt-1 block text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--sidebar-muted)]">
                {roleLabels[user.role]} Portal
              </span>
            </div>
          )}
        </Link>
      </div>

      <SidebarNav
        items={items}
        roleLabel={roleLabels[user.role]}
        isCompact={isCompact}
        pathname={location.pathname}
        unreadCount={unreadCount}
      />

      {/* Bottom frosted user card */}
      <div data-testid="sidebar-user-footer" className="shrink-0 border-t border-[var(--sidebar-border)] p-3">
        <Link
          to={`/${user.role}/profile`}
          aria-label={isCompact ? `${user.fullName} — Open profile` : undefined}
          onMouseEnter={(e) => {
            if (!isCompact) return;
            const rect = e.currentTarget.getBoundingClientRect();
            setUserTooltip({ label: `${user.fullName} · Profile`, top: rect.top + rect.height / 2, left: rect.right + 14 });
          }}
          onMouseLeave={() => setUserTooltip(null)}
          onFocus={(e) => {
            if (!isCompact) return;
            const rect = e.currentTarget.getBoundingClientRect();
            setUserTooltip({ label: `${user.fullName} · Profile`, top: rect.top + rect.height / 2, left: rect.right + 14 });
          }}
          onBlur={() => setUserTooltip(null)}
          className={cn(
            'group flex items-center gap-2.5 rounded-2xl border border-white/15 bg-white/10 p-2 backdrop-blur-sm transition-colors duration-150 hover:bg-white/20',
            isCompact && 'justify-center p-1.5',
          )}
        >
          <span className="shrink-0 rounded-full ring-2 ring-white/25 transition-transform duration-150 group-hover:scale-105">
            {renderUserAvatar()}
          </span>
          {!isCompact && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-white">{user.fullName}</p>
              <p className="truncate text-xs text-[var(--sidebar-muted)]">{user.email}</p>
            </div>
          )}
        </Link>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 isolate flex h-viewport w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-ink)]">
      <VideoBackground theme={user.role} className="-z-10" />

      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-[var(--accent-primary)] focus:px-3.5 focus:py-2 focus:text-sm focus:text-[var(--accent-ink)] focus:shadow-lg"
      >
        Skip to content
      </a>

      {/* Floating Desktop Sidebar */}
      <aside
        data-sidebar-surface=""
        style={{ background: 'var(--sidebar-bg-gradient)' }}
        className={cn(
          'relative z-10 my-3 ml-3 hidden h-[calc(100%-1.5rem)] shrink-0 overflow-hidden rounded-3xl border border-white/15 text-[var(--sidebar-text)] shadow-[var(--shadow-sidebar)] transition-[width] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] md:flex md:flex-col',
          compact ? 'w-[4.75rem]' : 'w-64',
        )}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full bg-white/10 blur-2xl"
        />
        <div className="relative flex h-full min-h-0 flex-col">{sidebarContent(compact)}</div>
      </aside>

      {compact &&
        userTooltip &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            style={{ top: userTooltip.top, left: userTooltip.left }}
            className="pointer-events-none fixed z-50 hidden -translate-y-1/2 whitespace-nowrap rounded-lg border border-white/15 bg-[var(--text-ink)] px-3 py-1.5 text-xs font-medium text-white shadow-[var(--shadow-dropdown)] md:block"
          >
            {userTooltip.label}
          </div>,
          document.body,
        )}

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
              'fixed inset-0 bg-[#1E1B2E]/45 backdrop-blur-[2px]',
              drawerClosing ? 'modal-overlay-out pointer-events-none' : 'modal-overlay-in',
            )}
            onClick={() => setMobileOpen(false)}
          />
          <aside
            data-sidebar-surface=""
            style={{ background: 'var(--sidebar-bg-gradient)' }}
            className={cn(
              'relative z-10 flex h-full w-72 max-w-[85vw] flex-col overflow-hidden rounded-r-3xl border-r border-white/15 text-[var(--sidebar-text)] shadow-[var(--shadow-sidebar)]',
              drawerClosing ? 'drawer-out pointer-events-none' : 'drawer-in',
            )}
          >
            <div className="shrink-0 flex justify-end p-2.5 pb-0">
              <button
                type="button"
                aria-label="Close navigation"
                onClick={() => setMobileOpen(false)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-[var(--sidebar-text)] transition-colors hover:bg-[var(--sidebar-hover-bg)]"
              >
                <X size={18} />
              </button>
            </div>
            <div className="min-h-0 flex-1">{sidebarContent(false)}</div>
          </aside>
        </div>
      )}

      {/* Main Content Area — docked top bar leaves zero gap for scrolled content */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header
          className={cn(
            'app-topbar relative z-20 flex h-14 shrink-0 items-center justify-between px-3 sm:px-5',
            isScrolled && 'app-topbar-scrolled',
          )}
        >
          <div className="flex items-center gap-2 sm:gap-2.5">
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
              className="btn-sig-icon inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-transparent text-[var(--text-ink)] hover:border-[var(--border-warm)] hover:bg-[var(--bg-subtle)] md:hidden"
            >
              <Menu size={20} />
            </button>
            <Link
              to={`/${user.role}/home`}
              className="flex items-center gap-2 rounded-lg pr-1 md:hidden"
              aria-label="PROJEXA Home"
            >
              <ProjexaMark size={26} className="shrink-0 shadow-sm" />
              <span className="font-display text-sm font-bold tracking-wide text-[var(--text-ink)]">
                PROJEXA
              </span>
            </Link>
            <Badge tone="accent" className="hidden gap-1 sm:inline-flex">
              <ShieldCheck size={12} aria-hidden />
              {roleLabels[user.role]}
            </Badge>
            {user.department && <span className="hidden text-xs font-medium text-[var(--text-muted)] lg:inline">{user.department}</span>}
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3">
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
                onClick={() => {
                  setProfileMenuOpen(false);
                  toggleBell();
                }}
                className="relative"
              >
                <Bell size={19} aria-hidden />
                {unreadCount > 0 && (
                  <span
                    key={pulseKey}
                    className={cn(
                      'absolute -right-0.5 -top-0.5 inline-flex min-w-[1.1rem] items-center justify-center rounded-full bg-[var(--accent-primary)] px-1 text-[10px] font-bold leading-4 text-[var(--accent-ink)] shadow-sm ring-2 ring-[var(--bg-surface)] tabular-nums',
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
                  style={{ background: 'var(--card-glass-bg-strong)' }}
                  className={cn(
                    'absolute right-0 top-12 z-40 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-[var(--border-warm)] shadow-[var(--shadow-dropdown)] backdrop-blur-xl',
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
                      className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-xs font-medium text-[var(--accent-text)] hover:bg-[var(--accent-soft)] disabled:opacity-40"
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
                            'flex w-full items-start gap-2.5 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-subtle)]/75',
                            !item.readAt && 'border-l-[3px] border-l-[var(--accent-primary)] bg-[var(--accent-soft)]/50',
                          )}
                        >
                          <span className="mt-0.5 shrink-0">
                            <NotificationEventIcon eventType={item.eventType} category={item.category} />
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

            {/* Profile Menu (hover + click/tap + keyboard; no native browser tooltip) */}
            <div
              ref={profileRef}
              className="relative"
              onMouseEnter={openProfileHover}
              onMouseLeave={closeProfileHover}
            >
              <button
                ref={profileTriggerRef}
                type="button"
                aria-label="Account menu"
                aria-haspopup="menu"
                aria-expanded={profileOpen}
                onClick={() => {
                  setBellOpen(false);
                  if (profileOpenRef.current && profileOpenedByHoverRef.current) {
                    profileOpenedByHoverRef.current = false;
                    return;
                  }
                  setProfileMenuOpen(!profileOpenRef.current, false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setBellOpen(false);
                    setProfileMenuOpen(true, false);
                  }
                }}
                className="inline-flex rounded-full ring-2 ring-[var(--border-strong)] transition-all duration-150 hover:scale-105 hover:ring-[var(--accent-border)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-canvas)]"
              >
                {renderUserAvatar()}
              </button>

              {profileRendered && (
                <div
                  role="menu"
                  aria-label="Account options"
                  style={{ background: 'var(--card-glass-bg-strong)' }}
                  className={cn(
                    'absolute right-0 top-12 z-40 w-64 max-w-[calc(100vw-1.5rem)] overflow-visible rounded-2xl border border-[var(--border-warm)] p-2 shadow-[var(--shadow-dropdown)] backdrop-blur-xl before:absolute before:-top-3 before:left-0 before:right-0 before:h-3',
                    profileClosing ? 'dropdown-out pointer-events-none' : 'dropdown-in',
                  )}
                >
                  <div className="flex items-center gap-3 rounded-xl border border-[var(--border-warm)]/70 bg-[var(--bg-raised)]/80 p-3">
                    {renderUserAvatar()}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-[var(--text-ink)]">{user.fullName}</p>
                      <p className="truncate text-xs text-[var(--text-muted)]">{user.email}</p>
                      <Badge tone="accent" className="mt-1.5">
                        {roleLabels[user.role]}
                      </Badge>
                    </div>
                  </div>

                  <div className="mt-2 space-y-1">
                    {profileRoute && (
                      <Link
                        role="menuitem"
                        to={profileRoute}
                        onClick={() => setProfileMenuOpen(false)}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-[var(--text-ink)] transition-colors hover:bg-[var(--bg-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                      >
                        <UserRound size={16} className="text-[var(--accent-text)]" aria-hidden />
                        <span>My profile</span>
                      </Link>
                    )}

                    <button
                      type="button"
                      role="switch"
                      aria-checked={mode === 'dark'}
                      onClick={toggleMode}
                      className="flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-[var(--text-ink)] transition-colors hover:bg-[var(--bg-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                    >
                      <span className="flex items-center gap-2.5">
                        {mode === 'dark' ? (
                          <Moon size={16} className="text-[var(--accent-text)]" aria-hidden />
                        ) : (
                          <Sun size={16} className="text-[var(--accent-text)]" aria-hidden />
                        )}
                        <span>Dark mode</span>
                      </span>
                      <span
                        aria-hidden="true"
                        className={cn(
                          'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-200',
                          mode === 'dark'
                            ? 'border-transparent bg-[var(--accent-primary)]'
                            : 'border-[var(--border-strong)] bg-[var(--bg-subtle)]',
                        )}
                      >
                        <span
                          className={cn(
                            'inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform duration-200',
                            mode === 'dark' ? 'translate-x-[18px]' : 'translate-x-[2px]',
                          )}
                        />
                      </span>
                    </button>

                    <div className="my-1 h-px bg-[var(--border-warm)]" role="separator" />

                    <button
                      type="button"
                      role="menuitem"
                      disabled={signingOut}
                      onClick={() => void handleLogout()}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-[var(--color-danger-text)] transition-colors hover:bg-[var(--color-danger-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-danger)] disabled:opacity-50"
                    >
                      <LogOut size={16} aria-hidden />
                      <span>{signingOut ? 'Logging out...' : 'Log out'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main
          ref={mainRef}
          id="main-content"
          tabIndex={-1}
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden focus:outline-none"
        >
          {/* Keyed strictly on pathname so tab/filter/query changes never remount pages; animation ends with transform: none */}
          <div key={location.pathname} className="page-enter mx-auto w-full max-w-6xl px-3 pb-10 pt-5 sm:px-5 md:px-6">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
