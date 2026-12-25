import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { cva, type VariantProps } from 'class-variance-authority';
import { clsx } from 'clsx';
import { AlertCircle, AlertTriangle, CheckCircle2, Eye, EyeOff, Info, Loader2, Search, X } from 'lucide-react';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: Array<string | false | null | undefined>) {
  return twMerge(clsx(inputs));
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Hook that animates a numeric progress value from 0 to target on first load, respecting reduced motion. */
function useAnimatedPercent(target: number | null): number {
  const clamped = target === null ? 0 : Math.min(100, Math.max(0, target));
  const [displayed, setDisplayed] = useState<number>(() => (prefersReducedMotion() ? clamped : 0));

  useEffect(() => {
    if (prefersReducedMotion()) {
      setDisplayed(clamped);
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      setDisplayed(clamped);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [clamped]);

  return displayed;
}

export function ProjexaMark({ size = 28, className }: { size?: number; className?: string }) {
  const gradId = useId();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 36 36"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      className={cn('rounded-lg', className)}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4C1D95" />
          <stop offset="52%" stopColor="#6D28D9" />
          <stop offset="100%" stopColor="#DB2777" />
        </linearGradient>
      </defs>
      <rect width="36" height="36" rx="10" fill={`url(#${gradId})`} />
      <rect x="0.75" y="0.75" width="34.5" height="34.5" rx="9.25" stroke="rgba(255,255,255,0.24)" strokeWidth="1.5" />
      <path
        d="M11 26V10h7.7c3.3 0 5.6 1.9 5.6 5s-2.3 5-5.6 5h-4V26H11Zm3.7-9.2h3.7c1.4 0 2.3-.7 2.3-1.8s-.9-1.8-2.3-1.8h-3.7v3.6Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

const buttonVariants = cva(
  'arrow-cta btn-sig inline-flex items-center justify-center gap-2 rounded-xl font-medium select-none transition-[color,background-color,background-image,border-color,box-shadow,transform,opacity,filter] duration-[170ms] ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-canvas)] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 disabled:shadow-none disabled:transform-none',
  {
    variants: {
      variant: {
        primary:
          'btn-primary-surface btn-sig-primary border border-transparent text-[var(--accent-ink)] shadow-[0_2px_8px_rgba(30,27,46,0.12)] hover:-translate-y-[1px] hover:shadow-[var(--shadow-btn-hover)]',
        secondary:
          'border border-[var(--secondary-border)] bg-[var(--secondary-bg)] text-[var(--secondary-text)] shadow-[0_1px_2px_rgba(28,26,51,0.05)] hover:-translate-y-[1px] hover:border-[var(--card-hover-border)] hover:bg-[var(--secondary-hover)] hover:shadow-[var(--shadow-card)] active:bg-[var(--secondary-active)]',
        outline:
          'border border-[var(--accent-primary)] bg-[var(--tab-inactive-bg)] text-[var(--accent-text)] hover:-translate-y-[1px] hover:bg-[var(--accent-soft)] hover:shadow-[var(--shadow-card)] active:bg-[var(--bg-subtle-active)]',
        danger:
          'btn-danger-surface border border-transparent text-[var(--color-danger-ink)] shadow-[0_2px_8px_rgba(180,35,24,0.18)] hover:-translate-y-[1px] hover:shadow-[0_6px_16px_rgba(180,35,24,0.28)]',
        ghost:
          'border border-transparent bg-transparent text-[var(--text-ink)] hover:-translate-y-[1px] hover:border-[var(--border-warm)] hover:bg-[var(--surface-tinted)] hover:shadow-sm active:bg-[var(--bg-subtle-hover)]',
      },
      size: {
        sm: 'min-h-[2.125rem] shrink-0 px-3.5 py-1.5 text-sm',
        md: 'min-h-[2.5rem] shrink-0 px-4 py-2 text-sm',
        icon: 'btn-sig-icon h-9 w-9 shrink-0 rounded-xl',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  loading?: boolean;
}

export function Button({
  className,
  variant,
  size,
  loading = false,
  disabled,
  children,
  ...props
}: ButtonProps) {
  const isDisabled = Boolean(disabled || loading);
  const spinnerSize = size === 'sm' ? 14 : 16;

  return (
    <button
      aria-busy={loading || undefined}
      disabled={isDisabled}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    >
      {loading && <Loader2 size={spinnerSize} className="shrink-0 animate-spin" aria-hidden />}
      {size === 'icon' && loading ? null : children}
    </button>
  );
}

export function TabButton({
  active,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { active: boolean }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      className={cn(
        'btn-sig inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl border px-3.5 py-2 text-sm font-medium select-none transition-[color,background-color,background-image,border-color,box-shadow,transform,opacity,filter] duration-[170ms] ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-canvas)] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 disabled:shadow-none disabled:transform-none',
        active
          ? 'btn-primary-surface btn-sig-primary border-transparent text-[var(--accent-ink)] shadow-sm hover:-translate-y-[1px] hover:shadow-[var(--shadow-btn-hover)]'
          : 'border-[var(--border-warm)] bg-[var(--tab-inactive-bg)] text-[var(--text-ink)] backdrop-blur-sm hover:-translate-y-[1px] hover:border-[var(--card-hover-border)] hover:bg-[var(--bg-subtle)] hover:shadow-sm active:bg-[var(--bg-subtle-active)]',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export function Card({
  className,
  interactive = false,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & { interactive?: boolean }) {
  return (
    <div
      className={cn(
        'card-surface rounded-2xl border p-5',
        interactive && 'card-interactive cursor-pointer',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

const badgeTones = {
  neutral: 'bg-[var(--bg-subtle)] text-[var(--text-ink)] border-[var(--border-warm)]',
  accent: 'bg-[var(--accent-soft)] text-[var(--accent-soft-text)] border-[color:color-mix(in_srgb,var(--accent-border)_45%,transparent)]',
  success: 'bg-[var(--color-success-bg)] text-[var(--color-success)] border-[var(--color-success-border)]',
  warning: 'bg-[var(--color-warning-bg)] text-[var(--color-warning)] border-[var(--color-warning-border)]',
  danger: 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] border-[var(--color-danger-border)]',
  info: 'bg-[var(--color-info-bg)] text-[var(--color-info)] border-[var(--color-info-border)]',
};

export function Badge({
  tone = 'neutral',
  className,
  children,
}: {
  tone?: keyof typeof badgeTones;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium',
        badgeTones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Input({
  className,
  invalid,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return (
    <input
      aria-invalid={invalid || props['aria-invalid'] || undefined}
      className={cn(
        'h-10 w-full rounded-xl border bg-[var(--input-bg)] px-3.5 text-sm text-[var(--text-ink)] placeholder:text-[var(--text-muted)] transition-colors duration-150 focus-visible:outline-none',
        invalid
          ? 'border-[var(--color-danger)] focus-visible:border-[var(--color-danger)] focus-visible:ring-2 focus-visible:ring-[var(--color-danger)]/25'
          : 'border-[var(--border-strong)] focus-visible:border-[var(--accent-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]/20',
        className,
      )}
      {...props}
    />
  );
}

export function PasswordInput({
  className,
  invalid,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { invalid?: boolean }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input
        {...props}
        invalid={invalid}
        type={visible ? 'text' : 'password'}
        className={cn('pr-10', className)}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-ink)]"
      >
        {visible ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
      </button>
    </div>
  );
}

export function Select({
  className,
  children,
  invalid,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) {
  return (
    <select
      aria-invalid={invalid || props['aria-invalid'] || undefined}
      className={cn(
        'h-10 w-full rounded-xl border bg-[var(--input-bg)] px-3.5 text-sm text-[var(--text-ink)] transition-colors duration-150 focus-visible:outline-none',
        invalid
          ? 'border-[var(--color-danger)] focus-visible:border-[var(--color-danger)] focus-visible:ring-2 focus-visible:ring-[var(--color-danger)]/25'
          : 'border-[var(--border-strong)] focus-visible:border-[var(--accent-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]/20',
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
}

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }
>(function Textarea({ className, invalid, ...props }, ref) {
  return (
    <textarea
      ref={ref}
      aria-invalid={invalid || props['aria-invalid'] || undefined}
      className={cn(
        'min-h-[5rem] w-full rounded-xl border bg-[var(--input-bg)] p-3.5 text-sm text-[var(--text-ink)] placeholder:text-[var(--text-muted)] transition-colors duration-150 focus-visible:outline-none',
        invalid
          ? 'border-[var(--color-danger)] focus-visible:border-[var(--color-danger)] focus-visible:ring-2 focus-visible:ring-[var(--color-danger)]/25'
          : 'border-[var(--border-strong)] focus-visible:border-[var(--accent-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]/20',
        className,
      )}
      {...props}
    />
  );
});

export function SearchField({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="relative w-full">
      <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
      <Input {...props} type="search" className={cn('pl-9', className)} />
    </div>
  );
}

const modalStack: string[] = [];
const MODAL_EXIT_MS = 190;

const MODAL_SIZE_CLASS = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
} as const;

export function Modal({
  open,
  onClose,
  title,
  description,
  size = 'md',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  size?: keyof typeof MODAL_SIZE_CLASS;
  children: ReactNode;
}) {
  const modalId = useId();
  const titleId = `${modalId}-title`;
  const descId = `${modalId}-desc`;
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);

  // Preserve dialog content while the exit animation plays out even if caller clears state.
  const cachedContentRef = useRef<{
    title: string;
    description?: string;
    size: keyof typeof MODAL_SIZE_CLASS;
    children: ReactNode;
  }>({ title, description, size, children });

  if (open) {
    cachedContentRef.current = { title, description, size, children };
  }

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return;
    }
    if (!rendered) return;
    if (prefersReducedMotion()) {
      setRendered(false);
      setClosing(false);
      return;
    }
    setClosing(true);
    const timer = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, MODAL_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [open, rendered]);

  // Manage scroll lock, Escape stacking, and focus restore across open/close transitions.
  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    modalStack.push(modalId);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      const container = dialogRef.current;
      if (!container) return;
      if (!container.contains(document.activeElement)) {
        const firstFocusable = container.querySelector<HTMLElement>(
          'input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        firstFocusable?.focus();
      }
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== modalId) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      const idx = modalStack.lastIndexOf(modalId);
      if (idx !== -1) modalStack.splice(idx, 1);
      if (modalStack.length === 0) {
        document.body.style.overflow = prevOverflow;
      }
      previousFocusRef.current?.focus();
    };
  }, [open, modalId]);

  if (!rendered) return null;

  const stackIndex = Math.max(0, modalStack.indexOf(modalId));
  const content = open ? { title, description, size, children } : cachedContentRef.current;

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 flex items-center justify-center p-3 sm:p-4"
      style={{ zIndex: 50 + stackIndex * 10 }}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={content.description ? descId : undefined}
    >
      <div
        className={cn(
          'fixed inset-0 bg-[#0F0E1A]/55 backdrop-blur-[2px]',
          closing ? 'modal-overlay-out pointer-events-none' : 'modal-overlay-in',
        )}
        onClick={() => {
          if (!closing) onCloseRef.current();
        }}
      />
      <div
        ref={dialogRef}
        style={{ background: 'var(--card-glass-bg-strong)' }}
        className={cn(
          'relative z-10 flex max-h-[90vh] w-full flex-col rounded-3xl border border-[var(--card-glass-border)] p-5 shadow-[var(--shadow-modal)] backdrop-blur-xl sm:p-6',
          closing ? 'modal-panel-out pointer-events-none' : 'modal-panel-in',
          MODAL_SIZE_CLASS[content.size],
        )}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--border-warm)] pb-3.5">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold text-[var(--text-ink)]">
              {content.title}
            </h2>
            {content.description && (
              <p id={descId} className="mt-0.5 text-xs text-[var(--text-muted)]">
                {content.description}
              </p>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Close dialog"
            onClick={() => {
              if (!closing) onCloseRef.current();
            }}
          >
            <X size={18} />
          </Button>
        </div>
        <div className="mt-4 min-h-0 flex-1 overflow-y-auto pr-1">{content.children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function DataTable({
  label,
  headers,
  children,
}: {
  label: string;
  headers: string[];
  children: ReactNode;
}) {
  return (
    <div className="card-surface overflow-x-auto rounded-2xl border">
      <table aria-label={label} className="w-full border-collapse text-left text-sm">
        <thead className="border-b border-[var(--border-warm)] bg-[var(--bg-subtle)]/75 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
          <tr>
            {headers.map((h) => (
              <th key={h} scope="col" className="px-4 py-3">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border-warm)]">{children}</tbody>
      </table>
    </div>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  required,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-sm font-medium text-[var(--text-ink)]">
        {label}
        {required && (
          <span className="ml-0.5 text-[var(--color-danger)]" aria-hidden>
            *
          </span>
        )}
      </label>
      {children}
      {error && (
        <p role="alert" className="text-xs font-medium text-[var(--color-danger)]">
          {error}
        </p>
      )}
      {hint && !error && <p className="text-xs text-[var(--text-muted)]">{hint}</p>}
    </div>
  );
}

export function Notice({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'warning' | 'error' | 'success';
  children: ReactNode;
}) {
  const styles =
    tone === 'error'
      ? 'border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]'
      : tone === 'success'
        ? 'border-[var(--color-success-border)] bg-[var(--color-success-bg)] text-[var(--color-success)]'
        : tone === 'warning'
          ? 'border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning)]'
          : 'border-[var(--color-info-border)] bg-[var(--color-info-bg)] text-[var(--color-info)]';
  const Icon =
    tone === 'error'
      ? AlertCircle
      : tone === 'success'
        ? CheckCircle2
        : tone === 'warning'
          ? AlertTriangle
          : Info;
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('flex items-start gap-2.5 rounded-xl border p-3.5 text-sm', styles)}
    >
      <Icon size={17} className="mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function Avatar({ name, className }: { name: string; className?: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-warm)] bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent-soft-text)]',
        className,
      )}
    >
      {initials || 'U'}
    </span>
  );
}

export function LoadingState({ label = 'Loading...' }: { label?: string }) {
  return (
    <div className="flex min-h-[16rem] items-center justify-center gap-2.5 text-sm text-[var(--text-muted)]" role="status">
      <Loader2 size={18} className="animate-spin text-[var(--accent-primary)]" aria-hidden />
      <span>{label}</span>
    </div>
  );
}

export function ErrorState({
  title = 'Unable to load view',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <Card className="mx-auto max-w-lg space-y-3">
      <h2 className="text-base font-semibold text-[var(--text-ink)]">{title}</h2>
      <Notice tone="error">{message}</Notice>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </Card>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <Card className="flex flex-col items-start gap-2 border-dashed bg-[var(--bg-surface)] py-8">
      <h3 className="text-base font-semibold text-[var(--text-ink)]">{title}</h3>
      <p className="max-w-prose text-sm text-[var(--text-muted)]">{description}</p>
      {action && <div className="pt-2">{action}</div>}
    </Card>
  );
}

export function CircularProgress({
  value,
  label,
  size = 68,
  strokeWidth = 6,
  displayText,
  color = 'var(--accent-primary)',
  className,
}: {
  value: number | null;
  label: string;
  size?: number;
  strokeWidth?: number;
  displayText?: string;
  color?: string;
  className?: string;
}) {
  const animated = useAnimatedPercent(value);
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = value === null ? circumference : circumference * (1 - animated / 100);
  const text = displayText ?? (value === null ? 'N/A' : `${Math.round(Math.min(100, Math.max(0, value)))}%`);

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null ? undefined : Math.round(Math.min(100, Math.max(0, value)))}
      aria-valuetext={value === null ? 'N/A' : `${Math.round(Math.min(100, Math.max(0, value)))}%`}
      className={cn('relative inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--progress-track)"
          strokeWidth={strokeWidth}
        />
        {value !== null && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            className="progress-ring-transition"
          />
        )}
      </svg>
      <span
        className={cn(
          'absolute tabular-nums font-bold text-[var(--text-ink)]',
          size <= 56 ? 'text-[11px]' : text.length > 4 ? 'text-xs' : 'text-sm',
        )}
      >
        {text}
      </span>
    </div>
  );
}

export function ProgressBar({
  value,
  label,
  className,
  barClassName,
  onClick,
}: {
  value: number | null;
  label: string;
  className?: string;
  barClassName?: string;
  onClick?: () => void;
}) {
  const animated = useAnimatedPercent(value);
  const clamped = value === null ? null : Math.min(100, Math.max(0, value));
  const barInner = (
    <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--progress-track)] shadow-[inset_0_1px_2px_rgba(30,27,46,0.08)]">
      <div
        className={cn(
          'progress-fill-transition h-full rounded-full shadow-[0_1px_3px_rgba(30,27,46,0.16)]',
          barClassName,
        )}
        style={{
          width: `${clamped === null ? 0 : animated}%`,
          background:
            clamped === null
              ? undefined
              : 'linear-gradient(90deg, var(--ring-start) 0%, var(--ring-mid) 52%, var(--ring-end) 100%)',
        }}
      />
    </div>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={`${label}: ${clamped === null ? 'N/A' : `${Math.round(clamped)}%`} — View breakdown`}
        title="View breakdown"
        className={cn(
          'block w-full cursor-pointer rounded-full py-1 text-left transition-transform duration-150 hover:scale-[1.01] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2',
          className,
        )}
      >
        {barInner}
      </button>
    );
  }

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clamped === null ? undefined : Math.round(clamped)}
      aria-valuetext={clamped === null ? 'N/A' : `${Math.round(clamped)}%`}
      className={className}
    >
      {barInner}
    </div>
  );
}

export function VerticalTickMeter({
  label,
  value,
  ticks = 10,
  onClick,
}: {
  label: string;
  value: number | null;
  ticks?: number;
  onClick?: () => void;
}) {
  const animated = useAnimatedPercent(value);
  const clampedValue = value === null ? null : Math.min(100, Math.max(0, value));
  const filled = clampedValue === null ? 0 : Math.round((animated / 100) * ticks);

  const content = (
    <>
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-[var(--text-muted)]">{label}</span>
        <span className="tabular-nums font-semibold text-[var(--text-ink)]">
          {clampedValue === null ? 'N/A' : `${clampedValue}%`}
        </span>
      </div>
      <div className="flex gap-1.5" role="presentation">
        {Array.from({ length: ticks }, (_, idx) => {
          const pct = Math.round((idx / Math.max(1, ticks - 1)) * 100);
          return (
            <span
              key={idx}
              style={{
                transitionDelay: `${idx * 22}ms`,
                background:
                  idx < filled
                    ? pct < 50
                      ? `color-mix(in srgb, var(--ring-start) ${100 - pct * 2}%, var(--ring-mid))`
                      : `color-mix(in srgb, var(--ring-mid) ${100 - (pct - 50) * 2}%, var(--ring-end))`
                    : undefined,
              }}
              className={cn(
                'h-2.5 flex-1 rounded-full transition-colors duration-200 ease-out',
                idx < filled ? 'shadow-[0_1px_2px_rgba(30,27,46,0.14)]' : 'bg-[var(--progress-track)]',
              )}
            />
          );
        })}
      </div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={`${label}: ${clampedValue === null ? 'N/A' : `${clampedValue}%`} — View breakdown`}
        className="block w-full cursor-pointer space-y-1.5 rounded-xl p-1 text-left transition-colors hover:bg-[var(--bg-subtle)]/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2"
      >
        {content}
      </button>
    );
  }

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clampedValue === null ? undefined : Math.round(clampedValue)}
      aria-valuetext={clampedValue === null ? 'N/A' : `${clampedValue}%`}
      className="space-y-1.5"
    >
      {content}
    </div>
  );
}

export function WeightedCompositionBar({
  segments,
  onClick,
}: {
  segments: Array<{ key: string; label: string; weight: number; percent: number | null }>;
  onClick?: () => void;
}) {
  const [mounted, setMounted] = useState<boolean>(() => prefersReducedMotion());

  useEffect(() => {
    if (prefersReducedMotion()) {
      setMounted(true);
      return;
    }
    const raf = window.requestAnimationFrame(() => setMounted(true));
    return () => window.cancelAnimationFrame(raf);
  }, []);

  const segColors = [
    'bg-[var(--progress-seg-1)]',
    'bg-[var(--progress-seg-2)]',
    'bg-[var(--progress-seg-3)]',
  ];

  const barLabel = segments
    .map((s) => `${s.label} (${s.weight}% weight): ${s.percent === null ? 'N/A' : `${s.percent}%`}`)
    .join(', ');

  const barVisual = (
    <div
      className="flex h-3 w-full overflow-hidden rounded-full bg-[var(--progress-track)] shadow-[inset_0_1px_2px_rgba(30,27,46,0.08)]"
      role="img"
      aria-label={barLabel}
    >
      {segments.map((seg, idx) => {
        const fillRatio = seg.percent === null ? 0 : Math.min(100, Math.max(0, seg.percent)) / 100;
        const widthPct = mounted ? seg.weight * fillRatio : 0;
        return (
          <div
            key={seg.key}
            style={{ width: `${widthPct}%` }}
            className={cn(
              'progress-fill-transition h-full rounded-r-full shadow-[1px_0_3px_rgba(30,27,46,0.16)] first:rounded-l-full',
              segColors[idx] ?? segColors[0],
            )}
            title={`${seg.label} (${seg.weight}% weight): ${seg.percent === null ? 'N/A' : `${seg.percent}%`}`}
          />
        );
      })}
    </div>
  );

  return (
    <div className="space-y-2.5">
      {onClick ? (
        <button
          type="button"
          onClick={onClick}
          aria-label={`Weighted progress breakdown (${barLabel}) — Click to view details`}
          title="View breakdown"
          className="block w-full cursor-pointer rounded-full py-0.5 text-left transition-transform duration-150 hover:scale-[1.01] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2"
        >
          {barVisual}
        </button>
      ) : (
        barVisual
      )}
      <div className="grid grid-cols-3 gap-2 text-xs">
        {segments.map((seg, idx) => (
          <div
            key={seg.key}
            className="rounded-xl border border-[var(--border-warm)]/80 bg-[var(--bg-raised)]/80 px-2.5 py-2"
          >
            <p className="flex items-center gap-1.5 truncate text-[var(--text-muted)]">
              <span
                aria-hidden
                className={cn('inline-block h-2 w-2 shrink-0 rounded-full', segColors[idx] ?? segColors[0])}
              />
              <span className="truncate">
                {seg.label} ({seg.weight}%)
              </span>
            </p>
            <p className="mt-0.5 tabular-nums font-semibold text-[var(--text-ink)]">
              {seg.percent === null ? 'N/A' : `${seg.percent}%`}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
