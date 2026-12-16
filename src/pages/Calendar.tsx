import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  addMonths,
  format,
  startOfMonth,
  startOfWeek,
  addDays,
  isSameMonth,
} from 'date-fns';
import { AlertTriangle, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { getMany, list, localToday, rpc } from '../services/data';
import { invalidateModule } from '../services/query-cache';
import { PageHeader, ErrorState, LoadingSkeleton, EmptyState } from '../components/ui';
import { can, friendlyError } from '../lib/permissions';
import { useAuth } from '../app/auth';
import { formatDate, t } from '../lib/locale';
import type { Row } from '../types/domain';

type CalEvent = {
  id: string;
  title: string;
  date: string;
  path: string;
  kind: 'pm' | 'pm-projected' | 'pm-overdue' | 'wo';
};

function stepPmDate(base: Date, recurrence: string, intervalDays: number): Date {
  const months: Record<string, number> = {
    monthly: 1,
    quarterly: 3,
    'six-monthly': 6,
    yearly: 12,
  };
  if (months[recurrence]) return addMonths(base, months[recurrence]);
  return addDays(base, recurrence === 'weekly' ? 7 : recurrence === 'custom' ? Math.max(1, intervalDays) : 1);
}

function projectPlanOccurrences(plan: Row, rangeStart: string, rangeEnd: string, today: string): CalEvent[] {
  if (!plan.active || !plan.next_maintenance) return [];
  const nextStr = String(plan.next_maintenance);
  const recurrence = String(plan.recurrence ?? 'monthly');
  const intervalDays = Number(plan.interval_days) || 30;
  const out: CalEvent[] = [];

  if (nextStr >= rangeStart && nextStr <= rangeEnd) {
    out.push({
      id: `${plan.id}:${nextStr}`,
      title: String(plan.name),
      date: nextStr,
      path: '/maintenance/preventive/' + plan.id,
      kind: nextStr < today ? 'pm-overdue' : 'pm',
    });
  }

  // Project upcoming recurring occurrences into future months (capped safely at 60 steps).
  let cursor = new Date(nextStr + 'T00:00:00');
  if (Number.isNaN(cursor.getTime())) return out;
  for (let i = 0; i < 60; i++) {
    cursor = stepPmDate(cursor, recurrence, intervalDays);
    const iso = format(cursor, 'yyyy-MM-dd');
    if (iso > rangeEnd) break;
    if (iso >= rangeStart) {
      out.push({
        id: `${plan.id}:${iso}`,
        title: `${String(plan.name)} (รอบล่วงหน้า)`,
        date: iso,
        path: '/maintenance/preventive/' + plan.id,
        kind: 'pm-projected',
      });
    }
  }
  return out;
}

export default function Calendar() {
  const [searchParams, setSearchParams] = useSearchParams();
  const monthParam = searchParams.get('month') ?? '';
  const month = useMemo(() => {
    if (/^\d{4}-\d{2}$/.test(monthParam)) {
      const parsed = new Date(monthParam + '-01T00:00:00');
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    return new Date();
  }, [monthParam]);
  const setMonth = (nextDate: Date) => {
    const next = new URLSearchParams(searchParams);
    next.set('month', format(nextDate, 'yyyy-MM'));
    setSearchParams(next, { replace: true });
  };
  const [typeFilter, setTypeFilter] = useState<'all' | 'pm' | 'wo'>('all');
  const [view, setView] = useState<'Month' | 'List'>(() =>
    typeof window !== 'undefined' && window.innerWidth <= 800 ? 'List' : 'Month',
  );
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const { grants } = useAuth();

  const canPlans = can(grants, 'pm_plans', 'view');
  const canOrders = can(grants, 'work_orders', 'view');

  // Fetch once and cache across month navigation instead of refetching 1,000 rows on every Next/Prev click!
  const query = useQuery({
    queryKey: ['calendar-source', canPlans, canOrders],
    staleTime: 60000,
    enabled: canPlans || canOrders,
    queryFn: async () => {
      const [p, w] = await Promise.all([
        canPlans ? list('pm_plans', { size: 500 }) : Promise.resolve({ rows: [] as Row[], count: 0 }),
        canOrders
          ? list('work_orders', { size: 500 })
          : Promise.resolve({ rows: [] as Row[], count: 0 }),
      ]);
      const assetIds = [
        ...new Set(
          w.rows.map((wo) => String(wo.asset_id ?? '')).filter(Boolean),
        ),
      ];
      const assets =
        assetIds.length && can(grants, 'assets', 'view')
          ? await getMany('assets', assetIds, 'id,code,name').catch(() => [] as Row[])
          : [];
      const assetNameMap = Object.fromEntries(
        assets.map((a) => [a.id, String(a.name ?? a.code ?? '')]),
      );
      return {
        plans: p.rows,
        orders: w.rows,
        assetNameMap,
        limited: p.count > 500 || w.count > 500,
      };
    },
  });

  const today = localToday();
  const start = startOfWeek(startOfMonth(month), { weekStartsOn: 1 });
  const gridDays = useMemo(() => Array.from({ length: 42 }, (_, i) => addDays(start, i)), [start]);
  const rangeStart = format(gridDays[0], 'yyyy-MM-dd');
  const rangeEnd = format(gridDays[41], 'yyyy-MM-dd');
  const monthPrefix = format(month, 'yyyy-MM');

  const allOverduePlans = useMemo(
    () =>
      (query.data?.plans ?? []).filter(
        (p) => Boolean(p.active) && Boolean(p.next_maintenance) && String(p.next_maintenance) < today,
      ),
    [query.data?.plans, today],
  );

  const events = useMemo(() => {
    if (!query.data) return [];
    const listEvents: CalEvent[] = [];
    if (typeFilter !== 'wo') {
      for (const plan of query.data.plans) {
        listEvents.push(...projectPlanOccurrences(plan, rangeStart, rangeEnd, today));
      }
    }
    if (typeFilter !== 'pm') {
      for (const wo of query.data.orders) {
        if (!wo.scheduled_date) continue;
        const d = String(wo.scheduled_date);
        if (d >= rangeStart && d <= rangeEnd) {
          const assetName = wo.asset_id ? query.data.assetNameMap[String(wo.asset_id)] : '';
          listEvents.push({
            id: 'wo:' + wo.id,
            title: assetName ? `${String(wo.code)} · ${assetName}` : String(wo.code),
            date: d,
            path: '/maintenance/work-orders/' + wo.id,
            kind: 'wo',
          });
        }
      }
    }
    return listEvents;
  }, [query.data, rangeStart, rangeEnd, today, typeFilter]);

  const monthEvents = useMemo(
    () =>
      events
        .filter((e) => e.date.startsWith(monthPrefix))
        .sort((a, b) => a.date.localeCompare(b.date)),
    [events, monthPrefix],
  );

  if (!canPlans && !canOrders) {
    return <EmptyState text="คุณไม่มีสิทธิ์เข้าถึงปฏิทินซ่อมบำรุง" />;
  }

  return (
    <>
      <PageHeader
        title="ปฏิทินซ่อมบำรุง"
        description="วางแผนงานล่วงหน้าและติดตามการบำรุงรักษาตามกำหนด (รวมการคาดการณ์รอบถัดไป)"
        breadcrumbs={[{ label: 'ซ่อมบำรุงและคลังอะไหล่' }, { label: 'ปฏิทินบำรุงรักษา' }]}
      >
        {can(grants, 'pm_plans', 'create') && (
          <Link className="button" to="/maintenance/preventive/new">
            <Plus size={15} />
            เพิ่มแผน PM
          </Link>
        )}
        {can(grants, 'pm_plans', 'create') && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const count = await rpc('generate_pm_orders');
                await invalidateModule(qc, 'pm_plans');
                await invalidateModule(qc, 'work_orders');
                toast.success(String(count) + ' ใบงานตามกำหนดถูกสร้างแล้ว');
              } catch (e) {
                toast.error(friendlyError(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'กำลังสร้างใบงาน…' : 'สร้างใบงานที่ถึงกำหนด'}
          </button>
        )}
      </PageHeader>
      {allOverduePlans.length > 0 && (
        <div
          className="pending-discovery-bar panel"
          role="status"
          style={{ marginBottom: 14 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <AlertTriangle size={18} />
            <span>
              มีแผนบำรุงรักษา (PM) เกินกำหนดค้างอยู่ทั้งหมด{' '}
              <strong>{allOverduePlans.length.toLocaleString('th-TH')}</strong> แผน (รวมเดือนก่อนหน้า)
            </span>
          </div>
          <Link className="button primary" to="/maintenance/preventive?__overdue=true">
            ดูแผน PM เกินกำหนดทั้งหมด →
          </Link>
        </div>
      )}
      <section className="panel padded">
        <div className="section-heading">
          <div className="actions">
            <button type="button" onClick={() => setMonth(addMonths(month, -1))}>
              ← ก่อนหน้า
            </button>
            <button type="button" onClick={() => setMonth(new Date())}>
              วันนี้
            </button>
            <h2 style={{ margin: '0 8px' }}>
              {month.toLocaleDateString('th-TH', { month: 'long', year: 'numeric' })}
            </h2>
            <button type="button" onClick={() => setMonth(addMonths(month, 1))}>
              ถัดไป →
            </button>
          </div>
          <div className="actions" style={{ flexWrap: 'wrap' }}>
            <span className="cal-legend">
              <i className="cal-dot pm" /> แผน PM
              <i className="cal-dot projected" /> รอบล่วงหน้า
              <i className="cal-dot overdue" /> เกินกำหนด
              <i className="cal-dot wo" /> ใบงานซ่อม
            </span>
            <select
              aria-label="กรองประเภทงานในปฏิทิน"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'all' | 'pm' | 'wo')}
            >
              <option value="all">ทุกประเภท</option>
              <option value="pm">เฉพาะแผน PM</option>
              <option value="wo">เฉพาะใบงานซ่อม</option>
            </select>
            <select
              aria-label="มุมมองปฏิทิน"
              value={view}
              onChange={(e) => setView(e.target.value as 'Month' | 'List')}
            >
              <option value="Month">รายเดือน</option>
              <option value="List">รายการ</option>
            </select>
          </div>
        </div>
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState retry={() => void query.refetch()} />
        ) : (
          <>
            {query.data?.limited && (
              <p className="notice">
                แสดง 500 รายการแรกต่อประเภท ดูตารางงานทั้งหมดได้ในหน้ารายการซ่อมบำรุง
              </p>
            )}
            {view === 'Month' ? (
              <div className="table-scroll">
                <div className="calendar">
                  {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
                    <b key={d}>{t(d)}</b>
                  ))}
                  {gridDays.map((day) => {
                    const iso = format(day, 'yyyy-MM-dd');
                    const isToday = iso === today;
                    return (
                      <div
                        key={iso}
                        className={
                          'calendar-day' +
                          (!isSameMonth(day, month) ? ' outside' : '') +
                          (isToday ? ' today' : '')
                        }
                      >
                        <span className={isToday ? 'today-pill' : ''}>{format(day, 'd')}</span>
                        {events
                          .filter((e) => e.date === iso)
                          .map((e) => (
                            <Link
                              key={e.id}
                              to={e.path}
                              title={e.title}
                              className={'cal-event cal-' + e.kind}
                            >
                              {e.title}
                            </Link>
                          ))}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : monthEvents.length ? (
              monthEvents.map((e) => (
                <Link className="activity-row" key={e.id} to={e.path}>
                  <div>
                    <span
                      className={
                        'badge ' +
                        (e.kind === 'pm-overdue'
                          ? 'red'
                          : e.kind === 'wo'
                            ? 'gold'
                            : e.kind === 'pm-projected'
                              ? 'slate'
                              : 'blue')
                      }
                    >
                      {e.kind === 'wo'
                        ? 'ใบงานซ่อม'
                        : e.kind === 'pm-overdue'
                          ? 'PM เกินกำหนด'
                          : e.kind === 'pm-projected'
                            ? 'PM รอบล่วงหน้า'
                            : 'แผน PM'}
                    </span>
                    <strong>{e.title}</strong>
                  </div>
                  <span>{formatDate(e.date)}</span>
                </Link>
              ))
            ) : (
              <EmptyState
                text={`ไม่มีกำหนดงานซ่อมบำรุงในเดือน ${month.toLocaleDateString('th-TH', { month: 'long', year: 'numeric' })}`}
              />
            )}
          </>
        )}
      </section>
    </>
  );
}
