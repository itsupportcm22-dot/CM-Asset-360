import type { Row } from '../types/domain';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { getMany, list } from '../services/data';
import { useAuth } from '../app/auth';
import { can } from '../lib/permissions';
import {
  PageHeader,
  LoadingSkeleton,
  ErrorState,
  StatusBadge,
  EmptyState,
  SearchInput,
} from '../components/ui';
import { ReferenceSelect } from '../components/RecordForm';
import { money } from '../lib/theme';
import { formatDate } from '../lib/locale';

type HistoryType = 'all' | 'Request' | 'Work order' | 'PM plan';

export default function History() {
  const { grants } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const asset = searchParams.get('asset') ?? '';
  const typeParam = (searchParams.get('type') as HistoryType) || 'all';
  const [search, setSearch] = useState('');

  const canRequests = can(grants, 'maintenance_requests', 'view');
  const canOrders = can(grants, 'work_orders', 'view');
  const canPlans = can(grants, 'pm_plans', 'view');
  const hasAnyPerm = canRequests || canOrders || canPlans;

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value && value !== 'all') next.set(key, value);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  };

  const query = useQuery({
    queryKey: ['maintenance-timeline', asset, canRequests, canOrders, canPlans],
    enabled: hasAnyPerm,
    queryFn: async (): Promise<{ items: Row[]; assetMap: Record<string, string> }> => {
      const filters: Record<string, string> = asset ? { asset_id: asset } : {};
      const [requests, orders, plans] = await Promise.all([
        canRequests
          ? list('maintenance_requests', { filters, size: 100 })
          : Promise.resolve({ rows: [] as Row[], count: 0 }),
        canOrders
          ? list('work_orders', { filters, size: 100 })
          : Promise.resolve({ rows: [] as Row[], count: 0 }),
        canPlans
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
        assetIds.length && can(grants, 'assets', 'view')
          ? await getMany('assets', assetIds, 'id,code,name')
          : [];
      const assetMap = Object.fromEntries(
        fetchedAssets.map((a) => [a.id, `${a.code ?? ''} · ${a.name ?? a.id}`]),
      );
      return { items, assetMap };
    },
  });

  const visibleItems = useMemo(() => {
    const rows = query.data?.items ?? [];
    const assetMap = query.data?.assetMap ?? {};
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (typeParam !== 'all' && r.type !== typeParam) return false;
      if (!q) return true;
      const assetLabel = r.asset_id ? (assetMap[String(r.asset_id)] ?? '') : '';
      return [r.code, r.title, r.issue_type, r.description, r.repair_details, r.instructions, assetLabel].some(
        (v) => v && String(v).toLowerCase().includes(q),
      );
    });
  }, [query.data, typeParam, search]);

  if (!hasAnyPerm) {
    return <EmptyState text="คุณไม่มีสิทธิ์เข้าถึงประวัติซ่อมบำรุง" />;
  }

  const hasFilters = Boolean(asset || typeParam !== 'all' || search.trim());

  return (
    <>
      <PageHeader
        title="ประวัติซ่อมบำรุง"
        description="ติดตามการแจ้งซ่อม งานแก้ไข และงานบำรุงรักษาตามลำดับเวลา"
        breadcrumbs={[{ label: 'ซ่อมบำรุงและคลังอะไหล่' }, { label: 'ประวัติซ่อมบำรุง' }]}
      />
      <section className="panel padded">
        <div className="filters import-module-bar">
          <div style={{ minWidth: 220, flex: '1 1 220px' }}>
            <SearchInput
              ariaLabel="ค้นหาประวัติซ่อมบำรุง"
              placeholder="ค้นหารหัส อาการ รายละเอียด หรือชื่อทรัพย์สิน…"
              value={search}
              onChange={setSearch}
            />
          </div>
          {can(grants, 'assets', 'view') && (
            <div className="field-group" style={{ minWidth: 240 }}>
              <label>กรองตามทรัพย์สิน</label>
              <ReferenceSelect
                compact
                field={{ key: 'asset_id', label: 'ทรัพย์สิน', ref: 'assets' }}
                value={asset}
                onChange={(v) => setParam('asset', v)}
              />
            </div>
          )}
          <label>
            ประเภทเหตุการณ์
            <select
              value={typeParam}
              onChange={(e) => setParam('type', e.target.value)}
            >
              <option value="all">ทุกประเภท</option>
              {canRequests && <option value="Request">รายการแจ้งซ่อม</option>}
              {canOrders && <option value="Work order">ใบงานซ่อม</option>}
              {canPlans && <option value="PM plan">แผนบำรุงรักษา (PM)</option>}
            </select>
          </label>
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setSearchParams({}, { replace: true });
              }}
            >
              ล้างตัวกรอง
            </button>
          )}
        </div>
        <p className="muted" style={{ marginTop: 10 }}>
          แสดง {visibleItems.length.toLocaleString('th-TH')} รายการ (สูงสุด 100 รายการล่าสุดต่อประเภท) ใช้หน้ารายงานเพื่อส่งออกประวัติทั้งหมด
        </p>
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState retry={() => void query.refetch()} />
        ) : visibleItems.length ? (
          visibleItems.map((r) => (
            <article className="timeline-item" key={String(r.type) + r.id}>
              <div className="section-heading">
                <div className="actions">
                  <StatusBadge value={r.type} />
                  {r.status && <StatusBadge value={r.status} />}
                  {r.asset_id && query.data?.assetMap[String(r.asset_id)] && (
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
          <EmptyState
            text={hasFilters ? 'ไม่พบประวัติซ่อมบำรุงที่ตรงกับตัวกรอง' : 'ยังไม่มีประวัติซ่อมบำรุงในระบบ'}
          >
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSearchParams({}, { replace: true });
                }}
              >
                ล้างตัวกรอง
              </button>
            )}
          </EmptyState>
        )}
      </section>
    </>
  );
}
