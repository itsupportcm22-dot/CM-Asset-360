import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { useState } from 'react';
import { rpc } from '../services/data';
import { isDemo } from '../lib/supabase';
import { PageHeader, StatusBadge, EmptyState, ErrorState, LoadingSkeleton } from '../components/ui';
import { useAlerts, read } from '../services/alerts';
export default function Notifications() {
  const query = useAlerts(),
    qc = useQueryClient();
  const [unread, setUnread] = useState(false);
  return (
    <>
      <PageHeader
        title="Notification center"
        description="Actionable alerts from your live operational records."
      >
        <label className="check-row">
          <input type="checkbox" checked={unread} onChange={(e) => setUnread(e.target.checked)} />
          Unread only
        </label>
      </PageHeader>
      <section className="panel padded">
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState />
        ) : !query.data?.length ? (
          <EmptyState text="You're up to date. No current alerts." />
        ) : (
          query.data
            .filter((r) => !unread || !r.is_read)
            .map((r) => (
              <article className="activity-row" key={r.id}>
                <div>
                  <StatusBadge value={r.kind} />
                  <Link to={String(r.link)}>
                    <strong>{r.name}</strong>
                  </Link>
                </div>
                <button
                  disabled={!!r.is_read}
                  onClick={async () => {
                    try {
                      if (isDemo) read.add(r.id);
                      else await rpc('read_alert', { p_key: r.id });
                      void qc.invalidateQueries({ queryKey: ['alerts'] });
                    } catch {
                      toast.error('Could not mark this alert as read.');
                    }
                  }}
                >
                  {r.is_read ? 'Read' : 'Mark as read'}
                </button>
              </article>
            ))
        )}
      </section>
    </>
  );
}
