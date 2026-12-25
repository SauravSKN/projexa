import { useState, type FormEvent } from 'react';
import { ArrowRight, ChartNoAxesCombined, ShieldCheck, UsersRound } from 'lucide-react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Button, Field, Input, Notice, PasswordInput } from '../components/ui';
import { homePathFor, useSession } from '../features/auth/session';
import { AuthLayout, type AuthHighlight } from '../layouts/AuthLayout';
import { api, messageFor } from '../services/api';

const LOGIN_HIGHLIGHTS: AuthHighlight[] = [
  {
    icon: UsersRound,
    title: 'Three Institutional Roles',
    detail: 'Dedicated portals for Student, Mentor, and Admin',
  },
  {
    icon: ShieldCheck,
    title: 'Verified Submissions & Reviews',
    detail: 'Faculty-supervised, audit-logged workflows',
  },
  {
    icon: ChartNoAxesCombined,
    title: 'Provisional Progress Tracking',
    detail: 'Tasks, submissions, and attendance — never redistributed',
  },
];

export function LoginPage() {
  const { current, setUser } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const resetSuccess = Boolean((location.state as { reset?: boolean } | null)?.reset);

  if (current.state === 'ready') {
    if (current.user.mustChangePassword) {
      return <Navigate to="/change-password" replace />;
    }
    return <Navigate to={homePathFor(current.user.role)} replace />;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const user = await api.login(email.trim(), password);
      setUser(user);
      navigate(user.mustChangePassword ? '/change-password' : homePathFor(user.role), { replace: true });
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      title="Sign in to PROJEXA"
      subtitle="Institutional accounts are provisioned by your Administrator."
      heroDescription="Manage teams, tasks, verified submissions, meetings, and provisional progress tracking in one unified institutional portal."
      highlights={LOGIN_HIGHLIGHTS}
    >
      <div className="space-y-4">
        {resetSuccess && <Notice tone="success">Password updated. Sign in with your new password.</Notice>}
        {error && <Notice tone="error">{error}</Notice>}

        <form onSubmit={onSubmit} className="space-y-4">
          <Field label="Institutional email" htmlFor="login-email">
            <Input
              id="login-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@institution.edu"
            />
          </Field>

          <Field label="Password" htmlFor="login-password">
            <PasswordInput
              id="login-password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>

          <div className="flex justify-end">
            <Link to="/forgot-password" className="text-xs font-medium text-[var(--accent-text)] hover:underline">
              Forgot password?
            </Link>
          </div>

          <Button type="submit" className="w-full" loading={busy}>
            <span>{busy ? 'Signing in...' : 'Sign in'}</span>
            {!busy && <ArrowRight size={16} className="arrow-slide-right shrink-0" aria-hidden />}
          </Button>
        </form>
      </div>
    </AuthLayout>
  );
}
