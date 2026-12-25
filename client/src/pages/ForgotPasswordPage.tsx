import { useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, Field, Input, Notice } from '../components/ui';
import { AuthLayout } from '../layouts/AuthLayout';
import { api, messageFor } from '../services/api';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.forgotPassword(email.trim());
      setMessage(res.message);
      setSent(true);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      title="Forgot password"
      subtitle="Enter your institutional email to request a password reset link."
    >
      <div className="space-y-4">
        {error && <Notice tone="error">{error}</Notice>}

        {sent ? (
          <div className="space-y-4">
            <Notice tone="success">{message}</Notice>
            <p className="text-xs text-[var(--text-muted)]">
              In local development without hosted SMTP, the generated reset link is written to{' '}
              <code>.local-dev/recovery-outbox.json</code>.
            </p>
            <Link to="/login" className="block">
              <Button variant="secondary" className="w-full">
                Back to sign in
              </Button>
            </Link>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4">
            <Field label="Institutional email" htmlFor="forgot-email">
              <Input
                id="forgot-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@institution.edu"
              />
            </Field>

            <Button type="submit" className="w-full" loading={busy}>
              <span>{busy ? 'Sending request...' : 'Send reset link'}</span>
              {!busy && <ArrowRight size={16} className="arrow-slide-right shrink-0" aria-hidden />}
            </Button>

            <div className="text-center">
              <Link to="/login" className="text-xs font-medium text-[var(--accent-text)] hover:underline">
                Back to sign in
              </Link>
            </div>
          </form>
        )}
      </div>
    </AuthLayout>
  );
}
