import type { Row } from '../types/domain';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { list } from '../services/data';
import { PageHeader, LoadingSkeleton, ErrorState, StatusBadge, EmptyState } from '../components/ui';
import { ReferenceSelect } from '../components/RecordForm';
import { money } from '../lib/theme';
export default function History() {
  const [asset, setAsset] = useState('');
  const query = useQuery({
    queryKey: ['maintenance-timeline', asset],
    queryFn: async (): Promise<Row[]> => {
      const filters: Record<string, string> = asset ? { asset_id: asset } : {};
      const [requests, orders, plans] = await Promise.all(
        ['maintenance_requests', 'work_orders', 'pm_plans'].map((k) =>
          list(k, { filters, size: 100 }),
        ),
      );
      return [
        ...requests.rows.map((r) => ({
          ...r,
          type: 'Request',
          title: r.description,
          path: '/maintenance/requests/',
          date: r.created_at,
        })),
        ...orders.rows.map((r) => ({
          ...r,
          type: 'Work order',
          title: r.code,
          path: '/maintenance/work-orders/',
          date: r.finished_at ?? r.created_at,
        })),
        ...plans.rows.map((r) => ({
          ...r,
          type: 'PM plan',
          title: r.name,
          path: '/maintenance/preventive/',
          date: r.last_maintenance ?? r.created_at,
        })),
      ].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    },
  });
  return (
    <>
      <PageHeader
        title="Maintenance History"
        description="Requests, corrective repairs, and preventive maintenance in chronological order."
      />
      <section className="panel padded">
        <label>
          Filter by asset
          <ReferenceSelect
            field={{ key: 'asset_id', label: 'Asset', ref: 'assets' }}
            value={asset}
            onChange={setAsset}
          />
        </label>
        <p className="muted">
          Most recent 100 records per activity type. Use Reports to export complete history.
        </p>
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState />
        ) : query.data?.length ? (
          query.data.map((r) => (
            <article className="timeline-item" key={r.type + r.id}>
              <div className="section-heading">
                <StatusBadge value={r.type} />
                <time>{String(r.date ?? '').slice(0, 10)}</time>
              </div>
              <Link to={String(r.path) + r.id}>
                <h3>{r.title}</h3>
              </Link>
              {r.status && <StatusBadge value={r.status} />}
              <p className="muted">{r.repair_details ?? r.description ?? r.instructions}</p>
              {r.type === 'Work order' && (
                <p>
                  Recorded cost:{' '}
                  {money(
                    Number(
                      r.total_cost ??
                        Number(r.repair_cost ?? 0) +
                          Number(r.labor_cost ?? 0) +
                          Number(r.parts_cost ?? 0),
                    ),
                  )}{' '}
                  · Downtime: {Number(r.downtime_hours ?? 0)} hours
                </p>
              )}
            </article>
          ))
        ) : (
          <EmptyState />
        )}
      </section>
    </>
  );
}
