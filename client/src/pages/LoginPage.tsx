import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Button, Card, Field, Input, Notice } from '../components/ui';
import { homePathFor, useSession } from '../features/auth/session';
import { api, messageFor } from '../services/api';

export function LoginPage() {
  const { current, setUser } = useSession();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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
      const user = await api.login(email, password);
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
            <Input
              id="login-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>

          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? 'Signing in...' : 'Sign in'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
