import { useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Button, Field, LoadingState, Notice, PasswordInput } from '../components/ui';
import { homePathFor, useSession } from '../features/auth/session';
import { AuthLayout } from '../layouts/AuthLayout';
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
    <AuthLayout
      title="Set your password"
      subtitle="Replace your temporary password (minimum 12 characters) before entering the workspace."
    >
      <div className="space-y-4">
        {error && <Notice tone="error">{error}</Notice>}

        <form onSubmit={onSubmit} className="space-y-4">
          <Field label="Temporary password" htmlFor="cp-current">
            <PasswordInput
              id="cp-current"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </Field>

          <Field label="New password" htmlFor="cp-new" hint="Use at least 12 characters.">
            <PasswordInput
              id="cp-new"
              required
              minLength={12}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>

          <Field label="Confirm new password" htmlFor="cp-confirm">
            <PasswordInput
              id="cp-confirm"
              required
              minLength={12}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </Field>

          <Button type="submit" className="w-full" loading={busy}>
            <span>{busy ? 'Updating password...' : 'Update password'}</span>
            {!busy && <ArrowRight size={16} className="arrow-slide-right shrink-0" aria-hidden />}
          </Button>
        </form>
      </div>
    </AuthLayout>
  );
}
