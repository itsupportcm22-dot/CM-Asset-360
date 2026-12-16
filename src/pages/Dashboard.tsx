import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { addDays, format } from 'date-fns';
import {
  ArrowRight,
  ArrowUpRight,
  Boxes,
  Building2,
  CheckCircle2,
  UserCheck,
  Wrench,
  ClipboardList,
  CalendarClock,
  PackageOpen,
  ShieldAlert,
  KeyRound,
  Plus,
  Radar,
  Monitor,
  Hammer,
} from 'lucide-react';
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
import { all, list, localToday, rpc } from '../services/data';
import { loadLocal } from '../services/local-store';
import { isDemo } from '../lib/supabase';
import { useAuth } from '../app/auth';
import { can } from '../lib/permissions';
import Analytics from '../components/Analytics';
import type { Row } from '../types/domain';
import { formatDate, t } from '../lib/locale';
import { money } from '../lib/theme';

const statusColorMap: Record<string, string> = {
  active: 'var(--status-active)',
  assigned: 'var(--status-assigned)',
  'under maintenance': 'var(--status-maintenance)',
  'in stock': 'var(--status-stock)',
  received: 'var(--chart-3)',
  loaned: 'var(--status-loaned)',
  damaged: 'var(--status-danger)',
  lost: 'var(--status-danger)',
  disposed: 'var(--muted)',
  retired: 'var(--muted)',
};
const fallbackColors = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
];

const heroMetricKeys = [
  'Total Assets',
  'Active Assets',
  'Assigned Assets',
  'Under Maintenance',
] as const;

const alertMetricKeys = [
  'Open Requests',
  'Open Work Orders',
  'Overdue PM',
  'Low Stock',
  'Warranty Expiring',
  'License Expiring',
] as const;

const metricMeta: Record<
  string,
  {
    to?: string;
    perm?: string;
    warnWhenPositive?: boolean;
    dangerWhenPositive?: boolean;
    orgWide?: boolean;
  }
> = {
  'Total Assets': { to: '/assets', perm: 'assets' },
  'Active Assets': { to: '/assets?status=active', perm: 'assets' },
  'Assigned Assets': { to: '/assets?status=assigned', perm: 'assets' },
  'Under Maintenance': {
    to: '/assets?status=under+maintenance',
    perm: 'assets',
    warnWhenPositive: true,
  },
  'Open Requests': {
    to: '/maintenance/requests?__open=true',
    perm: 'maintenance_requests',
    warnWhenPositive: true,
  },
  'Open Work Orders': {
    to: '/maintenance/work-orders?__open=true',
    perm: 'work_orders',
    warnWhenPositive: true,
  },
  'Overdue PM': {
    to: '/maintenance/preventive?__overdue=true',
    perm: 'pm_plans',
    dangerWhenPositive: true,
  },
  'Low Stock': {
    to: '/inventory/low-stock',
    perm: 'spare_parts',
    dangerWhenPositive: true,
    orgWide: true,
  },
  'Warranty Expiring': {
    to: '/warranty?__warranty=30',
    perm: 'warranties',
    warnWhenPositive: true,
  },
  'License Expiring': {
    to: '/licenses?__expiring=30',
    perm: 'software_licenses',
    warnWhenPositive: true,
    orgWide: true,
  },
};

function metricIconFor(key: string) {
  switch (key) {
    case 'Total Assets':
      return <Boxes size={15} />;
    case 'Active Assets':
      return <CheckCircle2 size={15} />;
    case 'Assigned Assets':
      return <UserCheck size={15} />;
    case 'Under Maintenance':
      return <Wrench size={15} />;
    case 'Open Requests':
      return <ClipboardList size={14} />;
    case 'Open Work Orders':
      return <Hammer size={14} />;
    case 'Overdue PM':
      return <CalendarClock size={14} />;
    case 'Low Stock':
      return <PackageOpen size={14} />;
    case 'Warranty Expiring':
      return <ShieldAlert size={14} />;
    case 'License Expiring':
      return <KeyRound size={14} />;
    default:
      return <Boxes size={15} />;
  }
}

type Summary = {
  metrics: Record<string, number>;
  status: { name: string; value: number }[];
  category: { name: string; value: number }[];
  requests: Row[];
  upcoming: Row[];
  kpi: { mttr: number | null; downtime: number; cost: number };
  totalPurchaseValue?: number;
};

function settingInt(settings: Row[], name: string, fallback: number): number {
  const parsed = Number(settings.find((s) => s.name === name)?.value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function buildSummaryFromRows(input: {
  assets: Row[];
  requests: Row[];
  workOrders: Row[];
  pmPlans: Row[];
  spareParts: Row[];
  licenses: Row[];
  warranties: Row[];
  cats: Row[];
  settings: Row[];
  siteScoped: boolean;
}): Summary {
  const {
    assets,
    requests,
    workOrders,
    pmPlans,
    spareParts,
    licenses,
    warranties,
    cats,
    settings,
    siteScoped,
  } = input;

  const warrantyDays = settingInt(settings, 'warranty_warning_days', 30);
  const licenseDays = settingInt(settings, 'license_warning_days', 30);
  const today = localToday();
  const warrantySoon = format(addDays(new Date(), warrantyDays), 'yyyy-MM-dd');
  const licenseSoon = format(addDays(new Date(), licenseDays), 'yyyy-MM-dd');

  const countStatus = (key: string) => assets.filter((r) => r.status === key).length;
  const closed = workOrders.filter(
    (r) =>
      ['Completed', 'Verified', 'Closed'].includes(String(r.status)) &&
      r.started_at &&
      r.finished_at,
  );
  const expiringPrimary = assets.filter(
    (r) =>
      r.warranty_end &&
      String(r.warranty_end) >= today &&
      String(r.warranty_end) <= warrantySoon,
  ).length;
  const expiringExtended = warranties.filter(
    (w) => w.end_date && String(w.end_date) >= today && String(w.end_date) <= warrantySoon,
  ).length;

  const categoryCounts = cats
    .map((c) => ({
      name: String(c.name),
      value: assets.filter((r) => r.category_id === c.id).length,
    }))
    .filter((c) => !siteScoped || c.value > 0);
  const uncategorized = assets.filter((r) => !r.category_id).length;
  if (siteScoped && uncategorized > 0) {
    categoryCounts.push({ name: 'ยังไม่ระบุหมวดหมู่', value: uncategorized });
  }

  return {
    metrics: {
      'Total Assets': assets.length,
      'Active Assets': countStatus('active'),
      'Assigned Assets': countStatus('assigned'),
      'Under Maintenance': countStatus('under maintenance'),
      'Open Requests': requests.filter(
        (r) => !['Closed', 'Cancelled', 'Resolved'].includes(String(r.status)),
      ).length,
      'Open Work Orders': workOrders.filter(
        (r) => !['Closed', 'Cancelled', 'Completed', 'Verified'].includes(String(r.status)),
      ).length,
      'Overdue PM': pmPlans.filter((r) => r.active && String(r.next_maintenance) < today).length,
      'Low Stock': spareParts.filter((r) => Number(r.quantity) <= Number(r.minimum_quantity))
        .length,
      'Warranty Expiring': expiringPrimary + expiringExtended,
      'License Expiring': licenses.filter(
        (r) =>
          r.expiration_date &&
          String(r.expiration_date) >= today &&
          String(r.expiration_date) <= licenseSoon,
      ).length,
    },
    status: [...new Set(assets.map((r) => String(r.status)))].map((name) => ({
      name,
      value: countStatus(name),
    })),
    category: categoryCounts,
    requests: [...requests]
      .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))
      .slice(0, 5),
    upcoming: [...pmPlans]
      .filter((p) => p.active)
      .sort((a, b) =>
        String(a.next_maintenance ?? '').localeCompare(String(b.next_maintenance ?? '')),
      )
      .slice(0, 5),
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
      downtime: workOrders.reduce((n, r) => n + Number(r.downtime_hours ?? 0), 0),
      cost: workOrders.reduce(
        (n, r) =>
          n +
          Number(
            r.total_cost ??
              Number(r.labor_cost ?? 0) + Number(r.repair_cost ?? 0) + Number(r.parts_cost ?? 0),
          ),
        0,
      ),
    },
    totalPurchaseValue: assets.reduce((sum, a) => sum + (Number(a.purchase_price ?? 0) || 0), 0),
  };
}

export default function Dashboard() {
  const { grants } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedSiteId = searchParams.get('site_id') ?? '';
  const setSelectedSiteId = (nextId: string) => {
    const next = new URLSearchParams(searchParams);
    if (nextId) next.set('site_id', nextId);
    else next.delete('site_id');
    setSearchParams(next, { replace: true });
  };
  const [isNarrow, setIsNarrow] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false,
  );
  useEffect(() => {
    const onResize = () => setIsNarrow(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const sitesQuery = useQuery({
    queryKey: ['dashboard-sites'],
    staleTime: 300_000,
    queryFn: () => all('sites', { select: 'id,name', sort: 'name', ascending: true }).catch(() => [] as Row[]),
  });

  const categoriesQuery = useQuery({
    queryKey: ['dashboard-categories'],
    enabled: can(grants, 'assets', 'view'),
    staleTime: 300_000,
    queryFn: () => all('asset_categories', { select: 'id,name' }).catch(() => [] as Row[]),
  });

  const query = useQuery({
    queryKey: ['dashboard', selectedSiteId],
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<Summary> => {
      if (!isDemo) {
        return (await rpc(
          'dashboard_summary',
          selectedSiteId ? { p_site_id: selectedSiteId } : {},
        )) as Summary;
      }

      const tables = (await loadLocal()).tables;
      const allAssets = tables.assets ?? [];
      const allDepts = tables.departments ?? [];
      const assets = selectedSiteId
        ? allAssets.filter((a) => String(a.site_id ?? '') === selectedSiteId)
        : allAssets;
      const assetIds = new Set(assets.map((a) => a.id));
      const deptIds = new Set(
        allDepts.filter((d) => String(d.site_id ?? '') === selectedSiteId).map((d) => d.id),
      );
      const requests = selectedSiteId
        ? (tables.maintenance_requests ?? []).filter(
            (r) =>
              assetIds.has(String(r.asset_id ?? '')) ||
              deptIds.has(String(r.department_id ?? '')),
          )
        : (tables.maintenance_requests ?? []);
      const workOrders = selectedSiteId
        ? (tables.work_orders ?? []).filter((w) => assetIds.has(String(w.asset_id ?? '')))
        : (tables.work_orders ?? []);
      const pmPlans = selectedSiteId
        ? (tables.pm_plans ?? []).filter((p) => assetIds.has(String(p.asset_id ?? '')))
        : (tables.pm_plans ?? []);
      const warranties = selectedSiteId
        ? (tables.warranties ?? []).filter((w) => assetIds.has(String(w.asset_id ?? '')))
        : (tables.warranties ?? []);

      return buildSummaryFromRows({
        assets,
        requests,
        workOrders,
        pmPlans,
        spareParts: tables.spare_parts ?? [],
        licenses: tables.software_licenses ?? [],
        warranties,
        cats: tables.asset_categories ?? [],
        settings: tables.system_settings ?? [],
        siteScoped: Boolean(selectedSiteId),
      });
    },
  });

  const pendingDiscovered = useQuery({
    queryKey: ['dashboard-pending-discovered'],
    enabled: can(grants, 'assets', 'view'),
    queryFn: async () => {
      try {
        const res = await list('discovered_devices', {
          filters: { status: 'Pending' },
          size: 1,
        });
        return res.count;
      } catch {
        return 0;
      }
    },
  });

  if (query.isLoading) return <LoadingSkeleton />;
  if (query.isError || !query.data) return <ErrorState retry={() => void query.refetch()} />;

  const data = query.data;
  const today = localToday();
  const totalAssets = Number(data.metrics['Total Assets'] ?? 0);
  const selectedSiteName = selectedSiteId
    ? String(sitesQuery.data?.find((s) => s.id === selectedSiteId)?.name ?? '')
    : '';
  const assetLinkWithSite = (basePath?: string) => {
    if (!basePath || !selectedSiteId || !basePath.startsWith('/assets')) return basePath;
    const sep = basePath.includes('?') ? '&' : '?';
    return `${basePath}${sep}site_id=${encodeURIComponent(selectedSiteId)}`;
  };
  const pctOfTotal = (val: number) =>
    totalAssets > 0 ? `${Math.round((val / totalAssets) * 100)}% ของทรัพย์สินทั้งหมด` : 'ยังไม่มีข้อมูล';

  return (
    <>
      <PageHeader
        title="ภาพรวมการดำเนินงาน"
        description={
          selectedSiteName
            ? `กำลังแสดงภาพรวมเฉพาะสาขา: ${selectedSiteName}`
            : 'ภาพรวมทรัพย์สินและงานซ่อมบำรุงทั้งองค์กรในหน้าเดียว'
        }
        breadcrumbs={[{ label: 'แดชบอร์ดภาพรวม' }]}
      >
        {(sitesQuery.data?.length ?? 0) > 0 && (
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              margin: 0,
            }}
          >
            <Building2 size={15} className="muted" aria-hidden="true" />
            <select
              aria-label="กรองภาพรวมตามสาขา"
              className="toolbar-select"
              value={selectedSiteId}
              onChange={(e) => setSelectedSiteId(e.target.value)}
            >
              <option value="">ทุกสาขา (ภาพรวมองค์กร)</option>
              {sitesQuery.data?.map((site) => (
                <option key={site.id} value={site.id}>
                  {String(site.name)}
                </option>
              ))}
            </select>
          </label>
        )}
        {can(grants, 'assets', 'view') && (
          <Link className="button" to="/monitor">
            <Monitor size={16} />
            มอนิเตอร์คอมพิวเตอร์
          </Link>
        )}
        {can(grants, 'maintenance_requests', 'create') && (
          <Link className="button" to="/maintenance/requests/new">
            <Wrench size={16} />
            แจ้งปัญหา
          </Link>
        )}
        {can(grants, 'assets', 'create') && (
          <Link className="button primary" to="/assets/new">
            <Plus size={17} />
            ลงทะเบียนทรัพย์สิน
          </Link>
        )}
      </PageHeader>
      {(pendingDiscovered.data ?? 0) > 0 && (
        <div className="pending-discovery-bar panel">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Radar size={18} />
            <span>
              พบอุปกรณ์ใหม่จาก <strong>สแกนวง LAN / PowerShell Agent</strong> รอตรวจสอบ{' '}
              <strong>{pendingDiscovered.data}</strong> รายการ
            </span>
          </div>
          <Link className="button primary" to="/lan-discovery">
            ตรวจสอบและลงทะเบียน →
          </Link>
        </div>
      )}
      <div className="overview-note">
        <span className="live-dot" />
        ข้อมูลภาพรวม{selectedSiteName ? ` · สาขา ${selectedSiteName}` : ''} ณ วันที่{' '}
        <span>
          {new Date().toLocaleDateString('th-TH', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })}
        </span>
        {selectedSiteId && data.totalPurchaseValue != null && data.totalPurchaseValue > 0 && (
          <span> · มูลค่าทุนทรัพย์สินสาขานี้ {money(data.totalPurchaseValue)}</span>
        )}
        {query.isFetching && <span className="muted"> · กำลังอัปเดตข้อมูล…</span>}
      </div>
      {/* Tier 1: Primary Asset Overview (Architectural Neutral Cards + Proportion Bars) */}
      <div className="metrics metrics-hero">
        {heroMetricKeys.map((label) => {
          const value = Number(data.metrics[label] ?? 0);
          const meta = metricMeta[label];
          const tone =
            label === 'Active Assets'
              ? 'ok'
              : meta?.warnWhenPositive && value > 0
                ? 'warn'
                : 'default';
          const progress =
            label === 'Active Assets' || label === 'Assigned Assets'
              ? totalAssets > 0
                ? Math.round((value / totalAssets) * 100)
                : 0
              : undefined;
          const hint =
            label === 'Total Assets'
              ? 'ทรัพย์สินทั้งหมดในขอบเขตสิทธิ์ของคุณ'
              : label === 'Under Maintenance'
                ? value > 0
                  ? 'กำลังดำเนินการซ่อมบำรุง'
                  : 'ทุกเครื่องพร้อมใช้งานปกติ'
                : pctOfTotal(value);
          const canOpenCard = !meta?.perm || can(grants, meta.perm, 'view');
          return (
            <MetricCard
              key={label}
              label={label}
              value={value}
              tone={tone}
              progress={progress}
              to={canOpenCard ? assetLinkWithSite(meta?.to) : undefined}
              icon={metricIconFor(label)}
              hint={hint}
            />
          );
        })}
      </div>

      {/* Tier 2: Unified Architectural Hairline Ledger for Operational Alerts */}
      <section className="ops-ledger" aria-label="รายการที่ต้องติดตามและแจ้งเตือน">
        {alertMetricKeys.map((label) => {
          const value = Number(data.metrics[label] ?? 0);
          const meta = metricMeta[label];
          const state =
            meta?.dangerWhenPositive && value > 0
              ? 'danger'
              : meta?.warnWhenPositive && value > 0
                ? 'warn'
                : 'ok';
          const canOpenCard = !meta?.perm || can(grants, meta.perm, 'view');
          const cellBody = (
            <>
              <div className="ops-cell-top">
                <span className="ops-cell-label">
                  <i className={'metric-dot dot-' + state} aria-hidden="true" />
                  {t(label)}
                  {selectedSiteId && meta?.orgWide && (
                    <small className="muted" style={{ fontWeight: 400, marginLeft: 4 }}>
                      (ทั้งองค์กร)
                    </small>
                  )}
                </span>
                <span className="ops-cell-icon" aria-hidden="true">
                  {metricIconFor(label)}
                </span>
              </div>
              <div className="ops-cell-bottom">
                <strong>{value}</strong>
                {canOpenCard && (
                  <span className="ops-cell-action">
                    {value === 0 ? 'ปกติ' : 'ตรวจสอบ'}
                    <ArrowRight size={13} className="m-arrow" />
                  </span>
                )}
              </div>
            </>
          );
          return canOpenCard ? (
            <Link key={label} to={meta?.to ?? '/dashboard'} className={'ops-cell ops-' + state}>
              {cellBody}
            </Link>
          ) : (
            <div key={label} className={'ops-cell ops-' + state}>
              {cellBody}
            </div>
          );
        })}
      </section>
      <div className="chart-grid">
        <section className="panel padded">
          <div className="section-heading">
            <h2>ภาพรวมทรัพย์สิน</h2>
            <span className="muted">แยกตามหมวดหมู่{can(grants, 'assets', 'view') ? ' (คลิกแท่งเพื่อกรอง)' : ''}</span>
          </div>
          {data.category.length ? (
            <div className="chart">
              <ResponsiveContainer
                width="100%"
                height={Math.max(195, data.category.length * 32 + 28)}
              >
                <BarChart data={data.category} layout="vertical" margin={{ left: 4, right: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={isNarrow ? 105 : 168}
                    tick={{ fontSize: 11.5 }}
                    tickFormatter={(v: string) => {
                      const lim = isNarrow ? 14 : 26;
                      return v.length > lim ? v.slice(0, lim - 1) + '…' : v;
                    }}
                  />
                  <Tooltip />
                  <Bar
                    isAnimationActive={false}
                    dataKey="value"
                    name="จำนวน"
                    fill="var(--chart-1)"
                    radius={[0, 5, 5, 0]}
                    barSize={17}
                    style={can(grants, 'assets', 'view') ? { cursor: 'pointer' } : undefined}
                    onClick={(barData) => {
                      if (!can(grants, 'assets', 'view')) return;
                      const catName = String(barData?.name ?? '');
                      const matched = categoriesQuery.data?.find(
                        (c) => String(c.name ?? '') === catName,
                      );
                      if (matched) {
                        navigate(
                          assetLinkWithSite('/assets?category_id=' + encodeURIComponent(matched.id)) ??
                            '/assets',
                        );
                      } else {
                        navigate(assetLinkWithSite('/assets') ?? '/assets');
                      }
                    }}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="muted">ยังไม่มีทรัพย์สินในขอบเขตที่เลือก</p>
          )}
        </section>
        <section className="panel padded">
          <div className="section-heading">
            <h2>สถานะทรัพย์สิน</h2>
            {can(grants, 'assets', 'view') && (
              <Link to={assetLinkWithSite('/assets') ?? '/assets'} aria-label="ดูรายการทรัพย์สินทั้งหมด">
                <ArrowUpRight size={16} />
              </Link>
            )}
          </div>
          {data.status.length ? (
            <div className="donut-layout">
              <div className="donut-chart-box">
                <ResponsiveContainer width="100%" height={195}>
                  <PieChart>
                    <Pie
                      isAnimationActive={false}
                      data={data.status.map((s) => ({ ...s, label: t(s.name) }))}
                      dataKey="value"
                      nameKey="label"
                      innerRadius={50}
                      outerRadius={74}
                      paddingAngle={3}
                      stroke="var(--surface)"
                      strokeWidth={2}
                    >
                      {data.status.map((s, i) => (
                        <Cell
                          key={s.name}
                          fill={statusColorMap[s.name] ?? fallbackColors[i % fallbackColors.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
                <div className="donut-center" aria-hidden="true">
                  <strong>{totalAssets}</strong>
                  <span>ทั้งหมด</span>
                </div>
              </div>
              <div className="donut-legends">
                {data.status.map((s, i) => {
                  const share = totalAssets > 0 ? Math.round((s.value / totalAssets) * 100) : 0;
                  const legendInner = (
                    <>
                      <i
                        style={{
                          background:
                            statusColorMap[s.name] ?? fallbackColors[i % fallbackColors.length],
                        }}
                      />
                      <span>{t(s.name)}</span>
                      <small className="legend-pct">{share}%</small>
                      <b>{s.value}</b>
                    </>
                  );
                  return can(grants, 'assets', 'view') ? (
                    <Link
                      className="legend legend-link"
                      key={s.name}
                      to={assetLinkWithSite('/assets?status=' + encodeURIComponent(s.name)) ?? '/assets'}
                    >
                      {legendInner}
                    </Link>
                  ) : (
                    <div className="legend" key={s.name}>
                      {legendInner}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="muted">ยังไม่มีข้อมูลสถานะทรัพย์สินในขอบเขตที่เลือก</p>
          )}
        </section>
      </div>
      <div className="chart-grid">
        <section className="panel padded">
          <div className="section-heading">
            <h2>รายการแจ้งซ่อมล่าสุด</h2>
            <Link to="/maintenance/requests">ดูทั้งหมด →</Link>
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
            <p className="muted">ไม่มีรายการแจ้งซ่อม</p>
          )}
        </section>
        <section className="panel padded">
          <div className="section-heading">
            <h2>งานบำรุงรักษาที่กำลังจะถึง</h2>
            <Link to="/maintenance/calendar">ปฏิทิน →</Link>
          </div>
          {data.upcoming.length ? (
            data.upcoming.map((p) => {
              const overdue = Boolean(p.next_maintenance && String(p.next_maintenance) < today);
              return (
                <Link className="activity-row" key={p.id} to={'/maintenance/preventive/' + p.id}>
                  <div>
                    <strong>{p.name}</strong>
                    <small>{t(String(p.recurrence ?? ''))}</small>
                  </div>
                  <span className={'badge ' + (overdue ? 'red' : 'slate')}>
                    {overdue ? 'เกินกำหนด · ' : ''}
                    {formatDate(p.next_maintenance)}
                  </span>
                </Link>
              );
            })
          ) : (
            <p className="muted">ไม่มีแผนบำรุงรักษาที่เปิดใช้งาน</p>
          )}
        </section>
      </div>
      <Analytics siteId={selectedSiteId} />
    </>
  );
}
