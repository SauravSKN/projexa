import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Field, Notice, PasswordInput } from '../components/ui';
import { useSession } from '../features/auth/session';
import { AuthLayout } from '../layouts/AuthLayout';
import { api, messageFor } from '../services/api';

function extractRecoveryToken(): string | null {
  if (typeof window === 'undefined') return null;
  const hashParams = new URLSearchParams(window.location.hash.slice(1));
  const queryParams = new URLSearchParams(window.location.search);
  const candidate =
    hashParams.get('token_hash') ||
    (hashParams.get('type') === 'recovery' ? hashParams.get('access_token') : null) ||
    queryParams.get('token_hash') ||
    queryParams.get('token');
  return candidate?.trim() || null;
}

export function ResetPasswordPage() {
  const [token] = useState<string | null>(extractRecoveryToken);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { setUser } = useSession();
  const navigate = useNavigate();

  useEffect(() => {
    if (window.location.hash || window.location.search) {
      window.history.replaceState(window.history.state, '', window.location.pathname);
    }
  }, []);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    if (password !== confirm) {
      setError('New passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.resetPassword(token, password);
      setUser(null);
      navigate('/login', { replace: true, state: { reset: true } });
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      title="Reset password"
      subtitle={
        token
          ? 'Choose a new password (minimum 12 characters) for your PROJEXA account.'
          : 'This reset link is missing or invalid. Request a new recovery link.'
      }
    >
      <div className="space-y-4">
        {error && <Notice tone="error">{error}</Notice>}

        {!token ? (
          <div className="space-y-3">
            <Link to="/forgot-password" className="block">
              <Button className="w-full">
                <span>Request a new link</span>
                <ArrowRight size={16} className="arrow-slide-right shrink-0" aria-hidden />
              </Button>
            </Link>
            <Link to="/login" className="block text-center text-xs font-medium text-[var(--accent-text)] hover:underline">
              Back to sign in
            </Link>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4">
            <Field label="New password" htmlFor="rp-new" hint="Use at least 12 characters.">
              <PasswordInput
                id="rp-new"
                autoComplete="new-password"
                required
                minLength={12}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>

            <Field label="Confirm new password" htmlFor="rp-confirm">
              <PasswordInput
                id="rp-confirm"
                autoComplete="new-password"
                required
                minLength={12}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </Field>

            <Button type="submit" className="w-full" loading={busy}>
              <span>{busy ? 'Resetting password...' : 'Reset password'}</span>
              {!busy && <ArrowRight size={16} className="arrow-slide-right shrink-0" aria-hidden />}
            </Button>
          </form>
        )}
      </div>
    </AuthLayout>
  );
}
