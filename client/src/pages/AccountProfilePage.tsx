import { useState } from 'react';
import { LogOut, ShieldCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { roleLabels } from '../../../packages/contracts';
import { Avatar, Badge, Button, Card } from '../components/ui';
import { useSession } from '../features/auth/session';
import { api } from '../services/api';

export function AccountProfilePage() {
  const { current, setUser } = useSession();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  if (current.state !== 'ready') return null;
  const user = current.user;

  async function handleLogout() {
    setSigningOut(true);
    try {
      await api.logout();
    } finally {
      setUser(null);
      setSigningOut(false);
      navigate('/login', { replace: true });
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[var(--text-ink)]">Account Profile</h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          Read-only institutional identity details and session controls.
        </p>
      </div>

      <Card className="flex items-center gap-4">
        <div className="scale-125 px-1">
          <Avatar name={user.fullName} />
        </div>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-bold text-[var(--text-ink)]">{user.fullName}</h2>
            <Badge tone="accent" className="gap-1">
              <ShieldCheck size={12} aria-hidden />
              {roleLabels[user.role]}
            </Badge>
          </div>
          <p className="text-sm text-[var(--text-muted)]">{user.email}</p>
        </div>
      </Card>

      <Card className="space-y-4">
        <h2 className="border-b border-[var(--border-warm)] pb-2 text-base font-semibold text-[var(--text-ink)]">
          Identity Details
        </h2>
        <div className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <p className="text-xs text-[var(--text-muted)]">Full Name</p>
            <p className="font-medium text-[var(--text-ink)]">{user.fullName}</p>
          </div>
          <div>
            <p className="text-xs text-[var(--text-muted)]">Institutional Email</p>
            <p className="font-medium text-[var(--text-ink)]">{user.email}</p>
          </div>
          <div>
            <p className="text-xs text-[var(--text-muted)]">Role</p>
            <p className="font-medium text-[var(--text-ink)]">{roleLabels[user.role]}</p>
          </div>
          <div>
            <p className="text-xs text-[var(--text-muted)]">Department</p>
            <p className="font-medium text-[var(--text-ink)]">{user.department ?? 'Institutional'}</p>
          </div>
        </div>
      </Card>

      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-ink)]">Account</h2>
          <p className="text-xs text-[var(--text-muted)]">
            End your authenticated PROJEXA session on this browser.
          </p>
        </div>
        <Button variant="secondary" disabled={signingOut} onClick={() => void handleLogout()}>
          <LogOut size={16} aria-hidden />
          {signingOut ? 'Signing out...' : 'Sign out'}
        </Button>
      </Card>
    </div>
  );
}
