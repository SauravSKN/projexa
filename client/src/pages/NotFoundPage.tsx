import { Link } from 'react-router-dom';
import { Button, Card } from '../components/ui';

export function NotFoundPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-4">
      <Card className="w-full max-w-md space-y-4 text-center">
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--accent-primary)]">404</p>
        <h1 className="text-2xl font-bold text-[var(--text-ink)]">Page not found</h1>
        <p className="text-sm text-[var(--text-muted)]">
          The page you requested does not exist or has moved.
        </p>
        <div className="pt-2">
          <Link to="/login">
            <Button>Return to sign in</Button>
          </Link>
        </div>
      </Card>
    </div>
  );
}
