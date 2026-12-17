import { useEffect, useState } from 'react';
import { Badge, Card, EmptyState, ErrorState, LoadingState } from '../components/ui';
import { useSession } from '../features/auth/session';
import { api, messageFor } from '../services/api';
import type { HealthResponse } from '../../../packages/contracts';

export function WorkspacePlaceholderPage({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  const { current } = useSession();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api
      .health(controller.signal)
      .then((res) => {
        setHealth(res);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(messageFor(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [title]);

  if (loading) return <LoadingState label="Loading workspace foundation..." />;
  if (error) return <ErrorState message={error} onRetry={() => window.location.reload()} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[var(--text-ink)]">{title}</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">{description}</p>
        </div>
        {health && <Badge tone="success">API & DB {health.status}</Badge>}
      </div>

      <Card className="space-y-2">
        <p className="text-sm font-medium text-[var(--text-ink)]">Phase 01 Foundation Active</p>
        <p className="text-sm text-[var(--text-muted)]">
          Signed in as <span className="font-medium text-[var(--text-ink)]">{current.user?.fullName}</span> (
          {current.user?.role}). Active database roles:{' '}
          <span className="tabular-nums font-medium text-[var(--text-ink)]">{health?.roles.join(', ')}</span>.
        </p>
      </Card>

      <EmptyState
        title="Module scheduled for upcoming phase"
        description="This route is wired into the unified three-role application shell. Domain workflows will be implemented cleanly starting in Phase 02."
      />
    </div>
  );
}
