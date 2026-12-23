import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '../components/ui';
import { AuthLayout } from '../layouts/AuthLayout';

export function NotFoundPage() {
  return (
    <AuthLayout
      title="Page not found"
      subtitle="The page you requested does not exist or has moved."
    >
      <div className="space-y-4">
        <p className="inline-flex rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wider text-[var(--accent-soft-text)]">
          404
        </p>
        <Link to="/login" className="block">
          <Button className="w-full">
            <span>Return to sign in</span>
            <ArrowRight size={16} className="arrow-slide-right shrink-0" aria-hidden />
          </Button>
        </Link>
      </div>
    </AuthLayout>
  );
}
