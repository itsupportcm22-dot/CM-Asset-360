import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeftRight,
  Play,
  PauseCircle,
  CheckCircle2,
  ShieldCheck,
  Lock,
  MoreHorizontal,
  Trash2,
  Printer,
  CopyPlus,
  MapPin,
  User,
  Calendar,
  Tag,
  Camera,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Module, Row, Value } from '../types/domain';
import { byKey } from '../lib/modules';
import { breadcrumbsForModule } from '../lib/navigation';
import { get, getMany, list, save, rpc } from '../services/data';
import { useSystemSettings } from '../services/settings';
import { invalidateModule } from '../services/query-cache';
import { useLabels } from '../services/labels';
import {
  PageHeader,
  LoadingSkeleton,
  ErrorState,
  EmptyState,
  StatusBadge,
  ConfirmDialog,
  Modal,
} from '../components/ui';
import { RecordForm } from '../components/RecordForm';
import { QRLabel, type LabelSize } from '../components/QRLabel';
import { Attachments } from '../components/Attachments';
import { PrintDocumentModal } from '../components/PrintDocuments';
import { PMChecklist } from '../components/PMChecklist';
import { EmployeeClearance } from '../components/EmployeeClearance';
import { ItQuickTools } from '../components/ItQuickTools';
import { QuickRepairModal } from '../components/QuickRepairModal';
import { useAuth } from '../app/auth';
import { can, friendlyError } from '../lib/permissions';
import { depreciation, sla } from '../lib/validation';
import { money } from '../lib/theme';
import Records from './Records';
import AccessEditor from './AccessEditor';
import { displayValue, fieldLabel, formatDate, t as thaiTab } from '../lib/locale';

const related: Record<string, { label: string; key: string; fk: string }[]> = {
  assets: [
    { label: 'การมอบหมาย', key: 'asset_assignments', fk: 'asset_id' },
    { label: 'ประวัติการเคลื่อนย้าย', key: 'asset_movements', fk: 'asset_id' },
    { label: 'งานซ่อมบำรุง', key: 'work_orders', fk: 'asset_id' },
    { label: 'รายการแจ้งซ่อม', key: 'maintenance_requests', fk: 'asset_id' },
    { label: 'แผนบำรุงรักษา', key: 'pm_plans', fk: 'asset_id' },
    { label: 'ซอฟต์แวร์', key: 'software_installations', fk: 'asset_id' },
    { label: 'การรับประกัน', key: 'warranties', fk: 'asset_id' },
    { label: 'ข้อมูลการจัดซื้อ', key: 'purchase_records', fk: 'asset_id' },
    { label: 'ค่าเสื่อมราคา', key: 'depreciation_records', fk: 'asset_id' },
  ],
  vendors: ['assets', 'contracts', 'purchase_records', 'work_orders', 'warranties'].map((key) => ({
    label: byKey[key].title,
    key,
    fk: 'vendor_id',
  })),
  software: [
    { label: 'การติดตั้ง', key: 'software_installations', fk: 'software_id' },
    { label: 'สิทธิ์ใช้งานซอฟต์แวร์', key: 'software_licenses', fk: 'software_id' },
  ],
  software_licenses: [{ label: 'การจัดสรร', key: 'license_allocations', fk: 'license_id' }],
  work_orders: [{ label: 'อะไหล่ที่ใช้', key: 'inventory_transactions', fk: 'work_order_id' }],
  spare_parts: [{ label: 'รายการเคลื่อนไหว', key: 'inventory_transactions', fk: 'part_id' }],
};

function parseJsonValue(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

const ignoredDiffKeys = new Set(['updated_at', 'updated_by', 'created_at', 'created_by', 'id']);

function AuditDiff({
  item,
  module,
  labels,
}: {
  item: Row;
  module: Module;
  labels: Record<string, Record<string, string>>;
}) {
  const before = parseJsonValue(item.old_value);
  const after = parseJsonValue(item.new_value);
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].filter(
    (k) => !ignoredDiffKeys.has(k),
  );
  const changes = keys.filter((k) => {
    const a = before?.[k] ?? null;
    const b = after?.[k] ?? null;
    return JSON.stringify(a) !== JSON.stringify(b);
  });

  if (!changes.length) {
    return <p className="muted">ไม่มีรายละเอียดการเปลี่ยนแปลงฟิลด์</p>;
  }

  const formatDiffVal = (k: string, val: unknown) => {
    if (val && typeof val === 'string' && labels[k]?.[val]) return labels[k][val];
    return displayValue(k, val, module.key);
  };

  return (
    <div className="audit-diff">
      <table>
        <thead>
          <tr>
            <th>ฟิลด์</th>
            <th>ค่าเดิม</th>
            <th>ค่าใหม่</th>
          </tr>
        </thead>
        <tbody>
          {changes.map((k) => (
            <tr key={k}>
              <td>
                <strong>{fieldLabel(k, module.fields)}</strong>
              </td>
              <td className="diff-old">{formatDiffVal(k, before?.[k])}</td>
              <td className="diff-new">{formatDiffVal(k, after?.[k])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const assetGroups = [
  {
    title: 'ข้อมูลหลักของทรัพย์สิน',
    test: (k: string) =>
      [
        'code',
        'name',
        'category_id',
        'subcategory_id',
        'brand_id',
        'model_id',
        'serial_number',
        'manufacturer_id',
        'description',
        'asset_tag',
        'barcode',
        'status',
        'notes',
      ].includes(k),
  },
  {
    title: 'ที่ตั้งและผู้รับผิดชอบ',
    test: (k: string) =>
      /company|site|building|floor|location|department|employee|custodian/.test(k),
  },
  {
    title: 'การจัดซื้อและการรับประกัน',
    test: (k: string) => /purchase|po_number|invoice|vendor|supplier|acquisition|warranty/.test(k),
  },
  {
    title: 'ข้อมูลเฉพาะอุปกรณ์ไอที',
    test: (k: string) =>
      [
        'it_type',
        'hostname',
        'ip_address',
        'mac_address',
        'operating_system',
        'os_version',
        'cpu',
        'ram',
        'storage',
        'gpu',
        'domain',
        'antivirus',
        'remote_support_id',
      ].includes(k),
  },
];

export default function Detail({
  module,
  initialEdit = false,
}: {
  module: Module;
  initialEdit?: boolean;
}) {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();
  const { grants } = useAuth();
  const systemSettings = useSystemSettings();
  const rawReturnTo =
    typeof location.state === 'object' && location.state && 'returnTo' in location.state
      ? String((location.state as { returnTo?: unknown }).returnTo ?? '')
      : '';
  const returnTo =
    rawReturnTo.startsWith('/') && !rawReturnTo.startsWith('//') ? rawReturnTo : module.path;
  const [approve, setApprove] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [woAction, setWoAction] = useState<'verify' | 'close' | null>(null);
  const [woNotes, setWoNotes] = useState('');
  const [completeOpen, setCompleteOpen] = useState(false);
  const [pmChecklistDirty, setPmChecklistDirty] = useState(false);
  const [qrSize, setQrSize] = useState<LabelSize>('a4');
  const [repairDetails, setRepairDetails] = useState('');
  const [rootCause, setRootCause] = useState('');
  const [correctiveAction, setCorrectiveAction] = useState('');
  const [laborHours, setLaborHours] = useState('');
  const [downtimeHours, setDowntimeHours] = useState('');
  const [repairCost, setRepairCost] = useState('');
  const [laborCost, setLaborCost] = useState('');
  const [showEmpty, setShowEmpty] = useState(false);
  const [printDoc, setPrintDoc] = useState<'handover' | 'work_order' | null>(null);
  const [quickRepairOpen, setQuickRepairOpen] = useState(false);
  const tab = searchParams.get('tab') || 'Overview';
  const setTab = (nextTab: string) => {
    const next = new URLSearchParams(searchParams);
    if (nextTab === 'Overview') next.delete('tab');
    else next.set('tab', nextTab);
    setSearchParams(next, { replace: true });
  };
  const [form, setForm] = useState<Module | null>(null);
  const [duplicating, setDuplicating] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Record<string, Value | undefined> | null>(null);

  useEffect(() => {
    if (!moreOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(event.target as Node)) {
        setMoreOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [moreOpen]);

  // Reset transient UI state whenever navigating between records of the same module.
  useEffect(() => {
    setForm(null);
    setDuplicating(false);
    setMoreOpen(false);
    setApprove(false);
    setRejectOpen(false);
    setRejectReason('');
    setWoAction(null);
    setWoNotes('');
    setCompleteOpen(false);
    setPmChecklistDirty(false);
    setPending(null);
    setPrintDoc(null);
    setQuickRepairOpen(false);
  }, [id, module.key]);

  const query = useQuery({
    queryKey: ['record', module.key, id],
    queryFn: () => get(module.key, id!),
    enabled: can(grants, module.key, 'view'),
  });
  const row = query.data;
  const history = useQuery({
    queryKey: ['history', module.key, id],
    queryFn: () =>
      list('audit_logs', { filters: { module: module.key, entity_id: id! }, size: 100 }),
    enabled: tab === 'Audit History' && can(grants, 'audit_logs', 'view'),
  });
  const actorIds = useMemo(
    () =>
      [...new Set((history.data?.rows ?? []).map((item) => String(item.actor_id ?? '')).filter(Boolean))],
    [history.data?.rows],
  );
  const actorsQuery = useQuery({
    queryKey: ['history-actors', actorIds],
    enabled: tab === 'Audit History' && actorIds.length > 0 && can(grants, 'profiles', 'view'),
    staleTime: 300_000,
    queryFn: async () => {
      const profiles = await getMany('profiles', actorIds, 'id,name,email');
      return Object.fromEntries(
        profiles.map((p) => [p.id, String(p.name || p.email || p.id)]),
      );
    },
  });
  const historyExtraIds = useMemo(() => {
    const map: Record<string, Set<string>> = {};
    const refKeys = new Set(module.fields.filter((f) => f.ref).map((f) => f.key));
    for (const item of history.data?.rows ?? []) {
      for (const blob of [parseJsonValue(item.old_value), parseJsonValue(item.new_value)]) {
        if (!blob) continue;
        for (const [k, v] of Object.entries(blob)) {
          if (refKeys.has(k) && typeof v === 'string' && v) {
            if (!map[k]) map[k] = new Set();
            map[k].add(v);
          }
        }
      }
    }
    return Object.fromEntries(Object.entries(map).map(([k, s]) => [k, [...s]]));
  }, [history.data?.rows, module.fields]);
  const labels = useLabels(module, row ? [row] : [], false, historyExtraIds);

  // Safely open edit dialog for /<module>/:id/edit only when user has permission and record isn't locked.
  useEffect(() => {
    if (!initialEdit || !row) return;
    const disposed =
      module.key === 'assets' && ['disposed', 'retired'].includes(String(row.status));
    const locked =
      module.key === 'work_orders' && ['Closed', 'Cancelled'].includes(String(row.status));
    if (!module.immutable && !disposed && !locked && can(grants, module.key, 'update')) {
      setForm(module);
    }
  }, [initialEdit, row, module, grants]);

  if (!can(grants, module.key, 'view')) return <EmptyState text="ไม่มีสิทธิ์เข้าถึง" />;
  if (query.isLoading) return <LoadingSkeleton />;
  if (query.isError) return <ErrorState retry={() => void query.refetch()} />;
  if (!row) return <EmptyState text="ไม่พบรายการหรือคุณไม่มีสิทธิ์เข้าถึง" />;

  const isDisposedAsset =
    module.key === 'assets' && ['disposed', 'retired'].includes(String(row.status));
  const isClosedRequest =
    module.key === 'maintenance_requests' &&
    ['Closed', 'Cancelled', 'Resolved'].includes(String(row.status));
  const isFinishedWO =
    module.key === 'work_orders' &&
    ['Completed', 'Verified', 'Closed', 'Cancelled'].includes(String(row.status));
  const isLockedWO =
    module.key === 'work_orders' && ['Closed', 'Cancelled'].includes(String(row.status));

  const links = (related[module.key] ?? []).filter((r) => can(grants, r.key, 'view'));
  const tabs = [
    'Overview',
    ...links.map((r) => r.label),
    ...(!['roles', 'profiles', 'audit_logs', 'system_settings'].includes(module.key)
      ? ['Attachments']
      : []),
    ...(can(grants, 'audit_logs', 'view') ? ['Audit History'] : []),
  ];
  const activeTab = tabs.includes(tab) ? tab : 'Overview';
  const rel = links.find((r) => r.label === activeTab);

  async function commit(values: Record<string, Value | undefined>) {
    if (!form) return;
    setBusy(true);
    try {
      const created = await save(
        form.key,
        values,
        form.key === module.key && !duplicating ? id : undefined,
      );
      void invalidateModule(qc, form.key, form.key === module.key ? id : undefined);
      if (form.key !== module.key) void invalidateModule(qc, module.key, id);
      const wasDuplicate = duplicating;
      setForm(null);
      setDuplicating(false);
      setPending(null);
      toast.success(wasDuplicate ? 'คัดลอกสร้างทรัพย์สินใหม่แล้ว' : 'บันทึกข้อมูลแล้ว');
      if (wasDuplicate && created?.id) {
        navigate(`${module.path}/${created.id}`);
      } else if (initialEdit) {
        navigate(`${module.path}/${id}`, { replace: true });
      }
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  async function quickWorkOrderUpdate(patch: Record<string, Value | undefined>, message: string) {
    setBusy(true);
    try {
      await save('work_orders', patch, row!.id);
      void invalidateModule(qc, 'work_orders', row!.id);
      setCompleteOpen(false);
      toast.success(message);
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  const title = displayValue('name', row.name ?? row.code ?? module.singular, module.key);

  const renderFieldsList = (fieldsList: Module['fields']) => (
    <dl className="definition-grid">
      {fieldsList.map((f) => {
        const rawVal = row[f.key];
        const text = labels[f.key]?.[String(rawVal)] ?? displayValue(f.key, rawVal, module.key);
        const refMod = f.ref ? byKey[f.ref] : undefined;
        const canLinkRef =
          Boolean(rawVal) && Boolean(refMod?.path) && Boolean(f.ref && can(grants, f.ref, 'view'));
        return (
          <div key={f.key}>
            <dt>{f.label}</dt>
            <dd>
              {canLinkRef && refMod ? (
                <Link
                  className="record-link"
                  to={`${refMod.path}/${String(rawVal)}`}
                  state={{ returnTo: location.pathname + location.search }}
                >
                  {text}
                </Link>
              ) : (
                text
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );

  const baseCrumbs = breadcrumbsForModule(module.key, module.title);
  const detailCrumbs = [
    ...baseCrumbs.slice(0, -1),
    { label: module.title, to: returnTo },
    { label: String(row.code ?? title) },
  ];

  return (
    <>
      <PageHeader
        title={title}
        description={module.title + ' / ' + String(row.code ?? 'รายละเอียดรายการ')}
        breadcrumbs={detailCrumbs}
      >
        <Link className="button" to={returnTo}>
          กลับไปหน้ารายการ
        </Link>
        {module.key === 'asset_disposals' &&
          row.approval_status === 'Pending' &&
          can(grants, 'asset_disposals', 'approve') && (
            <>
              <button type="button" onClick={() => setRejectOpen(true)}>
                ไม่อนุมัติ
              </button>
              <button type="button" className="primary" onClick={() => setApprove(true)}>
                อนุมัติจำหน่าย
              </button>
            </>
          )}
        {!module.immutable &&
          !isDisposedAsset &&
          !isLockedWO &&
          can(grants, module.key, 'update') && (
            <button type="button" className="primary" onClick={() => setForm(module)}>
              แก้ไขรายการ
            </button>
          )}
        {module.key === 'assets' &&
          !isDisposedAsset &&
          can(grants, 'asset_assignments', 'create') && (
            <button type="button" onClick={() => setForm(byKey.asset_assignments)}>
              มอบหมาย / คืน
            </button>
          )}
        {module.key === 'assets' &&
          !isDisposedAsset &&
          can(grants, 'maintenance_requests', 'create') && (
            <button
              type="button"
              className={!can(grants, module.key, 'update') ? 'primary' : undefined}
              onClick={() => setQuickRepairOpen(true)}
            >
              <Camera size={15} />
              แจ้งซ่อมด่วน
            </button>
          )}
        {module.key === 'assets' && (
          <div className="action-menu-wrap" ref={moreRef}>
            <button
              type="button"
              aria-label="คำสั่งเพิ่มเติม"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((v) => !v)}
            >
              <MoreHorizontal size={15} />
              เพิ่มเติม
            </button>
            {moreOpen && (
              <div className="action-menu panel" role="menu" aria-label="คำสั่งเพิ่มเติมของทรัพย์สิน">
                {!isDisposedAsset && can(grants, 'asset_movements', 'create') && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false);
                      setForm(byKey.asset_movements);
                    }}
                  >
                    <ArrowLeftRight size={14} />
                    เคลื่อนย้ายทรัพย์สิน
                  </button>
                )}
                {can(grants, 'assets', 'create') && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false);
                      setDuplicating(true);
                      setForm(module);
                    }}
                  >
                    <CopyPlus size={14} />
                    คัดลอกทรัพย์สิน
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    setPrintDoc('handover');
                  }}
                >
                  <Printer size={14} />
                  ใบส่งมอบ PDF
                </button>
                {!isDisposedAsset && can(grants, 'asset_disposals', 'create') && (
                  <>
                    <div className="action-menu-divider" />
                    <button
                      type="button"
                      role="menuitem"
                      className="action-menu-danger"
                      onClick={() => {
                        setMoreOpen(false);
                        setForm(byKey.asset_disposals);
                      }}
                    >
                      <Trash2 size={14} />
                      ขอจำหน่ายทรัพย์สิน
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
        {module.key === 'maintenance_requests' &&
          !isClosedRequest &&
          can(grants, 'work_orders', 'create') && (
            <button type="button" className="primary" onClick={() => setForm(byKey.work_orders)}>
              สร้างใบงานซ่อม
            </button>
          )}
        {module.key === 'work_orders' && (
          <button type="button" onClick={() => setPrintDoc('work_order')}>
            <Printer size={15} />
            พิมพ์ใบงาน PDF
          </button>
        )}
        {module.key === 'work_orders' &&
          !isFinishedWO &&
          can(grants, 'inventory_transactions', 'create') && (
            <button type="button" onClick={() => setForm(byKey.inventory_transactions)}>
              เบิกอะไหล่
            </button>
          )}
      </PageHeader>

      {/* At-a-glance Asset Summary Strip */}
      {module.key === 'assets' && (
        <section className="asset-summary-strip panel no-print" aria-label="สรุปข้อมูลสำคัญของทรัพย์สิน">
          <div className="asset-summary-item">
            <span className="asset-summary-label">
              <Tag size={13} /> สถานะ / รหัส
            </span>
            <div className="actions" style={{ gap: 6 }}>
              <StatusBadge value={row.status} />
              <strong>{String(row.code ?? '—')}</strong>
            </div>
          </div>
          <div className="asset-summary-item">
            <span className="asset-summary-label">
              <User size={13} /> ผู้รับมอบหมาย / แผนก
            </span>
            <strong>
              {labels.employee_id?.[String(row.employee_id)] ??
                labels.department_id?.[String(row.department_id)] ??
                'ยังไม่มอบหมาย'}
            </strong>
          </div>
          <div className="asset-summary-item">
            <span className="asset-summary-label">
              <MapPin size={13} /> สถานที่ติดตั้ง
            </span>
            <strong>
              {labels.location_id?.[String(row.location_id)] ??
                labels.building_id?.[String(row.building_id)] ??
                labels.site_id?.[String(row.site_id)] ??
                'ไม่ระบุสถานที่'}
            </strong>
          </div>
          <div className="asset-summary-item">
            <span className="asset-summary-label">
              <Calendar size={13} /> สิ้นสุดรับประกัน
            </span>
            <strong>{row.warranty_end ? formatDate(row.warranty_end) : 'ไม่ระบุ'}</strong>
          </div>
        </section>
      )}

      {/* One-Click IT Operations & Remote Support Bar */}
      {module.key === 'assets' && Boolean(row.it_type) && (
        <ItQuickTools
          asset={row}
          canUpdate={can(grants, 'assets', 'update')}
          disabled={isDisposedAsset}
        />
      )}

      {/* One-Click Work Order Workflow Bar */}
      {module.key === 'work_orders' && !isLockedWO && (
        <div className="workflow-bar panel">
          <div className="workflow-bar-info">
            <span className="muted">ขั้นตอนใบงานซ่อม:</span>
            <StatusBadge value={row.status} />
            <StatusBadge value={sla(row)} />
          </div>
          <div className="actions">
            {['Open', 'Assigned', 'Waiting Parts', 'Waiting Vendor'].includes(String(row.status)) &&
              can(grants, 'work_orders', 'update') && (
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    void quickWorkOrderUpdate(
                      { status: 'In Progress' },
                      row.started_at ? 'กลับมาดำเนินการซ่อมต่อแล้ว' : 'เริ่มดำเนินการซ่อมแล้ว',
                    )
                  }
                >
                  <Play size={15} />
                  {row.started_at ? 'ดำเนินการต่อ' : 'เริ่มงานซ่อม'}
                </button>
              )}
            {row.status === 'In Progress' && can(grants, 'work_orders', 'update') && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void quickWorkOrderUpdate({ status: 'Waiting Parts' }, 'เปลี่ยนสถานะเป็นรออะไหล่แล้ว')
                  }
                >
                  <PauseCircle size={15} />
                  รออะไหล่
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void quickWorkOrderUpdate(
                      { status: 'Waiting Vendor' },
                      'เปลี่ยนสถานะเป็นรอผู้ให้บริการแล้ว',
                    )
                  }
                >
                  รอผู้ให้บริการ
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => {
                    if (pmChecklistDirty) {
                      toast.warning(
                        'คุณมีการแก้ไขรายการตรวจเช็ก (PM) ที่ยังไม่ได้บันทึก กรุณากด "บันทึกผลตรวจเช็ก" ด้านล่างก่อนปิดซ่อมเสร็จ',
                      );
                      return;
                    }
                    setRepairDetails(String(row.repair_details ?? ''));
                    setRootCause(String(row.root_cause ?? ''));
                    setCorrectiveAction(String(row.corrective_action ?? ''));
                    setLaborHours(row.labor_hours != null ? String(row.labor_hours) : '');
                    setDowntimeHours(row.downtime_hours != null ? String(row.downtime_hours) : '');
                    setRepairCost(row.repair_cost != null ? String(row.repair_cost) : '');
                    setLaborCost(row.labor_cost != null ? String(row.labor_cost) : '');
                    setCompleteOpen(true);
                  }}
                >
                  <CheckCircle2 size={15} />
                  บันทึกซ่อมเสร็จ
                </button>
              </>
            )}
            {row.status === 'Completed' && can(grants, 'work_orders', 'approve') && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => setWoAction('verify')}
              >
                <ShieldCheck size={15} />
                ตรวจรับงาน
              </button>
            )}
            {row.status === 'Verified' && can(grants, 'work_orders', 'approve') && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => setWoAction('close')}
              >
                <Lock size={15} />
                ปิดใบงาน
              </button>
            )}
          </div>
        </div>
      )}

      {(isDisposedAsset || isLockedWO) && (
        <p className="notice" role="status">
          {isDisposedAsset
            ? 'ทรัพย์สินนี้อยู่ในสถานะจำหน่ายแล้ว / เลิกใช้งาน จึงเปิดดูประวัติได้อย่างเดียวและไม่สามารถแก้ไขได้'
            : 'ใบงานซ่อมนี้ถูกปิดหรือยกเลิกแล้ว จึงเปิดดูประวัติได้อย่างเดียวและไม่สามารถแก้ไขได้'}
        </p>
      )}

      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === t}
            className={activeTab === t ? 'selected' : ''}
            key={t}
            onClick={() => setTab(t)}
          >
            {thaiTab(t)}
          </button>
        ))}
      </div>

      {activeTab === 'Overview' && (
        <div className="detail-grid">
          <section className="panel padded">
            <div className="section-heading">
              <h2>ข้อมูลรายการ</h2>
              <div className="actions">
                {module.key === 'assets' && (
                  <label className="check-row" style={{ margin: 0, fontWeight: 500 }}>
                    <input
                      type="checkbox"
                      checked={showEmpty}
                      onChange={(e) => setShowEmpty(e.target.checked)}
                    />
                    แสดงช่องที่ว่าง
                  </label>
                )}
                {row.status && <StatusBadge value={row.status} />}
                {row.approval_status && <StatusBadge value={row.approval_status} />}
              </div>
            </div>

            {module.key === 'assets' ? (
              <div className="detail-groups">
                {assetGroups.map((group) => {
                  const groupFields = module.fields.filter(
                    (f) =>
                      group.test(f.key) &&
                      (showEmpty ||
                        (row[f.key] !== null && row[f.key] !== undefined && row[f.key] !== '')),
                  );
                  if (!groupFields.length) return null;
                  return (
                    <div className="detail-group" key={group.title}>
                      <h3 className="detail-group-title">{group.title}</h3>
                      {renderFieldsList(groupFields)}
                      {group.title === 'ข้อมูลเฉพาะอุปกรณ์ไอที' && row.last_seen_at && (
                        <dl className="definition-grid" style={{ marginTop: 14 }}>
                          <div>
                            <dt>ออนไลน์ล่าสุด (จากระบบสแกน)</dt>
                            <dd>{formatDate(row.last_seen_at, true)}</dd>
                          </div>
                        </dl>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <>
                {renderFieldsList(module.fields)}
                <dl className="definition-grid" style={{ marginTop: 18 }}>
                  {module.key === 'asset_disposals' && row.approved_at && (
                    <div>
                      <dt>วันที่พิจารณา</dt>
                      <dd>{formatDate(row.approved_at, true)}</dd>
                    </div>
                  )}
                  {module.key === 'asset_disposals' && row.rejection_reason && (
                    <div style={{ gridColumn: '1 / -1' }}>
                      <dt>เหตุผลที่ไม่อนุมัติ</dt>
                      <dd>{String(row.rejection_reason)}</dd>
                    </div>
                  )}
                </dl>
              </>
            )}

            {module.key === 'depreciation_records' && (
              <p style={{ marginTop: 18 }}>
                ค่าเสื่อมต่อปี: {money(depreciation(row).annual)} · ค่าเสื่อมสะสม:{' '}
                {money(depreciation(row).accumulated)} · มูลค่าตามบัญชี:{' '}
                {money(depreciation(row).book)}
              </p>
            )}
            {module.key === 'work_orders' && (
              <div style={{ marginTop: 18 }}>
                <p>
                  SLA: <StatusBadge value={sla(row)} />
                </p>
                <p>
                  ค่าใช้จ่ายรวม:{' '}
                  {money(
                    Number(
                      row.total_cost ??
                        Number(row.repair_cost ?? 0) +
                          Number(row.labor_cost ?? 0) +
                          Number(row.parts_cost ?? 0),
                    ),
                  )}{' '}
                  · ค่าอะไหล่: {money(Number(row.parts_cost ?? 0))}
                </p>
                {row.started_at && (
                  <p>
                    เวลาตอบรับจริง:{' '}
                    {(
                      (new Date(String(row.started_at)).getTime() -
                        new Date(String(row.created_at)).getTime()) /
                      3600000
                    ).toFixed(1)}{' '}
                    ชั่วโมง
                  </p>
                )}
                {row.finished_at && (
                  <p>
                    เวลาซ่อมเสร็จจริง:{' '}
                    {(
                      (new Date(String(row.finished_at)).getTime() -
                        new Date(String(row.created_at)).getTime()) /
                      3600000
                    ).toFixed(1)}{' '}
                    ชั่วโมง
                  </p>
                )}
              </div>
            )}
          </section>
          {module.key === 'assets' && (
            <section className="panel padded">
              <div className="no-print" style={{ marginBottom: 10 }}>
                <label style={{ fontSize: 12 }}>
                  ขนาดป้าย QR สำหรับพิมพ์
                  <select
                    aria-label="เลือกขนาดป้าย QR"
                    value={qrSize}
                    onChange={(e) => setQrSize(e.target.value as LabelSize)}
                  >
                    <option value="a4">มาตรฐาน A4</option>
                    <option value="thermal-70x40">สติกเกอร์ความร้อน 70×40 มม.</option>
                    <option value="thermal-50x30">สติกเกอร์ความร้อน 50×30 มม.</option>
                  </select>
                </label>
              </div>
              <div className={qrSize !== 'a4' ? 'label-grid-' + qrSize : undefined}>
                <QRLabel
                  asset={row}
                  size={qrSize}
                  companyName={systemSettings.data?.companyName}
                  departmentName={
                    row.department_id ? (labels.department_id?.[String(row.department_id)] ?? '') : ''
                  }
                />
              </div>
              <button
                type="button"
                className="no-print"
                style={{ marginTop: 12, width: '100%' }}
                onClick={() => {
                  document.body.dataset.printMode = 'qr';
                  const cleanup = () => {
                    delete document.body.dataset.printMode;
                    window.removeEventListener('afterprint', cleanup);
                  };
                  window.addEventListener('afterprint', cleanup);
                  window.print();
                }}
              >
                พิมพ์ป้ายทรัพย์สิน
              </button>
            </section>
          )}
        </div>
      )}
      {activeTab === 'Overview' && ['roles', 'profiles'].includes(module.key) && (
        <AccessEditor module={module.key} record={row} />
      )}
      {activeTab === 'Overview' && module.key === 'work_orders' && (
        <PMChecklist
          order={row}
          canEdit={can(grants, 'work_orders', 'update')}
          onDirtyChange={setPmChecklistDirty}
        />
      )}
      {activeTab === 'Overview' && module.key === 'employees' && <EmployeeClearance employee={row} />}
      {rel && (
        <Records
          key={rel.key}
          module={byKey[rel.key]}
          fixedFilters={{ [rel.fk]: row.id }}
          embedded
        />
      )}
      {activeTab === 'Attachments' && <Attachments module={module.key} entityId={row.id} />}
      {activeTab === 'Audit History' && (
        <section className="panel padded">
          <h2>ประวัติการใช้งาน</h2>
          {history.isLoading ? (
            <LoadingSkeleton />
          ) : history.isError ? (
            <ErrorState retry={() => void history.refetch()} />
          ) : !history.data?.rows.length ? (
            <EmptyState text="ยังไม่มีประวัติการแก้ไขสำหรับรายการนี้" />
          ) : (
            <>
              {history.data.count > history.data.rows.length && (
                <p className="muted" style={{ marginBottom: 10 }}>
                  แสดง {history.data.rows.length} รายการล่าสุด จากทั้งหมด{' '}
                  {history.data.count.toLocaleString('th-TH')} รายการ
                </p>
              )}
              {history.data.rows.map((item) => {
                const actorName = item.actor_id
                  ? (actorsQuery.data?.[String(item.actor_id)] ?? String(item.actor_id).slice(0, 8))
                  : 'ระบบ';
                return (
                  <article className="timeline-item" key={item.id}>
                    <div className="timeline-head">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <StatusBadge value={item.action} />
                        <small className="muted">โดย {actorName}</small>
                      </span>
                      <time>{formatDate(item.created_at, true)}</time>
                    </div>
                    <AuditDiff item={item} module={module} labels={labels} />
                  </article>
                );
              })}
            </>
          )}
        </section>
      )}
      {form && (
        <RecordForm
          module={form}
          record={form.key === module.key && !duplicating ? row : undefined}
          defaults={
            duplicating && module.key === 'assets'
              ? {
                  name: `${String(row.name ?? '')} (สำเนา)`,
                  category_id: row.category_id ?? '',
                  subcategory_id: row.subcategory_id ?? '',
                  brand_id: row.brand_id ?? '',
                  model_id: row.model_id ?? '',
                  manufacturer_id: row.manufacturer_id ?? '',
                  description: row.description ?? '',
                  company_id: row.company_id ?? '',
                  site_id: row.site_id ?? '',
                  building_id: row.building_id ?? '',
                  floor: row.floor ?? '',
                  location_id: row.location_id ?? '',
                  department_id: row.department_id ?? '',
                  purchase_date: row.purchase_date ?? '',
                  purchase_price: row.purchase_price ?? '',
                  vendor_id: row.vendor_id ?? '',
                  supplier: row.supplier ?? '',
                  acquisition_method: row.acquisition_method ?? 'Purchase',
                  warranty_start: row.warranty_start ?? '',
                  warranty_end: row.warranty_end ?? '',
                  warranty_provider: row.warranty_provider ?? '',
                  status: 'in stock',
                  it_type: row.it_type ?? '',
                  operating_system: row.operating_system ?? '',
                  os_version: row.os_version ?? '',
                  cpu: row.cpu ?? '',
                  ram: row.ram ?? '',
                  storage: row.storage ?? '',
                  gpu: row.gpu ?? '',
                  domain: row.domain ?? '',
                  antivirus: row.antivirus ?? '',
                }
              : {
                  asset_id: module.key === 'assets' ? row.id : (row.asset_id ?? ''),
                  request_id: module.key === 'maintenance_requests' ? row.id : '',
                  work_order_id: module.key === 'work_orders' ? row.id : '',
                  ...(module.key === 'maintenance_requests' && form.key === 'work_orders' && row.priority
                    ? { priority: row.priority }
                    : {}),
                  kind:
                    form.key === 'inventory_transactions'
                      ? 'Issue'
                      : form.key === 'asset_movements'
                        ? 'relocation'
                        : 'assignment',
                }
          }
          busy={busy}
          onClose={() => {
            setForm(null);
            setDuplicating(false);
            if (initialEdit) navigate(`${module.path}/${id}`, { replace: true });
          }}
          onSubmit={async (values) => {
            if (
              ['asset_movements', 'asset_disposals', 'inventory_transactions'].includes(
                form.key,
              ) ||
              ['Closed', 'Cancelled'].includes(String(values.status))
            )
              setPending(values);
            else await commit(values);
          }}
        />
      )}
      {completeOpen && (
        <Modal
          title="บันทึกซ่อมเสร็จ · ปิดงานช่าง"
          onClose={() => setCompleteOpen(false)}
          busy={busy}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!repairDetails.trim()) {
                toast.error('กรุณาระบุรายละเอียดการซ่อม');
                return;
              }
              void quickWorkOrderUpdate(
                {
                  status: 'Completed',
                  repair_details: repairDetails.trim(),
                  root_cause: rootCause.trim() || null,
                  corrective_action: correctiveAction.trim() || null,
                  labor_hours: laborHours !== '' ? Number(laborHours) : null,
                  downtime_hours: downtimeHours !== '' ? Number(downtimeHours) : null,
                  repair_cost: repairCost !== '' ? Number(repairCost) : null,
                  labor_cost: laborCost !== '' ? Number(laborCost) : null,
                },
                'บันทึกซ่อมเสร็จเรียบร้อยแล้ว',
              );
            }}
          >
            <div className="form-grid">
              <label className="full">
                รายละเอียดการซ่อม <span className="required">*</span>
                <textarea
                  rows={3}
                  required
                  value={repairDetails}
                  onChange={(e) => setRepairDetails(e.target.value)}
                  placeholder="สรุปการตรวจสอบและแก้ไขที่ดำเนินการ"
                />
              </label>
              <label className="full">
                สาเหตุหลัก (Root Cause)
                <textarea
                  rows={2}
                  value={rootCause}
                  onChange={(e) => setRootCause(e.target.value)}
                />
              </label>
              <label className="full">
                การแก้ไข (Corrective Action)
                <textarea
                  rows={2}
                  value={correctiveAction}
                  onChange={(e) => setCorrectiveAction(e.target.value)}
                />
              </label>
              <label>
                ชั่วโมงทำงาน
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={laborHours}
                  onChange={(e) => setLaborHours(e.target.value)}
                />
              </label>
              <label>
                เวลาหยุดใช้งาน (ชั่วโมง)
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={downtimeHours}
                  onChange={(e) => setDowntimeHours(e.target.value)}
                />
              </label>
              <label>
                ค่าซ่อม (บาท)
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={repairCost}
                  onChange={(e) => setRepairCost(e.target.value)}
                />
              </label>
              <label>
                ค่าแรง (บาท)
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={laborCost}
                  onChange={(e) => setLaborCost(e.target.value)}
                />
              </label>
            </div>
            <div className="form-actions">
              <button type="button" disabled={busy} onClick={() => setCompleteOpen(false)}>
                ยกเลิก
              </button>
              <button className="primary" disabled={busy}>
                {busy ? 'กำลังบันทึก…' : 'ยืนยันซ่อมเสร็จ'}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {approve && (
        <ConfirmDialog
          title="ยืนยันอนุมัติจำหน่ายทรัพย์สิน?"
          message="การอนุมัติจะเปลี่ยนสถานะทรัพย์สิน คืนสิทธิ์ซอฟต์แวร์ และหยุดแผนบำรุงรักษาที่ผูกอยู่โดยเก็บประวัติไว้ทั้งหมด"
          busy={busy}
          onClose={() => setApprove(false)}
          onConfirm={async () => {
            setBusy(true);
            try {
              await rpc('approve_disposal', { p_id: row.id });
              void invalidateModule(qc, module.key, row.id);
              setApprove(false);
              toast.success('อนุมัติจำหน่ายแล้ว');
            } catch (e) {
              toast.error(friendlyError(e));
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
      {rejectOpen && (
        <ConfirmDialog
          title="ยืนยันไม่อนุมัติคำขอจำหน่าย?"
          message="ทรัพย์สินจะยังคงอยู่ในสถานะเดิม และคำขอนี้จะถูกบันทึกว่าไม่อนุมัติ"
          busy={busy}
          onClose={() => setRejectOpen(false)}
          onConfirm={async () => {
            setBusy(true);
            try {
              await rpc('reject_disposal', { p_id: row.id, p_reason: rejectReason });
              void invalidateModule(qc, module.key, row.id);
              setRejectOpen(false);
              setRejectReason('');
              toast.success('บันทึกว่าไม่อนุมัติแล้ว');
            } catch (e) {
              toast.error(friendlyError(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            เหตุผลที่ไม่อนุมัติ
            <textarea
              rows={2}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="ระบุเหตุผลประกอบการพิจารณา (ไม่บังคับ)"
            />
          </label>
        </ConfirmDialog>
      )}
      {woAction && (
        <ConfirmDialog
          title={woAction === 'verify' ? 'ยืนยันตรวจรับใบงานซ่อม?' : 'ยืนยันปิดใบงานซ่อม?'}
          message={
            woAction === 'verify'
              ? 'การตรวจรับจะบันทึกว่าตรวจสอบผลการซ่อมเรียบร้อยแล้ว'
              : 'เมื่อปิดใบงานแล้วจะไม่สามารถกลับมาเปิดแก้ไขได้อีก'
          }
          tone={woAction === 'verify' ? 'primary' : 'danger'}
          confirmLabel={woAction === 'verify' ? 'ตรวจรับงาน' : 'ปิดใบงาน'}
          busy={busy}
          onClose={() => setWoAction(null)}
          onConfirm={async () => {
            setBusy(true);
            try {
              await rpc(woAction === 'verify' ? 'verify_work_order' : 'close_work_order', {
                p_id: row.id,
                p_notes: woNotes,
              });
              void invalidateModule(qc, module.key, row.id);
              setWoAction(null);
              setWoNotes('');
              toast.success(woAction === 'verify' ? 'ตรวจรับใบงานแล้ว' : 'ปิดใบงานเรียบร้อยแล้ว');
            } catch (e) {
              toast.error(friendlyError(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            หมายเหตุจากหัวหน้างาน
            <textarea
              rows={2}
              value={woNotes}
              onChange={(e) => setWoNotes(e.target.value)}
              placeholder="ระบุหมายเหตุเพิ่มเติม (ไม่บังคับ)"
            />
          </label>
        </ConfirmDialog>
      )}
      {pending && (
        <ConfirmDialog
          title="ยืนยันการดำเนินงาน"
          message="การดำเนินการนี้จะเปลี่ยนข้อมูลการปฏิบัติงานและบันทึกประวัติ"
          tone={
            form?.key === 'asset_disposals' ||
            ['Closed', 'Cancelled'].includes(String(pending.status))
              ? 'danger'
              : 'primary'
          }
          busy={busy}
          onClose={() => setPending(null)}
          onConfirm={() => void commit(pending)}
        />
      )}
      {printDoc && (
        <PrintDocumentModal
          kind={printDoc}
          row={row}
          labels={labels}
          onClose={() => setPrintDoc(null)}
        />
      )}
      {quickRepairOpen && module.key === 'assets' && (
        <QuickRepairModal
          asset={row}
          locationText={
            [
              labels.site_id?.[String(row.site_id)],
              labels.department_id?.[String(row.department_id)],
              labels.location_id?.[String(row.location_id)],
            ]
              .filter(Boolean)
              .join(' · ') || undefined
          }
          onClose={() => setQuickRepairOpen(false)}
        />
      )}
    </>
  );
}
export type DetailRow = Row;
