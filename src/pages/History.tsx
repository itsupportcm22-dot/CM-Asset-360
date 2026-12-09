import type { Row } from '../types/domain';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { getMany, list } from '../services/data';
import { useAuth } from '../app/auth';
import { can } from '../lib/permissions';
import { PageHeader, LoadingSkeleton, ErrorState, StatusBadge, EmptyState } from '../components/ui';
import { ReferenceSelect } from '../components/RecordForm';
import { money } from '../lib/theme';
import { formatDate } from '../lib/locale';

export default function History() {
  const { grants } = useAuth();
  const [asset, setAsset] = useState('');

  const query = useQuery({
    queryKey: ['maintenance-timeline', asset, grants.length],
    queryFn: async (): Promise<{ items: Row[]; assetMap: Record<string, string> }> => {
      const filters: Record<string, string> = asset ? { asset_id: asset } : {};
      const [requests, orders, plans] = await Promise.all([
        can(grants, 'maintenance_requests', 'view')
          ? list('maintenance_requests', { filters, size: 100 })
          : Promise.resolve({ rows: [] as Row[], count: 0 }),
        can(grants, 'work_orders', 'view')
          ? list('work_orders', { filters, size: 100 })
          : Promise.resolve({ rows: [] as Row[], count: 0 }),
        can(grants, 'pm_plans', 'view')
          ? list('pm_plans', { filters, size: 100 })
          : Promise.resolve({ rows: [] as Row[], count: 0 }),
      ]);
      const items: Row[] = [
        ...requests.rows.map((r) => ({
          ...r,
          type: 'Request',
          title: r.description,
          path: '/maintenance/requests/',
          date: r.created_at ?? '',
        })),
        ...orders.rows.map((r) => ({
          ...r,
          type: 'Work order',
          title: r.code,
          path: '/maintenance/work-orders/',
          date: r.finished_at ?? r.created_at ?? '',
        })),
        ...plans.rows.map((r) => ({
          ...r,
          type: 'PM plan',
          title: r.name,
          path: '/maintenance/preventive/',
          date: r.last_maintenance ?? r.created_at ?? '',
        })),
      ].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

      const assetIds = items.map((r) => String(r.asset_id ?? '')).filter(Boolean);
      const fetchedAssets =
        assetIds.length && can(grants, 'assets', 'view') ? await getMany('assets', assetIds) : [];
      const assetMap = Object.fromEntries(
        fetchedAssets.map((a) => [a.id, `${a.code ?? ''} · ${a.name ?? a.id}`]),
      );
      return { items, assetMap };
    },
  });

  return (
    <>
      <PageHeader
        title="ประวัติซ่อมบำรุง"
        description="ติดตามการแจ้งซ่อม งานแก้ไข และงานบำรุงรักษาตามลำดับเวลา"
        breadcrumbs={[{ label: 'งานซ่อมบำรุง' }, { label: 'ประวัติซ่อมบำรุง' }]}
      />
      <section className="panel padded">
        {can(grants, 'assets', 'view') && (
          <label style={{ maxWidth: 420 }}>
            กรองตามทรัพย์สิน
            <ReferenceSelect
              field={{ key: 'asset_id', label: 'ทรัพย์สิน', ref: 'assets' }}
              value={asset}
              onChange={setAsset}
            />
          </label>
        )}
        <p className="muted" style={{ marginTop: 10 }}>
          แสดง 100 รายการล่าสุดต่อประเภท ใช้หน้ารายงานเพื่อส่งออกประวัติทั้งหมด
        </p>
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState retry={() => void query.refetch()} />
        ) : query.data?.items.length ? (
          query.data.items.map((r) => (
            <article className="timeline-item" key={String(r.type) + r.id}>
              <div className="section-heading">
                <div className="actions">
                  <StatusBadge value={r.type} />
                  {r.status && <StatusBadge value={r.status} />}
                  {r.asset_id && query.data.assetMap[String(r.asset_id)] && (
                    <Link className="muted" to={'/assets/' + r.asset_id}>
                      {query.data.assetMap[String(r.asset_id)]}
                    </Link>
                  )}
                </div>
                <time>{formatDate(r.date)}</time>
              </div>
              <Link to={String(r.path) + r.id}>
                <h3>
                  {r.type === 'Request'
                    ? `${String(r.code ?? '')}${r.issue_type ? ` · ${String(r.issue_type)}` : ''}` ||
                      String(r.title ?? 'รายการแจ้งซ่อม')
                    : r.title}
                </h3>
              </Link>
              {(() => {
                const detail = r.repair_details ?? r.description ?? r.instructions;
                return detail ? <p className="muted">{String(detail)}</p> : null;
              })()}
              {r.type === 'Work order' && (
                <p>
                  ค่าใช้จ่ายที่บันทึก:{' '}
                  {money(
                    Number(
                      r.total_cost ??
                        Number(r.repair_cost ?? 0) +
                          Number(r.labor_cost ?? 0) +
                          Number(r.parts_cost ?? 0),
                    ),
                  )}{' '}
                  · เวลาหยุดใช้งาน: {Number(r.downtime_hours ?? 0)} ชั่วโมง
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
