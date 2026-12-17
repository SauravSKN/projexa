import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Button, Card, Field, Input, LoadingState, Notice } from '../components/ui';
import { homePathFor, useSession } from '../features/auth/session';
import { api, messageFor } from '../services/api';

export function ChangePasswordPage() {
  const { current, setUser } = useSession();
  const navigate = useNavigate();
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (current.state === 'loading') return <LoadingState label="Checking session..." />;
  if (current.state === 'anonymous') return <Navigate to="/login" replace />;
  if (!current.user.mustChangePassword) return <Navigate to={homePathFor(current.user.role)} replace />;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (password !== confirm) {
      setError('New passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const updated = await api.changePassword(currentPassword, password);
      setUser(updated);
      navigate(homePathFor(updated.role), { replace: true });
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-4">
      <Card className="w-full max-w-md space-y-5 p-6">
        <div>
          <h1 className="text-xl font-bold text-[var(--text-ink)]">Set your password</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Replace your temporary password (minimum 12 characters) before entering the workspace.
          </p>
        </div>

        {error && <Notice tone="error">{error}</Notice>}

        <form onSubmit={onSubmit} className="space-y-4">
          <Field label="Temporary password" htmlFor="cp-current">
            <Input
              id="cp-current"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </Field>

          <Field label="New password" htmlFor="cp-new" hint="Use at least 12 characters.">
            <Input
              id="cp-new"
              type="password"
              required
              minLength={12}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>

          <Field label="Confirm new password" htmlFor="cp-confirm">
            <Input
              id="cp-confirm"
              type="password"
              required
              minLength={12}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </Field>

          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? 'Updating password...' : 'Update password'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
