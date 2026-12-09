import { useQuery } from '@tanstack/react-query';
import { subMonths, format } from 'date-fns';
import { Activity, CheckCircle2, Clock, PauseCircle } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { localToday, rpc } from '../services/data';
import { loadLocal } from '../services/local-store';
import { isDemo } from '../lib/supabase';
import { MetricCard, ErrorState, LoadingSkeleton } from './ui';
import type { Row } from '../types/domain';
import { t } from '../lib/locale';
import { money } from '../lib/theme';

type Series = { name: string; value: number }[];
type AnalyticsData = {
  departments: Series;
  requests: Series;
  costs: Series;
  workStatus: Series;
  age: Series;
  assetCosts: Series;
  mttr: number | null;
  mtbf: number | null;
  pmCompliance: number | null;
  downtime: number;
};

const group = (
  rows: Row[],
  name: (row: Row) => string,
  value: (row: Row) => number = () => 1,
): Series =>
  Object.entries(
    rows.reduce<Record<string, number>>((acc, r) => {
      const key = name(r);
      acc[key] = (acc[key] ?? 0) + value(r);
      return acc;
    }, {}),
  ).map(([name, value]) => ({ name, value }));

export default function Analytics() {
  const query = useQuery({
    queryKey: ['analytics'],
    queryFn: async (): Promise<AnalyticsData> => {
      if (!isDemo) return (await rpc('analytics_summary')) as AnalyticsData;
      const tables = (await loadLocal()).tables;
      const assets = tables.assets ?? [];
      const orders = tables.work_orders ?? [];
      const requests = tables.maintenance_requests ?? [];
      const departments = tables.departments ?? [];
      const today = localToday();

      const completed = orders.filter(
        (r) =>
          r.started_at &&
          r.finished_at &&
          ['Completed', 'Verified', 'Closed'].includes(String(r.status)),
      );
      const gaps: number[] = [];
      for (const asset of assets) {
        const dates = orders
          .filter((w) => w.asset_id === asset.id && w.started_at && !w.pm_schedule_id && !w.pm_plan_id)
          .map((w) => new Date(String(w.started_at)).getTime())
          .sort((a, b) => a - b);
        for (let i = 1; i < dates.length; i++) {
          const diff = (dates[i] - dates[i - 1]) / 3600000;
          if (diff > 0) gaps.push(diff);
        }
      }
      // Compute PM compliance in local mode from PM work orders due on or before today.
      const duePmOrders = orders.filter(
        (w) => (w.pm_plan_id || w.pm_schedule_id) && w.scheduled_date && String(w.scheduled_date) <= today,
      );
      const onTimePm = duePmOrders.filter(
        (w) =>
          w.finished_at &&
          String(w.finished_at).slice(0, 10) <= String(w.scheduled_date),
      );
      const pmCompliance = duePmOrders.length
        ? Math.round((1000 * onTimePm.length) / duePmOrders.length) / 10
        : null;

      const twelveMonthsAgo = format(subMonths(new Date(), 11), 'yyyy-MM');
      const ageOrder = ['< 1 year', '1–3 years', '3–5 years', '5+ years'];

      return {
        departments: group(assets, (r) =>
          String(departments.find((d) => d.id === r.department_id)?.name ?? 'Unassigned'),
        ),
        requests: group(
          requests.filter((r) => String(r.created_at ?? '').slice(0, 7) >= twelveMonthsAgo),
          (r) => String(r.created_at).slice(0, 7),
        ).sort((a, b) => a.name.localeCompare(b.name)),
        costs: group(
          orders.filter((r) => String(r.created_at ?? '').slice(0, 7) >= twelveMonthsAgo),
          (r) => String(r.created_at).slice(0, 7),
          (r) =>
            Number(
              r.total_cost ??
                Number(r.repair_cost ?? 0) + Number(r.labor_cost ?? 0) + Number(r.parts_cost ?? 0),
            ),
        ).sort((a, b) => a.name.localeCompare(b.name)),
        workStatus: group(orders, (r) => String(r.status)),
        age: group(
          assets.filter((r) => r.purchase_date),
          (r) => {
            const years =
              (Date.now() - new Date(String(r.purchase_date) + 'T00:00:00').getTime()) /
              (365.25 * 86400000);
            return years < 1
              ? '< 1 year'
              : years < 3
                ? '1–3 years'
                : years < 5
                  ? '3–5 years'
                  : '5+ years';
          },
        ).sort((a, b) => ageOrder.indexOf(a.name) - ageOrder.indexOf(b.name)),
        assetCosts: group(
          orders,
          (r) => String(assets.find((a) => a.id === r.asset_id)?.name ?? 'Unknown asset'),
          (r) =>
            Number(
              r.total_cost ??
                Number(r.repair_cost ?? 0) + Number(r.labor_cost ?? 0) + Number(r.parts_cost ?? 0),
            ),
        )
          .sort((a, b) => b.value - a.value)
          .slice(0, 10),
        mttr: completed.length
          ? completed.reduce(
              (n, r) =>
                n +
                (new Date(String(r.finished_at)).getTime() -
                  new Date(String(r.started_at)).getTime()) /
                  3600000,
              0,
            ) / completed.length
          : null,
        mtbf: gaps.length ? gaps.reduce((n, v) => n + v, 0) / gaps.length : null,
        pmCompliance,
        downtime: orders.reduce((n, r) => n + Number(r.downtime_hours ?? 0), 0),
      };
    },
  });

  if (query.isLoading) return <LoadingSkeleton />;
  if (query.isError || !query.data) return <ErrorState retry={() => void query.refetch()} />;

  const data = query.data;
  const charts: [
    keyof Pick<
      AnalyticsData,
      'departments' | 'requests' | 'costs' | 'workStatus' | 'age' | 'assetCosts'
    >,
    string,
  ][] = [
    ['departments', 'ทรัพย์สินแยกตามแผนก'],
    ['requests', 'รายการแจ้งซ่อม · 12 เดือนล่าสุด'],
    ['costs', 'ค่าซ่อม · 12 เดือนล่าสุด'],
    ['workStatus', 'ใบงานซ่อมแยกตามสถานะ'],
    ['age', 'อายุทรัพย์สิน'],
    ['assetCosts', 'ค่าบำรุงรักษาต่อทรัพย์สิน (สูงสุด 10 อันดับ)'],
  ];

  return (
    <>
      <div className="section-heading analytics-heading">
        <h2>ประสิทธิภาพและความน่าเชื่อถือ</h2>
        <span className="muted">คำนวณจากเหตุการณ์ที่บันทึก</span>
      </div>
      <div className="metrics reliability">
        <MetricCard
          label="เวลาเฉลี่ยในการซ่อม (MTTR)"
          value={data.mttr === null ? '—' : data.mttr.toFixed(1) + ' ชม.'}
          hint="ตั้งแต่เริ่มจนเสร็จ สำหรับงานซ่อมที่เสร็จสิ้น"
          icon={<Clock size={15} />}
        />
        <MetricCard
          label="เวลาเฉลี่ยระหว่างการขัดข้อง (MTBF)"
          value={data.mtbf === null ? '—' : data.mtbf.toFixed(1) + ' ชม.'}
          hint="ต้องมีการขัดข้องซ้ำของทรัพย์สินเดียวกัน"
          icon={<Activity size={15} />}
        />
        <MetricCard
          label="อัตราบำรุงรักษาตามกำหนด"
          value={data.pmCompliance === null ? '—' : data.pmCompliance + '%'}
          hint="งานถึงกำหนดที่เสร็จตรงเวลา"
          tone={data.pmCompliance !== null && data.pmCompliance >= 85 ? 'ok' : 'default'}
          icon={<CheckCircle2 size={15} />}
        />
        <MetricCard
          label="เวลาหยุดใช้งานที่บันทึก"
          value={data.downtime + ' ชม.'}
          hint="รวมเวลาหยุดเครื่องจากใบงานซ่อม"
          icon={<PauseCircle size={15} />}
        />
      </div>
      <div className="chart-grid">
        {charts.map(([key, title]) => {
          const isMoney = key === 'costs' || key === 'assetCosts';
          return (
            <section className="panel padded" key={key}>
              <h2>{title}</h2>
              {data[key].length ? (
                <ResponsiveContainer width="100%" height={210}>
                  <BarChart
                    data={data[key].map((s) => ({ ...s, name: t(s.name) }))}
                    margin={{ bottom: 34, left: 4, right: 12 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 10.5 }}
                      interval={0}
                      angle={-20}
                      textAnchor="end"
                      height={50}
                      tickFormatter={(v: string) => (v.length > 16 ? v.slice(0, 15) + '…' : v)}
                    />
                    <YAxis
                      tick={{ fontSize: 10.5 }}
                      allowDecimals={!isMoney ? false : undefined}
                      tickFormatter={(v: number) =>
                        isMoney ? (v >= 1000 ? (v / 1000).toFixed(0) + 'k' : String(v)) : String(v)
                      }
                    />
                    <Tooltip
                      formatter={(val) =>
                        isMoney ? money(Number(val ?? 0)) : String(val ?? '')
                      }
                    />
                    <Bar
                      dataKey="value"
                      name={isMoney ? 'ค่าใช้จ่าย' : 'จำนวน'}
                      fill="var(--chart-2)"
                      isAnimationActive={false}
                      maxBarSize={32}
                      radius={[3, 3, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <p className="muted">ยังไม่มีข้อมูลสำหรับตัวชี้วัดนี้</p>
              )}
            </section>
          );
        })}
      </div>
      <p className="muted">
        เครื่องหมายขีดหมายถึงข้อมูลยังไม่เพียงพอ ค่า MTBF วัดเวลาระหว่างการขัดข้องที่บันทึก
        รวมช่วงเวลาที่ไม่ได้ใช้งาน
      </p>
    </>
  );
}
