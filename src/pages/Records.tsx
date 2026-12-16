import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Plus,
  Download,
  Upload,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  Pencil,
  PanelRightOpen,
  Trash2,
  SlidersHorizontal,
  QrCode,
  Printer,
  RotateCcw,
  KeyRound,
  Ban,
  CheckCircle2,
  MoreHorizontal,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Module, Row, Value } from '../types/domain';
import { list, save, saveLocalUser, remove, removeMany, all, audit, localToday, getMany } from '../services/data';
import { invalidateModule } from '../services/query-cache';
import { masterKeys } from '../lib/modules';
import { breadcrumbsForModule } from '../lib/navigation';
import { can, friendlyError } from '../lib/permissions';
import { useAuth } from '../app/auth';
import {
  PageHeader,
  StatusBadge,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  ConfirmDialog,
  Modal,
  SearchInput,
} from '../components/ui';
import { RecordForm } from '../components/RecordForm';
import { QuickViewDrawer } from '../components/QuickViewDrawer';
import { QuickRepairModal } from '../components/QuickRepairModal';
import { CreateUserModal, ResetPasswordModal } from '../components/AdminUserModals';
import { fetchUsersAuthStatus, setUserBanned } from '../services/admin-users';
import { PrintListModal } from '../components/PrintDocuments';
import { BulkEditAssetsModal } from '../components/BulkEditAssetsModal';
import { depreciation, sla } from '../lib/validation';
import { money } from '../lib/theme';
import { useLabels } from '../services/labels';
import { displayValue, fieldLabel, formatDate, localizeExportRows, t } from '../lib/locale';
import { isImportableModule } from '../lib/import-config';
import { isDemo } from '../lib/supabase';
import AccessEditor from './AccessEditor';

const moduleDescriptions: Record<string, string> = {
  assets: 'ทะเบียนทรัพย์สินกลาง ติดตามสถานะ ที่ตั้ง ผู้ครอบครอง และประวัติการใช้งานครบวงจร',
  asset_assignments: 'บันทึกการมอบหมาย ยืม และรับคืนทรัพย์สินจากพนักงานหรือแผนก',
  asset_movements: 'ติดตามการโอนย้าย เปลี่ยนสถานที่ และส่งซ่อมภายนอกของทรัพย์สิน',
  maintenance_requests: 'รับแจ้งปัญหาอุปกรณ์ ติดตามความเร่งด่วน และเชื่อมต่อไปยังใบงานซ่อม',
  work_orders: 'วางแผน มอบหมายช่าง ติดตามเวลา SLA บันทึกค่าใช้จ่าย และตรวจรับงานซ่อม',
  pm_plans: 'กำหนดรอบบำรุงรักษาเชิงป้องกันและสร้างใบงานซ่อมอัตโนมัติตามกำหนด',
  spare_parts: 'ควบคุมจำนวนคงเหลือ จุดสั่งซื้อ และต้นทุนเฉลี่ยของอะไหล่ในคลัง',
  inventory_transactions: 'ประวัติการรับเข้า เบิกออก คืนเข้าคลัง และปรับยอดสต็อกอะไหล่',
  software: 'ทะเบียนซอฟต์แวร์และแอปพลิเคชันที่ใช้งานภายในองค์กร',
  software_installations: 'รายการติดตั้งซอฟต์แวร์บนอุปกรณ์แต่ละเครื่อง',
  software_licenses: 'บริหารจำนวนสิทธิ์ใช้งานซอฟต์แวร์ วันหมดอายุ และโควตาคงเหลือ',
  license_allocations: 'การจัดสรรสิทธิ์ใช้งานซอฟต์แวร์ให้พนักงานหรือเครื่องคอมพิวเตอร์',
  vendors: 'ทะเบียนผู้ขาย ผู้รับเหมา และผู้ให้บริการซ่อมบำรุง',
  contracts: 'ติดตามสัญญาบริการ มูลค่าสัญญา และแจ้งเตือนก่อนวันหมดอายุ',
  purchase_records: 'บันทึกใบสั่งซื้อ ใบแจ้งหนี้ และต้นทุนการจัดซื้อทรัพย์สิน',
  depreciation_records: 'ประมาณการค่าเสื่อมราคาแบบเส้นตรงและมูลค่าตามบัญชีคงเหลือ',
  asset_disposals: 'จัดการคำขอจำหน่าย เลิกใช้งาน และขั้นตอนอนุมัติอย่างมีประวัติตรวจสอบ',
  profiles: 'จัดการข้อมูลผู้ใช้งานและกำหนดบทบาทสิทธิ์การเข้าถึงระบบ',
  roles: 'กำหนดบทบาทและสิทธิ์การเข้าถึงแยกตามหมวดงานและการดำเนินการ',
  system_settings: 'ตั้งค่าพารามิเตอร์ระบบ เช่น จำนวนวันแจ้งเตือนประกันและสิทธิ์ใช้งานล่วงหน้า',
  audit_logs: 'บันทึกประวัติการเปลี่ยนแปลงและการใช้งานทั้งหมดเพื่อการตรวจสอบย้อนหลัง',
};

export async function exportRows(module: Module, filters: Parameters<typeof list>[1]) {
  const rawRows = await all(module.key, filters);
  // Resolve FK references into human-readable names so Excel reports are immediately usable by staff.
  const refFields = module.fields.filter((f) => f.ref);
  const labelMaps: Record<string, Record<string, string>> = {};
  const uniqueRefs = [...new Set(refFields.map((f) => f.ref!))];
  await Promise.all(
    uniqueRefs.map(async (ref) => {
      const ids = new Set<string>();
      for (const f of refFields.filter((field) => field.ref === ref)) {
        for (const r of rawRows) {
          const v = r[f.key];
          if (v && typeof v === 'string') ids.add(v);
        }
      }
      if (!ids.size) return;
      const fetched = await getMany(ref, [...ids]);
      labelMaps[ref] = Object.fromEntries(
        fetched.map((row) => [
          row.id,
          row.code && row.name
            ? `${row.code} · ${row.name}`
            : String(row.name ?? row.code ?? row.id),
        ]),
      );
    }),
  );

  const rows = rawRows.map((r) => {
    const resolved: Record<string, unknown> = { ...r };
    for (const f of refFields) {
      const val = r[f.key];
      if (val && typeof val === 'string' && labelMaps[f.ref!]?.[val]) {
        resolved[f.key] = labelMaps[f.ref!][val];
      }
    }
    if (module.key === 'depreciation_records') {
      const dep = depreciation(r);
      return {
        ...resolved,
        annual_depreciation: Math.round(dep.annual * 100) / 100,
        accumulated_depreciation: Math.round(dep.accumulated * 100) / 100,
        book_value: Math.round(dep.book * 100) / 100,
        remaining_years: Math.round(dep.remaining * 100) / 100,
      };
    }
    if (module.key === 'purchase_records') {
      return { ...resolved, total_amount: Number(r.quantity) * Number(r.unit_price) };
    }
    return resolved;
  });
  await audit(module.key, 'EXPORT');
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(localizeExportRows(rows, module.fields, module.key)),
    'ข้อมูล',
  );
  XLSX.writeFile(wb, module.key + '-' + localToday() + '.xlsx');
}

function loadSavedColumns(moduleKey: string, fallback: string[], validKeys: string[]): string[] {
  try {
    const raw = localStorage.getItem('cm-asset-360-cols-v3:' + moduleKey);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return fallback;
    const validSet = new Set(validKeys);
    const cleaned = parsed.map(String).filter((k) => validSet.has(k));
    return cleaned.length > 0 ? cleaned : fallback;
  } catch {
    return fallback;
  }
}

function saveColumnsPreference(moduleKey: string, cols: string[] | null) {
  try {
    if (cols) localStorage.setItem('cm-asset-360-cols-v3:' + moduleKey, JSON.stringify(cols));
    else localStorage.removeItem('cm-asset-360-cols-v3:' + moduleKey);
  } catch {
    // Ignore storage quota errors.
  }
}

const emptyFilters: Record<string, string> = {};

export default function Records({
  module,
  viewKey,
  initialNew = false,
  fixedFilters = emptyFilters,
  embedded = false,
}: {
  module: Module;
  viewKey?: string;
  initialNew?: boolean;
  fixedFilters?: Record<string, string>;
  embedded?: boolean;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { grants, user: currentUser } = useAuth();
  const qc = useQueryClient();
  const colStorageKey = viewKey ?? module.key;
  const currentReturnTo = location.pathname + location.search;

  const parseFiltersFromParams = (params: URLSearchParams) => {
    const next: Record<string, string> = { ...fixedFilters };
    if (!embedded) {
      for (const [k, v] of params.entries()) {
        if (!['q', 'page', 'size', 'sort', 'dir'].includes(k) && v) next[k] = v;
      }
    }
    return next;
  };

  const canManageUsersLive =
    !isDemo && module.key === 'profiles' && can(grants, 'roles', 'manage');
  const canCreate =
    (!module.noCreate || (isDemo && module.key === 'profiles')) &&
    can(grants, module.key, 'create');
  const canCreateLiveUser = canManageUsersLive && can(grants, 'profiles', 'create');

  const [search, setSearch] = useState(() => (embedded ? '' : (searchParams.get('q') ?? '')));
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const [page, setPage] = useState(() =>
    embedded ? 0 : Math.max(0, Number(searchParams.get('page') ?? 0) || 0),
  );
  const [pageSize, setPageSize] = useState(() => {
    if (embedded) return 20;
    const raw = Number(searchParams.get('size') ?? 20);
    return [20, 50, 100].includes(raw) ? raw : 20;
  });
  const [sort, setSort] = useState(() =>
    embedded ? 'created_at' : (searchParams.get('sort') ?? 'created_at'),
  );
  const [ascending, setAscending] = useState(() =>
    embedded ? false : searchParams.get('dir') === 'asc',
  );
  const [filters, setFilters] = useState<Record<string, string>>(() =>
    parseFiltersFromParams(searchParams),
  );
  const [columns, setColumns] = useState<string[]>(() =>
    loadSavedColumns(
      colStorageKey,
      module.columns,
      module.fields.map((f) => f.key),
    ),
  );
  const [showColumns, setShowColumns] = useState(false);
  const [editing, setEditing] = useState<Row | undefined>();
  const [previewRow, setPreviewRow] = useState<Row | null>(null);
  const [quickRepairAsset, setQuickRepairAsset] = useState<Row | null>(null);
  const [userMenuRowId, setUserMenuRowId] = useState<string | null>(null);
  const [open, setOpen] = useState(() => initialNew && canCreate);
  const lastWrittenParamsRef = useRef<string | null>(null);
  const [pending, setPending] = useState<{
    values: Record<string, Value | undefined>;
    id?: string;
  } | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [pageJump, setPageJump] = useState('');
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);

  useEffect(() => {
    if (!userMenuRowId) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement)?.closest?.('.user-row-menu')) setUserMenuRowId(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setUserMenuRowId(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [userMenuRowId]);
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [roleEditing, setRoleEditing] = useState<Row | null>(null);
  const [createUserOpen, setCreateUserOpen] = useState(() => initialNew && canCreateLiveUser);
  const [passwordEditing, setPasswordEditing] = useState<Row | null>(null);
  const [banTarget, setBanTarget] = useState<{ row: Row; nextBanned: boolean } | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 200);
    return () => clearTimeout(timer);
  }, [search]);

  // Keep state synchronized when navigating via Browser Back/Forward or incoming filter links.
  const currentParamsStr = searchParams.toString();
  const currentParamsRef = useRef(currentParamsStr);
  currentParamsRef.current = currentParamsStr;

  useEffect(() => {
    if (embedded) return;
    if (lastWrittenParamsRef.current === currentParamsStr) {
      lastWrittenParamsRef.current = null;
      return;
    }
    const nextQ = searchParams.get('q') ?? '';
    setSearch(nextQ);
    setDebouncedSearch(nextQ);
    setPage(Math.max(0, Number(searchParams.get('page') ?? 0) || 0));
    const nextSize = Number(searchParams.get('size') ?? 20);
    setPageSize([20, 50, 100].includes(nextSize) ? nextSize : 20);
    setSort(searchParams.get('sort') ?? 'created_at');
    setAscending(searchParams.get('dir') === 'asc');
    setFilters(parseFiltersFromParams(searchParams));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [embedded, currentParamsStr]);

  // Persist view state in URL query params (when top-level page) so Back button & shared links retain filters.
  // Deliberately omits `currentParamsStr` from deps to prevent stale-state writeback races on Back/Nav.
  useEffect(() => {
    if (embedded) return;
    const params = new URLSearchParams();
    if (debouncedSearch) params.set('q', debouncedSearch);
    if (page > 0) params.set('page', String(page));
    if (pageSize !== 20) params.set('size', String(pageSize));
    if (sort !== 'created_at') params.set('sort', sort);
    if (ascending) params.set('dir', 'asc');
    for (const [k, v] of Object.entries(filters)) {
      if (v && fixedFilters[k] !== v) params.set(k, v);
    }
    const nextStr = params.toString();
    if (nextStr !== currentParamsRef.current) {
      lastWrittenParamsRef.current = nextStr;
      setSearchParams(params, { replace: true });
    }
  }, [
    embedded,
    debouncedSearch,
    page,
    pageSize,
    sort,
    ascending,
    filters,
    fixedFilters,
    setSearchParams,
  ]);

  // Clear stale row selections when search or filters change, and scroll table back to top on page change.
  const filterKeyStr = JSON.stringify(filters);
  useEffect(() => {
    setSelectedIds([]);
  }, [debouncedSearch, filterKeyStr]);

  useEffect(() => {
    if (tableScrollRef.current) tableScrollRef.current.scrollTop = 0;
  }, [page, pageSize]);

  const isUsers = module.key === 'profiles';
  const manageRoles = can(grants, 'roles', 'manage');
  const rolesQuery = useQuery({
    queryKey: ['user-role-summary'],
    enabled: isUsers && manageRoles,
    queryFn: async () => ({ roles: await all('roles'), assignments: await all('user_roles') }),
  });
  const authStatusQuery = useQuery({
    queryKey: ['admin-users-auth-status'],
    enabled: isUsers && !isDemo && manageRoles,
    staleTime: 30_000,
    queryFn: fetchUsersAuthStatus,
  });
  const banMutation = useMutation({
    mutationFn: ({ userId, banned }: { userId: string; banned: boolean }) =>
      setUserBanned(userId, banned),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ['admin-users-auth-status'] });
      setBanTarget(null);
      toast.success(vars.banned ? 'ระงับบัญชีผู้ใช้งานเรียบร้อยแล้ว' : 'เปิดใช้งานบัญชีผู้ใช้งานแล้ว');
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const departmentsBySiteQuery = useQuery({
    queryKey: ['departments-by-site'],
    enabled: module.key === 'assets',
    staleTime: 300000,
    queryFn: () => all('departments', { select: 'id,code,name,site_id' }).catch(() => [] as Row[]),
  });
  const roleIdsFor = (userId: string) =>
    rolesQuery.data?.assignments
      .filter((assignment) => assignment.user_id === userId)
      .map((assignment) => String(assignment.role_id)) ?? [];

  const effectiveFilters = useMemo(
    () => ({ ...filters, ...fixedFilters }),
    [filters, fixedFilters],
  );
  const options = { search: debouncedSearch, page, size: pageSize, sort, ascending, filters: effectiveFilters };
  const query = useQuery({
    queryKey: ['รายการ', module.key, options],
    queryFn: () => list(module.key, options),
    enabled: can(grants, module.key, 'view'),
    placeholderData: keepPreviousData,
  });

  const filterFields = useMemo(
    () =>
      module.fields
        .filter(
          (f) =>
            !fixedFilters[f.key] &&
            (module.key === 'assets'
              ? ['category_id', 'site_id', 'department_id', 'status'].includes(f.key)
              : Boolean(f.options || f.ref)),
        )
        .slice(0, 8),
    [module.fields, module.key, fixedFilters],
  );

  const labelModule = useMemo(
    () => ({
      ...module,
      fields: module.fields.filter(
        (f) => columns.includes(f.key) || filterFields.some((v) => v.key === f.key),
      ),
    }),
    [module, columns, filterFields],
  );
  const extraFilterIds = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(effectiveFilters)) {
      if (v && !k.startsWith('__')) map[k] = [v];
    }
    return map;
  }, [effectiveFilters]);
  const labels = useLabels(labelModule, query.data?.rows ?? [], true, extraFilterIds);

  const mutation = useMutation({
    mutationFn: ({ values, id }: { values: Record<string, Value | undefined>; id?: string }) =>
      isUsers && isDemo
        ? saveLocalUser(values, id, manageRoles ? selectedRoles : undefined)
        : save(module.key, values, id),
    onSuccess: (_data, vars) => {
      void invalidateModule(qc, module.key, vars.id);
      setOpen(false);
      setEditing(undefined);
      setPending(null);
      toast.success('บันทึกข้อมูลแล้ว');
      if (initialNew) navigate(module.path);
    },
    onError: (e) => toast.error(friendlyError(e)),
  });

  const deletion = useMutation({
    mutationFn: (id: string) => remove(module.key, id),
    onSuccess: (_data, id) => {
      void invalidateModule(qc, module.key, id);
      setDeleting(null);
      setSelectedIds((prev) => prev.filter((x) => x !== id));
      toast.success('ลบข้อมูลแล้ว');
    },
    onError: (e) => toast.error(friendlyError(e)),
  });

  async function submit(values: Record<string, Value | undefined>) {
    const args = { values, id: editing?.id };
    if (
      ['asset_movements', 'asset_disposals', 'inventory_transactions'].includes(module.key) ||
      ['Closed', 'Cancelled'].includes(String(values.status))
    ) {
      setPending(args);
      return;
    }
    await mutation.mutateAsync(args).catch(() => {});
  }

  if (!can(grants, module.key, 'view'))
    return <EmptyState text="คุณไม่มีสิทธิ์เข้าถึงหมวดงานนี้" />;

  const allowBulkQr = !embedded && module.key === 'assets';
  const allowBulkDelete =
    !embedded &&
    !module.noDelete &&
    !module.immutable &&
    can(grants, module.key, 'delete') &&
    (masterKeys.includes(module.key) || ['employees', 'vendors'].includes(module.key));
  const allowBulkSelect = allowBulkQr || allowBulkDelete;
  const showActionsCol =
    !embedded ||
    (!module.immutable &&
      (can(grants, module.key, 'update') ||
        (!module.noDelete && can(grants, module.key, 'delete')))) ||
    (isUsers && manageRoles);
  const pageRows = query.data?.rows ?? [];
  const allOnPageSelected =
    allowBulkSelect && pageRows.length > 0 && pageRows.every((r) => selectedIds.includes(r.id));
  const totalPages = Math.max(1, Math.ceil((query.data?.count ?? 0) / pageSize));

  const warrantyLabels: Record<string, string> = {
    active: 'ใช้งานอยู่',
    '30': 'หมดอายุใน 30 วัน',
    '60': 'หมดอายุใน 60 วัน',
    '90': 'หมดอายุใน 90 วัน',
    expired: 'หมดอายุแล้ว',
  };
  const activeFilterChips = Object.entries(filters)
    .filter(
      ([k, v]) =>
        v &&
        fixedFilters[k] !== v &&
        (!k.startsWith('__') || ['__warranty', '__open', '__overdue', '__expiring'].includes(k)),
    )
    .map(([k, v]) => {
      if (k === '__warranty') {
        return { key: k, label: `การรับประกัน: ${warrantyLabels[v] ?? v}` };
      }
      if (k === '__open') {
        return { key: k, label: 'สถานะ: เฉพาะรายการค้างอยู่' };
      }
      if (k === '__overdue') {
        return { key: k, label: 'แผนบำรุงรักษา: เกินกำหนด' };
      }
      if (k === '__expiring') {
        return { key: k, label: `สิทธิ์ใช้งาน: หมดอายุใน ${v} วัน` };
      }
      const field = module.fields.find((f) => f.key === k);
      const valLabel = field?.ref ? (labels[k]?.[v] ?? v) : t(v);
      return { key: k, label: `${field?.label ?? k}: ${valLabel}` };
    });

  const headerActions = (
    <>
      {!embedded && isImportableModule(module.key) && can(grants, module.key, 'create') && (
        <Link className="button" to={`/asset-import?module=${module.key}`}>
          <Upload size={16} />
          นำเข้า Excel
        </Link>
      )}
      {!embedded && (
        <button type="button" onClick={() => setPrintOpen(true)}>
          <Printer size={16} />
          พิมพ์
        </button>
      )}
      {can(grants, module.key, 'export') && (
        <button
          type="button"
          disabled={exporting}
          onClick={async () => {
            setExporting(true);
            try {
              await exportRows(module, { ...options, search });
              toast.success('ดาวน์โหลดไฟล์ส่งออกแล้ว');
            } catch (e) {
              toast.error(friendlyError(e));
            } finally {
              setExporting(false);
            }
          }}
        >
          <Download size={16} />
          {exporting ? 'กำลังส่งออก…' : 'ส่งออก'}
        </button>
      )}
      {canCreateLiveUser && (
        <button type="button" className="primary" onClick={() => setCreateUserOpen(true)}>
          <Plus size={17} />
          {'เพิ่ม' + module.singular}
        </button>
      )}
      {(!module.noCreate || (isDemo && module.key === 'profiles')) &&
        can(grants, module.key, 'create') && (
          <button
            type="button"
            className="primary"
            onClick={() => {
              setEditing(undefined);
              setSelectedRoles([]);
              setOpen(true);
            }}
          >
            <Plus size={17} />
            {'เพิ่ม' + module.singular}
          </button>
        )}
    </>
  );

  return (
    <>
      {embedded ? (
        <div className="section-heading">
          <h2>{module.title}</h2>
          <div className="actions">{headerActions}</div>
        </div>
      ) : (
        <PageHeader
          title={module.title}
          description={
            moduleDescriptions[module.key] ?? 'จัดการข้อมูลการปฏิบัติงานให้ถูกต้องและเชื่อมโยงกัน'
          }
          breadcrumbs={breadcrumbsForModule(module.key, module.title, location.pathname)}
        >
          {headerActions}
        </PageHeader>
      )}
      {module.key === 'profiles' && (
        <p className="notice">
          {isDemo
            ? 'เพิ่มข้อมูลผู้ใช้งานสำหรับทดลองบนเครื่องได้ เปิดข้อมูลผู้ใช้เพื่อกำหนดบทบาท ข้อมูลนี้ยังไม่ใช่บัญชีเข้าสู่ระบบจริง โหมดทดลองยังใช้งานด้วยสิทธิ์ผู้ดูแลระบบ'
            : canCreateLiveUser
              ? 'สามารถเพิ่มผู้ใช้งานใหม่ กำหนดบทบาท และตั้งรหัสผ่านใหม่ได้โดยตรงจากหน้านี้ บัญชีที่สร้างจะพร้อมเข้าสู่ระบบทันที'
              : 'รายชื่อผู้ใช้งานและบทบาทสิทธิ์ในระบบ การเพิ่มบัญชี ตั้งรหัสผ่าน หรือเปลี่ยนบทบาทสงวนไว้สำหรับผู้ดูแลระบบสูงสุด'}
        </p>
      )}
      <section className="panel">
        <div className="table-toolbar">
          <SearchInput
            ariaLabel="ค้นหารายการ"
            placeholder={'ค้นหา' + module.title.toLowerCase() + '…'}
            value={search}
            onChange={(val) => {
              setSearch(val);
              setPage(0);
            }}
          />
          <span className="muted">{(query.data?.count ?? 0).toLocaleString('th-TH')} รายการ</span>
          <button
            type="button"
            aria-expanded={showColumns}
            onClick={() => setShowColumns(!showColumns)}
          >
            <SlidersHorizontal size={16} />
            คอลัมน์
          </button>
        </div>
        {allowBulkSelect && selectedIds.length > 0 && (
          <div className="bulk-bar">
            <strong>เลือกแล้ว {selectedIds.length} รายการ</strong>
            <div className="actions">
              {allowBulkQr && can(grants, 'assets', 'update') && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => setBulkEditOpen(true)}
                >
                  <Pencil size={15} />
                  แก้ไขหมวดหมู่ / สาขา / แผนก
                </button>
              )}
              {allowBulkQr && (
                <button
                  type="button"
                  onClick={() => navigate('/qr?ids=' + encodeURIComponent(selectedIds.join(',')))}
                >
                  <QrCode size={16} />
                  พิมพ์ป้าย QR ที่เลือก
                </button>
              )}
              {allowBulkDelete && (
                <button
                  type="button"
                  className="danger"
                  disabled={bulkDeleting}
                  onClick={() => setBulkDeleteOpen(true)}
                >
                  <Trash2 size={15} />
                  ลบที่เลือก ({selectedIds.length})
                </button>
              )}
              <button type="button" onClick={() => setSelectedIds([])}>
                ยกเลิกการเลือก
              </button>
            </div>
          </div>
        )}
        {filterFields.length > 0 && (
          <div className="filters">
            {filterFields.map((f) => {
              let refEntries = f.ref ? Object.entries(labels[f.key] ?? {}) : [];
              if (
                module.key === 'assets' &&
                f.key === 'department_id' &&
                filters.site_id &&
                departmentsBySiteQuery.data
              ) {
                const allowedDeptIds = new Set(
                  departmentsBySiteQuery.data
                    .filter((d) => !d.site_id || String(d.site_id) === filters.site_id)
                    .map((d) => d.id),
                );
                refEntries = refEntries.filter(([id]) => allowedDeptIds.has(id));
              }
              return (
                <label key={f.key}>
                  <span>{f.label}</span>
                  <select
                    value={filters[f.key] ?? ''}
                    onChange={(e) => {
                      const next = { ...filters, [f.key]: e.target.value };
                      // Clear selected department when site changes to a site that does not contain it.
                      if (
                        module.key === 'assets' &&
                        f.key === 'site_id' &&
                        next.department_id &&
                        e.target.value &&
                        departmentsBySiteQuery.data
                      ) {
                        const dept = departmentsBySiteQuery.data.find(
                          (d) => d.id === next.department_id,
                        );
                        if (dept?.site_id && String(dept.site_id) !== e.target.value) {
                          next.department_id = '';
                        }
                      }
                      setFilters(next);
                      setPage(0);
                    }}
                  >
                    <option value="">ทั้งหมด</option>
                    {f.options?.map((o) => (
                      <option key={o} value={o}>
                        {t(o)}
                      </option>
                    ))}
                    {refEntries.map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              );
            })}
            {module.key === 'assets' && (
              <label>
                <span>การรับประกัน</span>
                <select
                  aria-label="ตัวกรองการรับประกัน"
                  value={filters.__warranty ?? ''}
                  onChange={(e) => {
                    setFilters({ ...filters, __warranty: e.target.value });
                    setPage(0);
                  }}
                >
                  <option value="">ทั้งหมด</option>
                  <option value="active">ใช้งานอยู่</option>
                  <option value="30">หมดอายุภายใน 30 วัน</option>
                  <option value="60">หมดอายุภายใน 60 วัน</option>
                  <option value="90">หมดอายุภายใน 90 วัน</option>
                  <option value="expired">หมดอายุ</option>
                </select>
              </label>
            )}
            {(activeFilterChips.length > 0 || debouncedSearch) && (
              <button
                type="button"
                onClick={() => {
                  setFilters(fixedFilters);
                  setSearch('');
                  setDebouncedSearch('');
                  setPage(0);
                }}
              >
                ล้างตัวกรอง
              </button>
            )}
          </div>
        )}
        {(activeFilterChips.length > 0 || debouncedSearch) && (
          <div className="active-chips" aria-label="ตัวกรองที่ใช้งานอยู่">
            {debouncedSearch && (
              <span className="filter-chip">
                ค้นหา: &ldquo;{debouncedSearch}&rdquo;
                <button
                  type="button"
                  aria-label="ล้างคำค้นหา"
                  onClick={() => {
                    setSearch('');
                    setDebouncedSearch('');
                    setPage(0);
                  }}
                >
                  <X size={12} />
                </button>
              </span>
            )}
            {activeFilterChips.map((chip) => (
              <span className="filter-chip" key={chip.key}>
                {chip.label}
                <button
                  type="button"
                  aria-label={'ลบตัวกรอง ' + chip.label}
                  onClick={() => {
                    const next = { ...filters };
                    delete next[chip.key];
                    setFilters(next);
                    setPage(0);
                  }}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
        {showColumns && (
          <div className="column-picker">
            {module.fields.map((f) => (
              <label key={f.key}>
                <input
                  type="checkbox"
                  checked={columns.includes(f.key)}
                  onChange={() => {
                    let next: string[];
                    if (columns.includes(f.key)) {
                      if (columns.length <= 1) return;
                      next = columns.filter((c) => c !== f.key);
                    } else {
                      next = [...columns, f.key];
                    }
                    setColumns(next);
                    saveColumnsPreference(colStorageKey, next);
                  }}
                />
                {f.label}
              </label>
            ))}
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setColumns(module.columns);
                saveColumnsPreference(colStorageKey, null);
              }}
            >
              <RotateCcw size={14} />
              รีเซ็ตค่าเริ่มต้น
            </button>
          </div>
        )}
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState retry={() => void query.refetch()} />
        ) : !pageRows.length ? (
          <EmptyState
            text={
              activeFilterChips.length > 0 || debouncedSearch
                ? 'ไม่พบรายการที่ตรงกับตัวกรองหรือคำค้นหา'
                : undefined
            }
          >
            {(activeFilterChips.length > 0 || debouncedSearch) && (
              <button
                type="button"
                onClick={() => {
                  setFilters({ ...fixedFilters });
                  setSearch('');
                  setDebouncedSearch('');
                  setPage(0);
                }}
              >
                ล้างตัวกรองทั้งหมด
              </button>
            )}
          </EmptyState>
        ) : (
          <div
            ref={tableScrollRef}
            className={'table-scroll' + (query.isPlaceholderData ? ' is-loading-page' : '')}
          >
            <table>
              <thead>
                <tr>
                  {allowBulkSelect && (
                    <th style={{ width: 40 }}>
                      <input
                        type="checkbox"
                        aria-label="เลือกทั้งหมดในหน้านี้"
                        checked={allOnPageSelected}
                        onChange={() =>
                          setSelectedIds(
                            allOnPageSelected
                              ? selectedIds.filter((id) => !pageRows.some((r) => r.id === id))
                              : [...new Set([...selectedIds, ...pageRows.map((r) => r.id)])],
                          )
                        }
                      />
                    </th>
                  )}
                  {columns.map((c) => {
                    const isSorted = sort === c;
                    return (
                      <th
                        key={c}
                        aria-sort={isSorted ? (ascending ? 'ascending' : 'descending') : 'none'}
                      >
                        <button
                          type="button"
                          className={'sort-button' + (isSorted ? ' sorted' : '')}
                          onClick={() => {
                            setSort(c);
                            setAscending(isSorted ? !ascending : true);
                            setPage(0);
                          }}
                        >
                          {fieldLabel(c, module.fields)}
                          {isSorted ? (
                            ascending ? (
                              <ArrowUp size={13} />
                            ) : (
                              <ArrowDown size={13} />
                            )
                          ) : (
                            <ArrowUpDown size={12} />
                          )}
                        </button>
                      </th>
                    );
                  })}
                  {[
                    'work_orders',
                    'depreciation_records',
                    'spare_parts',
                    'purchase_records',
                    'software_licenses',
                    'asset_disposals',
                  ].includes(module.key) && <th>ข้อมูลสรุป</th>}
                  {isUsers && <th>บทบาท</th>}
                  {isUsers && !isDemo && manageRoles && <th>สถานะบัญชี</th>}
                  {showActionsCol && <th className="col-actions">การดำเนินการ</th>}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row) => (
                  <tr key={row.id}>
                    {allowBulkSelect && (
                      <td>
                        <input
                          type="checkbox"
                          aria-label={'เลือก ' + String(row.code ?? row.name)}
                          checked={selectedIds.includes(row.id)}
                          onChange={() =>
                            setSelectedIds((prev) =>
                              prev.includes(row.id)
                                ? prev.filter((id) => id !== row.id)
                                : [...prev, row.id],
                            )
                          }
                        />
                      </td>
                    )}
                    {columns.map((c, i) => {
                      const isBadgeCol = ['status', 'priority'].includes(c);
                      const cellText =
                        labels[c]?.[String(row[c])] ?? displayValue(c, row[c], module.key);
                      const firstNonBadgeIdx = columns.findIndex(
                        (col) => !['status', 'priority'].includes(col),
                      );
                      const isLinkCol =
                        firstNonBadgeIdx === -1 ? i === 0 : i === firstNonBadgeIdx;
                      return (
                        <td key={c} title={isBadgeCol ? undefined : cellText}>
                          {isBadgeCol ? (
                            isLinkCol ? (
                              <Link
                                className="record-link"
                                to={module.path + '/' + row.id}
                                state={embedded ? undefined : { returnTo: currentReturnTo }}
                              >
                                <StatusBadge value={row[c]} />
                              </Link>
                            ) : (
                              <StatusBadge value={row[c]} />
                            )
                          ) : isLinkCol ? (
                            <Link
                              className="record-link"
                              to={module.path + '/' + row.id}
                              state={embedded ? undefined : { returnTo: currentReturnTo }}
                            >
                              {cellText}
                            </Link>
                          ) : (
                            cellText
                          )}
                        </td>
                      );
                    })}
                    {module.key === 'work_orders' && (
                      <td>
                        <StatusBadge value={sla(row)} />
                      </td>
                    )}
                    {module.key === 'depreciation_records' && (
                      <td>{money(depreciation(row).book)} มูลค่าตามบัญชี</td>
                    )}
                    {module.key === 'spare_parts' && (
                      <td>
                        <StatusBadge
                          value={
                            Number(row.quantity) <= Number(row.minimum_quantity)
                              ? 'Low stock'
                              : 'Available'
                          }
                        />
                      </td>
                    )}
                    {module.key === 'asset_disposals' && (
                      <td>
                        <StatusBadge value={row.approval_status ?? 'Pending'} />
                      </td>
                    )}
                    {module.key === 'software_licenses' && (
                      <td>
                        {String(row.allocated_quantity ?? 0)} จัดสรรแล้ว ·{' '}
                        {String(row.available_quantity ?? row.purchased_quantity)} คงเหลือ
                      </td>
                    )}
                    {module.key === 'purchase_records' && (
                      <td>{money(Number(row.quantity) * Number(row.unit_price))}</td>
                    )}
                    {isUsers && (
                      <td>
                        {!manageRoles
                          ? 'ไม่มีสิทธิ์ดูบทบาท'
                          : rolesQuery.isError
                            ? 'โหลดบทบาทไม่สำเร็จ'
                            : rolesQuery.isPending
                              ? 'กำลังโหลด…'
                              : roleIdsFor(row.id)
                                  .map((roleId) => {
                                    const role = rolesQuery.data?.roles.find((r) => r.id === roleId);
                                    return role ? t(String(role.name)) : 'บทบาทที่ไม่พบข้อมูล';
                                  })
                                  .join(', ') || 'ยังไม่ได้กำหนดบทบาท'}
                      </td>
                    )}
                    {isUsers && !isDemo && manageRoles && (
                      <td>
                        {authStatusQuery.isPending ? (
                          <span className="muted">กำลังตรวจ…</span>
                        ) : authStatusQuery.isError ? (
                          <span className="muted">—</span>
                        ) : (
                          (() => {
                            const st = authStatusQuery.data?.[row.id];
                            const banned = Boolean(st?.banned);
                            return (
                              <div>
                                <span className={'badge ' + (banned ? 'red' : 'green')}>
                                  {banned ? 'ระงับใช้งาน' : 'ใช้งานอยู่'}
                                </span>
                                {st?.last_sign_in_at && (
                                  <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                                    เข้าใช้ล่าสุด: {formatDate(st.last_sign_in_at, true)}
                                  </div>
                                )}
                              </div>
                            );
                          })()
                        )}
                      </td>
                    )}
                    {showActionsCol && (
                      <td className="col-actions">
                        <div className="actions">
                          {!embedded && (
                            <button
                              type="button"
                              aria-label="ดูข้อมูลด่วน"
                              title="ดูรายละเอียดด่วน"
                              className="icon-button"
                              onClick={() => setPreviewRow(row)}
                            >
                              <PanelRightOpen size={15} />
                            </button>
                          )}
                          {!module.immutable &&
                            can(grants, module.key, 'update') &&
                            !(
                              module.key === 'assets' &&
                              ['disposed', 'retired'].includes(String(row.status))
                            ) &&
                            !(
                              module.key === 'work_orders' &&
                              ['Closed', 'Cancelled'].includes(String(row.status))
                            ) && (
                              <button
                                type="button"
                                aria-label="แก้ไขรายการ"
                                className="icon-button"
                                disabled={isUsers && isDemo && manageRoles && !rolesQuery.data}
                                onClick={() => {
                                  setEditing(row);
                                  setSelectedRoles(roleIdsFor(row.id));
                                  setOpen(true);
                                }}
                              >
                                <Pencil size={15} />
                              </button>
                            )}
                          {isUsers && manageRoles && (
                            <div className="action-menu-wrap user-row-menu">
                              <button
                                type="button"
                                className="icon-button"
                                aria-label="จัดการบัญชีผู้ใช้"
                                aria-expanded={userMenuRowId === row.id}
                                title="จัดการบทบาท / รหัสผ่าน / สถานะบัญชี"
                                onClick={() =>
                                  setUserMenuRowId((cur) => (cur === row.id ? null : row.id))
                                }
                              >
                                <MoreHorizontal size={15} />
                              </button>
                              {userMenuRowId === row.id && (
                                <div className="action-menu panel" role="menu">
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setUserMenuRowId(null);
                                      setRoleEditing(row);
                                    }}
                                  >
                                    แก้ไขบทบาท
                                  </button>
                                  {!isDemo && can(grants, 'profiles', 'update') && (
                                    <>
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                          setUserMenuRowId(null);
                                          setPasswordEditing(row);
                                        }}
                                      >
                                        <KeyRound size={14} />
                                        ตั้งรหัสผ่านใหม่
                                      </button>
                                      {row.id !== currentUser?.id &&
                                        (() => {
                                          const banned = Boolean(
                                            authStatusQuery.data?.[row.id]?.banned,
                                          );
                                          return (
                                            <button
                                              type="button"
                                              role="menuitem"
                                              className={banned ? undefined : 'danger-item'}
                                              disabled={authStatusQuery.isPending}
                                              onClick={() => {
                                                setUserMenuRowId(null);
                                                setBanTarget({ row, nextBanned: !banned });
                                              }}
                                            >
                                              {banned ? (
                                                <CheckCircle2 size={14} />
                                              ) : (
                                                <Ban size={14} />
                                              )}
                                              {banned ? 'ปลดระงับบัญชี' : 'ระงับบัญชี'}
                                            </button>
                                          );
                                        })()}
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                          {!module.noDelete &&
                            !module.immutable &&
                            can(grants, module.key, 'delete') && (
                              <button
                                type="button"
                                aria-label="ลบรายการ"
                                className="icon-button"
                                onClick={() => setDeleting(row)}
                              >
                                <Trash2 size={15} />
                              </button>
                            )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <footer className="pagination">
          <span>
            หน้า {page + 1} จาก {totalPages}
            {query.data?.count ? ` · ทั้งหมด ${query.data.count.toLocaleString('th-TH')} รายการ` : ''}
          </span>
          <div className="actions" style={{ flexWrap: 'wrap' }}>
            {!embedded && (
              <select
                aria-label="จำนวนรายการต่อหน้า"
                className="page-size-select"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(0);
                }}
              >
                <option value={20}>20 / หน้า</option>
                <option value={50}>50 / หน้า</option>
                <option value={100}>100 / หน้า</option>
              </select>
            )}
            {totalPages > 2 && (
              <button type="button" disabled={page === 0} onClick={() => setPage(0)}>
                หน้าแรก
              </button>
            )}
            <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>
              ก่อนหน้า
            </button>
            {totalPages > 3 && (
              <form
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  const target = Math.max(1, Math.min(totalPages, Number(pageJump) || page + 1));
                  setPage(target - 1);
                  setPageJump('');
                }}
              >
                <input
                  type="number"
                  min={1}
                  max={totalPages}
                  aria-label="ไปที่หมายเลขหน้า"
                  placeholder={`${page + 1}/${totalPages}`}
                  value={pageJump}
                  onChange={(e) => setPageJump(e.target.value)}
                  style={{ width: 68, padding: '5px 8px', marginTop: 0, textAlign: 'center' }}
                />
              </form>
            )}
            <button
              type="button"
              disabled={(page + 1) * pageSize >= (query.data?.count ?? 0)}
              onClick={() => setPage(page + 1)}
            >
              ถัดไป
            </button>
            {totalPages > 2 && (
              <button
                type="button"
                disabled={page + 1 >= totalPages}
                onClick={() => setPage(totalPages - 1)}
              >
                สุดท้าย
              </button>
            )}
          </div>
        </footer>
      </section>
      {open && (
        <RecordForm
          module={module}
          record={editing}
          defaults={Object.fromEntries(
            Object.entries(fixedFilters).filter(([k]) => !k.startsWith('__')),
          )}
          busy={
            mutation.isPending ||
            (isUsers && isDemo && manageRoles && (rolesQuery.isPending || rolesQuery.isError))
          }
          onSubmit={submit}
          onClose={() => {
            setOpen(false);
            if (initialNew) navigate(module.path);
          }}
        >
          {isUsers && isDemo && manageRoles && (
            <fieldset className="panel padded">
              <legend>บทบาทของผู้ใช้</legend>
              <p className="muted">เลือกได้หลายบทบาท หรือเว้นไว้เพื่อกำหนดภายหลัง</p>
              {rolesQuery.isPending && <p>กำลังโหลดบทบาท…</p>}
              {rolesQuery.isError && <ErrorState retry={() => void rolesQuery.refetch()} />}
              {rolesQuery.data?.roles.map((role) => (
                <label className="check-row" key={role.id}>
                  <input
                    type="checkbox"
                    checked={selectedRoles.includes(role.id)}
                    disabled={mutation.isPending}
                    onChange={(event) =>
                      setSelectedRoles((current) =>
                        event.target.checked
                          ? [...current, role.id]
                          : current.filter((roleId) => roleId !== role.id),
                      )
                    }
                  />
                  {t(String(role.name))}
                </label>
              ))}
            </fieldset>
          )}
        </RecordForm>
      )}
      {roleEditing && (
        <Modal title={'แก้ไขบทบาท · ' + roleEditing.name} onClose={() => setRoleEditing(null)}>
          <AccessEditor module="profiles" record={roleEditing} />
          <div className="form-actions">
            <button type="button" onClick={() => setRoleEditing(null)}>
              ปิด
            </button>
          </div>
        </Modal>
      )}
      {createUserOpen && canCreateLiveUser && (
        <CreateUserModal
          roles={rolesQuery.data?.roles ?? []}
          rolesLoading={rolesQuery.isPending}
          rolesError={rolesQuery.isError}
          onRetryRoles={() => void rolesQuery.refetch()}
          onCreated={() => {
            void invalidateModule(qc, 'profiles');
          }}
          onClose={() => {
            setCreateUserOpen(false);
            if (initialNew) navigate(module.path);
          }}
        />
      )}
      {passwordEditing && !isDemo && manageRoles && (
        <ResetPasswordModal user={passwordEditing} onClose={() => setPasswordEditing(null)} />
      )}
      {banTarget && !isDemo && manageRoles && (
        <ConfirmDialog
          title={
            banTarget.nextBanned
              ? `ระงับบัญชี ${String(banTarget.row.name ?? banTarget.row.email)}?`
              : `เปิดใช้งานบัญชี ${String(banTarget.row.name ?? banTarget.row.email)} อีกครั้ง?`
          }
          message={
            banTarget.nextBanned
              ? 'ผู้ใช้นี้จะไม่สามารถเข้าสู่ระบบได้จนกว่าผู้ดูแลระบบจะปลดระงับ แต่ประวัติการทำงานและข้อมูลเดิมทั้งหมดจะยังถูกเก็บไว้ครบถ้วน'
              : 'ผู้ใช้นี้จะสามารถกลับมาเข้าสู่ระบบด้วยบัญชีเดิมและสิทธิ์บทบาทเดิมได้ทันที'
          }
          tone={banTarget.nextBanned ? 'danger' : 'primary'}
          confirmLabel={banTarget.nextBanned ? 'ระงับบัญชี' : 'เปิดใช้งานบัญชี'}
          busy={banMutation.isPending}
          onClose={() => setBanTarget(null)}
          onConfirm={() =>
            banMutation.mutate({ userId: banTarget.row.id, banned: banTarget.nextBanned })
          }
        />
      )}
      {printOpen && (
        <PrintListModal
          module={module}
          columns={columns}
          options={{ ...options, search }}
          filterSummary={[
            ...(search.trim() ? [`ค้นหา: "${search.trim()}"`] : []),
            ...activeFilterChips.map((chip) => chip.label),
          ]}
          onClose={() => setPrintOpen(false)}
        />
      )}
      {bulkEditOpen && allowBulkQr && selectedIds.length > 0 && (
        <BulkEditAssetsModal
          selectedIds={selectedIds}
          onDone={() => {
            setBulkEditOpen(false);
            setSelectedIds([]);
            void invalidateModule(qc, 'assets');
          }}
          onClose={() => setBulkEditOpen(false)}
        />
      )}
      {bulkDeleteOpen && allowBulkDelete && selectedIds.length > 0 && (
        <ConfirmDialog
          title={`ยืนยันการลบ${module.singular} ${selectedIds.length} รายการ?`}
          message={
            ['departments', 'asset_categories', 'asset_subcategories', 'brands', 'asset_models', 'manufacturers'].includes(module.key)
              ? 'การลบไม่สามารถย้อนกลับได้ แต่ทรัพย์สินหรือประวัติที่เคยผูกกับรายการเหล่านี้จะยังคงอยู่ครบถ้วนโดยเคลียร์ช่องอ้างอิงเป็นค่าว่างให้โดยอัตโนมัติ'
              : 'การลบไม่สามารถย้อนกลับได้ และรายการที่ยังมีข้อมูลอื่นอ้างอิงอยู่จะถูกข้ามไว้ให้โดยอัตโนมัติ'
          }
          busy={bulkDeleting}
          onClose={() => setBulkDeleteOpen(false)}
          onConfirm={async () => {
            setBulkDeleting(true);
            try {
              const res = await removeMany(module.key, selectedIds);
              await invalidateModule(qc, module.key);
              setBulkDeleteOpen(false);
              setSelectedIds([]);
              if (res.failed === 0) {
                toast.success(`ลบข้อมูลแล้ว ${res.deleted} รายการ`);
              } else {
                toast.warning(
                  `ลบสำเร็จ ${res.deleted} รายการ · ไม่สามารถลบ ${res.failed} รายการ (${friendlyError(res.lastError)})`,
                );
              }
            } catch (e) {
              toast.error(friendlyError(e));
            } finally {
              setBulkDeleting(false);
            }
          }}
        />
      )}
      {pending && (
        <ConfirmDialog
          title="ยืนยันการเปลี่ยนแปลง"
          message="การดำเนินการนี้จะปรับปรุงข้อมูลที่เกี่ยวข้องและบันทึกประวัติ กรุณาตรวจสอบรายละเอียดก่อนยืนยัน"
          tone={
            ['Closed', 'Cancelled'].includes(String(pending.values.status)) ||
            module.key === 'asset_disposals'
              ? 'danger'
              : 'primary'
          }
          onClose={() => setPending(null)}
          busy={mutation.isPending}
          onConfirm={() => mutation.mutate(pending)}
        />
      )}
      <QuickViewDrawer
        module={module}
        row={previewRow}
        labels={labels}
        canEdit={Boolean(
          previewRow &&
            !module.immutable &&
            can(grants, module.key, 'update') &&
            !(
              module.key === 'assets' &&
              ['disposed', 'retired'].includes(String(previewRow.status))
            ) &&
            !(
              module.key === 'work_orders' &&
              ['Closed', 'Cancelled'].includes(String(previewRow.status))
            ) &&
            !(isUsers && isDemo && manageRoles && !rolesQuery.data),
        )}
        onClose={() => setPreviewRow(null)}
        onEdit={(r) => {
          setEditing(r);
          setSelectedRoles(roleIdsFor(r.id));
          setOpen(true);
        }}
        onQuickRepair={
          module.key === 'assets' && can(grants, 'maintenance_requests', 'create')
            ? (r) => setQuickRepairAsset(r)
            : undefined
        }
      />
      {quickRepairAsset && (
        <QuickRepairModal
          asset={quickRepairAsset}
          locationText={
            [
              labels.site_id?.[String(quickRepairAsset.site_id)],
              labels.department_id?.[String(quickRepairAsset.department_id)],
            ]
              .filter(Boolean)
              .join(' · ') || undefined
          }
          onClose={() => setQuickRepairAsset(null)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={
            module.key === 'departments'
              ? `ยืนยันการลบแผนก "${String(deleting.name ?? deleting.code ?? '')}"?`
              : 'ยืนยันการลบรายการ?'
          }
          message={
            ['departments', 'asset_categories', 'asset_subcategories', 'brands', 'asset_models', 'manufacturers'].includes(module.key)
              ? 'การลบไม่สามารถย้อนกลับได้ แต่ทรัพย์สิน พนักงาน หรือประวัติที่เคยผูกกับรายการนี้จะยังคงอยู่ครบถ้วน โดยช่องอ้างอิงจะถูกเคลียร์เป็นค่าว่างให้โดยอัตโนมัติ'
              : 'การลบไม่สามารถย้อนกลับได้ และไม่สามารถลบรายการที่มีข้อมูลอื่นอ้างอิงอยู่'
          }
          busy={deletion.isPending}
          onClose={() => setDeleting(null)}
          onConfirm={() => deletion.mutate(deleting.id)}
        />
      )}
    </>
  );
}
