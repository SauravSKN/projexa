import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Button, Card, Field, Input, Notice, PasswordInput } from '../components/ui';
import { homePathFor, useSession } from '../features/auth/session';
import { api, messageFor } from '../services/api';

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
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-4">
      <Card className="w-full max-w-md space-y-5 p-6">
        <div className="flex items-center gap-3">
          <img src="/projexa-mark.svg" alt="" className="h-9 w-9 rounded-lg" />
          <div>
            <h1 className="text-xl font-bold text-[var(--text-ink)]">Sign in to PROJEXA</h1>
            <p className="text-xs text-[var(--text-muted)]">Institutional accounts are provisioned by your Administrator.</p>
          </div>
        </div>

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
            <Link to="/forgot-password" className="text-xs font-medium text-[var(--accent-primary)] hover:underline">
              Forgot password?
            </Link>
          </div>

          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? 'Signing in...' : 'Sign in'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
