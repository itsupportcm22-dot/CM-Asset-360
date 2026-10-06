import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Boxes, Activity, Wrench, AlertTriangle, Plus } from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  CartesianGrid,
} from 'recharts';
import { PageHeader, MetricCard, StatusBadge, LoadingSkeleton, ErrorState } from '../components/ui';
import { list, rpc } from '../services/data';
import { isDemo } from '../lib/supabase';
import { useAuth } from '../app/auth';
import { can } from '../lib/permissions';
import Analytics from '../components/Analytics';
import type { Row } from '../types/domain';
const colors = ['#244b67', '#527b90', '#89a5ad', '#b9cbd0', '#b18b43'];
type Summary = {
  metrics: Record<string, number>;
  status: { name: string; value: number }[];
  category: { name: string; value: number }[];
  requests: Row[];
  upcoming: Row[];
  kpi: { mttr: number | null; downtime: number; cost: number };
};
export default function Dashboard() {
  const { grants } = useAuth();
  const query = useQuery({
    queryKey: ['dashboard'],
    queryFn: async (): Promise<Summary> => {
      if (!isDemo) return (await rpc('dashboard_summary')) as Summary;
      const [a, r, w, p, s, l] = await Promise.all(
        [
          'assets',
          'maintenance_requests',
          'work_orders',
          'pm_plans',
          'spare_parts',
          'software_licenses',
        ].map((k) => list(k, { size: 100 })),
      );
      const today = new Date().toISOString().slice(0, 10),
        soon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
      const count = (key: string) => a.rows.filter((r) => r.status === key).length;
      const closed = w.rows.filter(
        (r) =>
          ['Completed', 'Verified', 'Closed'].includes(String(r.status)) &&
          r.started_at &&
          r.finished_at,
      );
      const cats = await list('asset_categories', { size: 100 });
      return {
        metrics: {
          'Total Assets': a.count,
          'Active Assets': count('active'),
          'Assigned Assets': count('assigned'),
          'Under Maintenance': count('under maintenance'),
          'Open Requests': r.rows.filter(
            (r) => !['Closed', 'Cancelled', 'Resolved'].includes(String(r.status)),
          ).length,
          'Open Work Orders': w.rows.filter(
            (r) => !['Closed', 'Cancelled', 'Completed', 'Verified'].includes(String(r.status)),
          ).length,
          'Overdue PM': p.rows.filter((r) => r.active && String(r.next_maintenance) < today).length,
          'Low Stock': s.rows.filter((r) => Number(r.quantity) <= Number(r.minimum_quantity))
            .length,
          'Warranty Expiring': a.rows.filter(
            (r) =>
              r.warranty_end && String(r.warranty_end) >= today && String(r.warranty_end) <= soon,
          ).length,
          'License Expiring': l.rows.filter(
            (r) =>
              r.expiration_date &&
              String(r.expiration_date) >= today &&
              String(r.expiration_date) <= soon,
          ).length,
        },
        status: [...new Set(a.rows.map((r) => String(r.status)))].map((name) => ({
          name,
          value: count(name),
        })),
        category: cats.rows.map((c) => ({
          name: String(c.name),
          value: a.rows.filter((r) => r.category_id === c.id).length,
        })),
        requests: r.rows,
        upcoming: p.rows,
        kpi: {
          mttr: closed.length
            ? closed.reduce(
                (n, r) =>
                  n +
                  (new Date(String(r.finished_at)).getTime() -
                    new Date(String(r.started_at)).getTime()) /
                    3600000,
                0,
              ) / closed.length
            : null,
          downtime: w.rows.reduce((n, r) => n + Number(r.downtime_hours ?? 0), 0),
          cost: w.rows.reduce(
            (n, r) => n + Number(r.labor_cost ?? 0) + Number(r.repair_cost ?? 0),
            0,
          ),
        },
      };
    },
  });
  if (query.isLoading) return <LoadingSkeleton />;
  if (query.isError || !query.data) return <ErrorState retry={() => void query.refetch()} />;
  const data = query.data;
  return (
    <>
      <PageHeader
        title="Operations overview"
        description="Your assets and maintenance, in one clear view."
      >
        {can(grants, 'maintenance_requests', 'create') && (
          <Link className="button" to="/maintenance/requests/new">
            <Wrench size={16} />
            Report a problem
          </Link>
        )}
        {can(grants, 'assets', 'create') && (
          <Link className="button primary" to="/assets/new">
            <Plus size={17} />
            Register asset
          </Link>
        )}
      </PageHeader>
      <div className="overview-note">
        <span className="live-dot" />
        Workspace snapshot{' '}
        <span>
          {new Date().toLocaleDateString('en-GB', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })}
        </span>
      </div>
      <div className="metrics">
        {Object.entries(data.metrics).map(([label, value], i) => (
          <MetricCard
            key={label}
            label={label}
            value={value}
            icon={
              i === 0 ? (
                <Boxes size={19} />
              ) : i < 3 ? (
                <Activity size={19} />
              ) : i < 6 ? (
                <Wrench size={19} />
              ) : (
                <AlertTriangle size={19} />
              )
            }
            hint={i === 0 ? 'Across your accessible records' : undefined}
          />
        ))}
      </div>
      <div className="chart-grid">
        <section className="panel padded">
          <div className="section-heading">
            <h2>Asset portfolio</h2>
            <span className="muted">By category</span>
          </div>
          <div className="chart">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={data.category} layout="vertical" margin={{ left: 5, right: 25 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" allowDecimals={false} />
                <YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar
                  isAnimationActive={false}
                  dataKey="value"
                  fill="#315a73"
                  radius={[0, 4, 4, 0]}
                  barSize={22}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="panel padded">
          <div className="section-heading">
            <h2>Lifecycle status</h2>
            <Link to="/assets">
              <ArrowUpRight size={19} />
            </Link>
          </div>
          <div className="donut-layout">
            <ResponsiveContainer width="60%" height={250}>
              <PieChart>
                <Pie
                  isAnimationActive={false}
                  data={data.status}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={65}
                  outerRadius={90}
                  paddingAngle={3}
                >
                  {data.status.map((s, i) => (
                    <Cell key={s.name} fill={colors[i % colors.length]} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
            <div>
              {data.status.map((s, i) => (
                <p className="legend" key={s.name}>
                  <i style={{ background: colors[i % colors.length] }} />
                  {s.name}
                  <b>{s.value}</b>
                </p>
              ))}
            </div>
          </div>
        </section>
      </div>
      <div className="chart-grid">
        <section className="panel padded">
          <div className="section-heading">
            <h2>Recent maintenance requests</h2>
            <Link to="/maintenance/requests">View all →</Link>
          </div>
          {data.requests.length ? (
            data.requests.map((r) => (
              <Link className="activity-row" key={r.id} to={'/maintenance/requests/' + r.id}>
                <div>
                  <small>{r.code}</small>
                  <strong>{r.description}</strong>
                </div>
                <StatusBadge value={r.priority} />
              </Link>
            ))
          ) : (
            <p className="muted">No maintenance requests</p>
          )}
        </section>
        <section className="panel padded">
          <div className="section-heading">
            <h2>Upcoming preventive maintenance</h2>
            <Link to="/maintenance/calendar">Calendar →</Link>
          </div>
          {data.upcoming.map((p) => (
            <Link className="activity-row" key={p.id} to={'/maintenance/preventive/' + p.id}>
              <div>
                <strong>{p.name}</strong>
                <small>{p.recurrence}</small>
              </div>
              <StatusBadge value={String(p.next_maintenance)} />
            </Link>
          ))}
        </section>
      </div>
      <section className="kpi-strip">
        <div>
          <small>MEAN TIME TO REPAIR</small>
          <strong>
            {data.kpi.mttr === null ? 'No completed repairs' : data.kpi.mttr.toFixed(1) + ' h'}
          </strong>
        </div>
        <div>
          <small>RECORDED DOWNTIME</small>
          <strong>{data.kpi.downtime} h</strong>
        </div>
        <div>
          <small>DATA INTEGRITY</small>
          <strong>Calculated from recorded data</strong>
        </div>
      </section>
      <Analytics />
    </>
  );
}
