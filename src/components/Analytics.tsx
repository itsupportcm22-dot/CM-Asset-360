import { useQuery } from '@tanstack/react-query';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { list, rpc } from '../services/data';
import { isDemo } from '../lib/supabase';
import { MetricCard, ErrorState, LoadingSkeleton } from './ui';
import type { Row } from '../types/domain';
type Series = { name: string; value: number }[];
type Analytics = {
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
    queryFn: async (): Promise<Analytics> => {
      if (!isDemo) return (await rpc('analytics_summary')) as Analytics;
      const [a, w, r, d] = await Promise.all(
        ['assets', 'work_orders', 'maintenance_requests', 'departments'].map((k) =>
          list(k, { size: 500 }),
        ),
      );
      const completed = w.rows.filter(
        (r) =>
          r.started_at &&
          r.finished_at &&
          ['Completed', 'Verified', 'Closed'].includes(String(r.status)),
      );
      const gaps: number[] = [];
      for (const asset of a.rows) {
        const dates = w.rows
          .filter((w) => w.asset_id === asset.id && w.started_at && !w.pm_schedule_id)
          .map((w) => new Date(String(w.started_at)).getTime())
          .sort();
        for (let i = 1; i < dates.length; i++) gaps.push((dates[i] - dates[i - 1]) / 3600000);
      }
      return {
        departments: group(a.rows, (r) =>
          String(d.rows.find((d) => d.id === r.department_id)?.name ?? 'Unassigned'),
        ),
        requests: group(r.rows, (r) => String(r.created_at).slice(0, 7)),
        costs: group(
          w.rows,
          (r) => String(r.created_at).slice(0, 7),
          (r) => Number(r.total_cost ?? Number(r.repair_cost ?? 0) + Number(r.labor_cost ?? 0)),
        ),
        workStatus: group(w.rows, (r) => String(r.status)),
        age: group(
          a.rows.filter((r) => r.purchase_date),
          (r) => {
            const years =
              (Date.now() - new Date(String(r.purchase_date)).getTime()) / (365.25 * 86400000);
            return years < 1
              ? '< 1 year'
              : years < 3
                ? '1–3 years'
                : years < 5
                  ? '3–5 years'
                  : '5+ years';
          },
        ),
        assetCosts: group(
          w.rows,
          (r) => String(a.rows.find((a) => a.id === r.asset_id)?.name ?? 'Unknown asset'),
          (r) => Number(r.total_cost ?? Number(r.repair_cost ?? 0) + Number(r.labor_cost ?? 0)),
        ),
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
        pmCompliance: null,
        downtime: w.rows.reduce((n, r) => n + Number(r.downtime_hours ?? 0), 0),
      };
    },
  });
  if (query.isLoading) return <LoadingSkeleton />;
  if (query.isError || !query.data) return <ErrorState />;
  const data = query.data;
  const charts: [
    keyof Pick<
      Analytics,
      'departments' | 'requests' | 'costs' | 'workStatus' | 'age' | 'assetCosts'
    >,
    string,
  ][] = [
    ['departments', 'Assets by department'],
    ['requests', 'Maintenance requests · last 12 months'],
    ['costs', 'Repair costs · last 12 months'],
    ['workStatus', 'Work orders by status'],
    ['age', 'Asset age distribution'],
    ['assetCosts', 'Maintenance cost per asset'],
  ];
  return (
    <>
      <div className="section-heading analytics-heading">
        <h2>Performance & reliability</h2>
        <span className="muted">Calculated from recorded events</span>
      </div>
      <div className="metrics reliability">
        <MetricCard
          label="Mean time to repair"
          value={data.mttr === null ? '—' : data.mttr.toFixed(1) + ' h'}
          hint="Start to finish, completed repairs"
        />
        <MetricCard
          label="Mean time between failures"
          value={data.mtbf === null ? '—' : data.mtbf.toFixed(1) + ' h'}
          hint="Requires repeated failures on the same asset"
        />
        <MetricCard
          label="PM compliance"
          value={data.pmCompliance === null ? '—' : data.pmCompliance + '%'}
          hint="Due schedules completed on time"
        />
        <MetricCard label="Recorded downtime" value={data.downtime + ' h'} />
      </div>
      <div className="chart-grid">
        {charts.map(([key, title]) => (
          <section className="panel padded" key={key}>
            <h2>{title}</h2>
            {data[key].length ? (
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={data[key]} margin={{ bottom: 30, left: 0, right: 15 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 10 }}
                    interval={0}
                    angle={-15}
                    textAnchor="end"
                  />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar
                    dataKey="value"
                    fill="#527b90"
                    isAnimationActive={false}
                    maxBarSize={38}
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <p className="muted">No recorded data for this measure.</p>
            )}
          </section>
        ))}
      </div>
      <p className="muted">
        A dash means there is insufficient recorded data. MTBF measures elapsed time between
        recorded corrective failures, including non-operating time.
      </p>
    </>
  );
}
