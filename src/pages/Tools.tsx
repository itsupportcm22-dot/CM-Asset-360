import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Building2, FolderTree, Wrench, Database, ArrowRight, Printer, Download, X } from 'lucide-react';
import { modules, byKey, masterKeys } from '../lib/modules';
import { masterDataSections, reportGroupOrder } from '../lib/navigation';
import { all, getMany, list } from '../services/data';
import { useLabels } from '../services/labels';
import {
  PageHeader,
  ErrorState,
  LoadingSkeleton,
  EmptyState,
  StatusBadge,
  SearchInput,
} from '../components/ui';
import { QRLabel, type LabelSize } from '../components/QRLabel';
import { PrintListModal } from '../components/PrintDocuments';
import { useSystemSettings } from '../services/settings';
import { exportRows } from './Records';
import { can, friendlyError } from '../lib/permissions';
import { useAuth } from '../app/auth';
import { toast } from 'sonner';
import { Link, useSearchParams } from 'react-router-dom';
import { displayValue, fieldLabel, t } from '../lib/locale';
import type { Row } from '../types/domain';

const MAX_QR_BULK_SELECT = 500;

export function Reports() {
  const { grants } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const available = modules.filter(
    (m) =>
      can(grants, m.key, 'view') && !masterKeys.includes(m.key) && m.group !== 'Administration',
  );
  const availableMap = Object.fromEntries(available.map((m) => [m.key, m]));
  const groupedReports = reportGroupOrder
    .map((g) => ({
      label: g.label,
      items: g.keys.map((k) => availableMap[k]).filter(Boolean),
    }))
    .filter((g) => g.items.length > 0);
  const coveredKeys = new Set(reportGroupOrder.flatMap((g) => g.keys));
  const extraReports = available.filter((m) => !coveredKeys.has(m.key));
  const firstReportKey = groupedReports[0]?.items[0]?.key ?? extraReports[0]?.key ?? '';
  const paramReport = searchParams.get('report') ?? '';
  const [key, setKey] = useState(() =>
    paramReport && availableMap[paramReport] ? paramReport : firstReportKey,
  );
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [siteFilter, setSiteFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 220);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!key && firstReportKey) setKey(firstReportKey);
  }, [firstReportKey, key]);

  const activeModule = byKey[key];
  const hasSiteField = Boolean(activeModule?.fields.some((f) => f.key === 'site_id'));
  const hasDeptField = Boolean(activeModule?.fields.some((f) => f.key === 'department_id'));
  const hasCategoryField = Boolean(activeModule?.fields.some((f) => f.key === 'category_id'));
  const statusField = activeModule?.fields.find((f) => f.key === 'status' && f.options?.length);
  const priorityField = activeModule?.fields.find((f) => f.key === 'priority' && f.options?.length);
  const dateRangeInvalid = Boolean(from && to && from > to);

  const refLists = useQuery({
    queryKey: ['report-filter-refs'],
    staleTime: 300_000,
    queryFn: async () => {
      const [sites, departments, categories] = await Promise.all([
        all('sites', { select: 'id,name', sort: 'name', ascending: true }).catch(() => [] as Row[]),
        all('departments', { select: 'id,name,site_id', sort: 'name', ascending: true }).catch(() => [] as Row[]),
        all('asset_categories', { select: 'id,name', sort: 'name', ascending: true }).catch(() => [] as Row[]),
      ]);
      return { sites, departments, categories };
    },
  });

  const visibleDepartments = useMemo(() => {
    const depts = refLists.data?.departments ?? [];
    if (!siteFilter || !hasSiteField) return depts;
    return depts.filter((d) => !d.site_id || String(d.site_id) === siteFilter);
  }, [refLists.data?.departments, siteFilter, hasSiteField]);

  const activeFilters = useMemo(() => {
    const f: Record<string, string> = {};
    if (hasSiteField && siteFilter) f.site_id = siteFilter;
    if (hasDeptField && deptFilter) f.department_id = deptFilter;
    if (hasCategoryField && categoryFilter) f.category_id = categoryFilter;
    if (statusField && statusFilter) f.status = statusFilter;
    if (priorityField && priorityFilter) f.priority = priorityFilter;
    return f;
  }, [
    hasSiteField,
    hasDeptField,
    hasCategoryField,
    statusField,
    priorityField,
    siteFilter,
    deptFilter,
    categoryFilter,
    statusFilter,
    priorityFilter,
  ]);

  const filterSummary = useMemo(() => {
    const parts: string[] = [];
    if (from) parts.push(`ตั้งแต่: ${from}`);
    if (to) parts.push(`ถึง: ${to}`);
    if (activeFilters.site_id) {
      const name = refLists.data?.sites.find((s) => s.id === activeFilters.site_id)?.name;
      if (name) parts.push(`สาขา: ${String(name)}`);
    }
    if (activeFilters.department_id) {
      const name = refLists.data?.departments.find((d) => d.id === activeFilters.department_id)?.name;
      if (name) parts.push(`แผนก: ${String(name)}`);
    }
    if (activeFilters.category_id) {
      const name = refLists.data?.categories.find((c) => c.id === activeFilters.category_id)?.name;
      if (name) parts.push(`หมวดหมู่: ${String(name)}`);
    }
    if (activeFilters.status) parts.push(`สถานะ: ${t(activeFilters.status)}`);
    if (activeFilters.priority) parts.push(`ความเร่งด่วน: ${t(activeFilters.priority)}`);
    if (debouncedSearch.trim()) parts.push(`คำค้น: "${debouncedSearch.trim()}"`);
    return parts;
  }, [from, to, activeFilters, refLists.data, debouncedSearch]);

  const query = useQuery({
    queryKey: ['report', key, from, to, debouncedSearch, activeFilters],
    enabled: Boolean(activeModule) && !dateRangeInvalid,
    placeholderData: keepPreviousData,
    queryFn: () =>
      list(key, { from, to, search: debouncedSearch, filters: activeFilters, size: 100 }),
  });

  const labels = useLabels(
    activeModule
      ? {
          ...activeModule,
          fields: activeModule.fields.filter((f) => activeModule.columns.includes(f.key)),
        }
      : { key: '', title: '', singular: '', group: '', path: '', fields: [], columns: [], search: [] },
    query.data?.rows ?? [],
    false,
  );

  if (!available.length) {
    return (
      <>
        <PageHeader
          title="ศูนย์รายงาน"
          description="กรอง ตรวจสอบ และส่งออกข้อมูลการปฏิบัติงาน"
          breadcrumbs={[{ label: 'รายงานและแจ้งเตือน' }, { label: 'รายงาน' }]}
        />
        <EmptyState text="คุณยังไม่มีสิทธิ์เข้าถึงรายงานในหมวดงานใด" />
      </>
    );
  }

  const hasFilters = Boolean(
    from || to || search || siteFilter || deptFilter || categoryFilter || statusFilter || priorityFilter,
  );
  const canExportActive = Boolean(activeModule && can(grants, activeModule.key, 'export'));
  const hasResultRows = Boolean(query.data?.rows.length) && !dateRangeInvalid;

  return (
    <>
      <PageHeader
        title="ศูนย์รายงาน"
        description="กรอง ตรวจสอบ และส่งออกข้อมูลการปฏิบัติงาน"
        breadcrumbs={[{ label: 'รายงานและแจ้งเตือน' }, { label: 'รายงาน' }]}
      >
        <button
          type="button"
          disabled={!activeModule || busy || !hasResultRows}
          onClick={() => setPrintOpen(true)}
        >
          <Printer size={15} />
          พิมพ์ / PDF
        </button>
        {canExportActive && (
          <button
            type="button"
            className="primary"
            disabled={!activeModule || busy || !hasResultRows}
            onClick={async () => {
              if (!activeModule) return;
              setBusy(true);
              try {
                await exportRows(activeModule, {
                  from,
                  to,
                  search: debouncedSearch,
                  filters: activeFilters,
                });
                toast.success('ดาวน์โหลดไฟล์ส่งออกแล้ว');
              } catch (e) {
                toast.error(friendlyError(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <Download size={15} />
            {busy ? 'กำลังส่งออก…' : 'ส่งออก Excel ตามตัวกรอง'}
          </button>
        )}
      </PageHeader>
      <section className="panel padded">
        <div className="filters import-module-bar">
          <label>
            รายงาน
            <select
              value={key}
              onChange={(e) => {
                const nextKey = e.target.value;
                setKey(nextKey);
                setSiteFilter('');
                setDeptFilter('');
                setCategoryFilter('');
                setStatusFilter('');
                setPriorityFilter('');
                setSearchParams({ report: nextKey }, { replace: true });
              }}
            >
              {groupedReports.map((group) => (
                <optgroup label={group.label} key={group.label}>
                  {group.items.map((m) => (
                    <option value={m.key} key={m.key}>
                      {m.title}
                    </option>
                  ))}
                </optgroup>
              ))}
              {extraReports.length > 0 && (
                <optgroup label="อื่น ๆ">
                  {extraReports.map((m) => (
                    <option value={m.key} key={m.key}>
                      {m.title}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          {hasSiteField && (
            <label>
              สาขา
              <select
                value={siteFilter}
                onChange={(e) => {
                  const nextSite = e.target.value;
                  setSiteFilter(nextSite);
                  if (nextSite && deptFilter) {
                    const dept = refLists.data?.departments.find((d) => d.id === deptFilter);
                    if (dept?.site_id && String(dept.site_id) !== nextSite) setDeptFilter('');
                  }
                }}
              >
                <option value="">ทุกสาขา</option>
                {(refLists.data?.sites ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {String(s.name)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {hasDeptField && (
            <label>
              แผนก
              <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
                <option value="">ทุกแผนก</option>
                {visibleDepartments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {String(d.name)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {hasCategoryField && (
            <label>
              หมวดหมู่
              <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                <option value="">ทุกหมวดหมู่</option>
                {(refLists.data?.categories ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {String(c.name)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {statusField && (
            <label>
              สถานะ
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">ทุกสถานะ</option>
                {statusField.options?.map((o) => (
                  <option key={o} value={o}>
                    {t(o)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {priorityField && (
            <label>
              ความเร่งด่วน
              <select value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
                <option value="">ทุกระดับ</option>
                {priorityField.options?.map((o) => (
                  <option key={o} value={o}>
                    {t(o)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            สร้างตั้งแต่วันที่
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            สร้างถึงวันที่
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label>
            ค้นหา
            <input
              placeholder="รหัส ชื่อ หรือคำค้น…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setFrom('');
                setTo('');
                setSiteFilter('');
                setDeptFilter('');
                setCategoryFilter('');
                setStatusFilter('');
                setPriorityFilter('');
                setSearch('');
                setDebouncedSearch('');
              }}
            >
              ล้างตัวกรอง
            </button>
          )}
        </div>
        {dateRangeInvalid ? (
          <p className="notice" role="alert" style={{ marginTop: 12 }}>
            วันที่เริ่มต้นต้องไม่มากกว่าวันที่สิ้นสุด กรุณาตรวจสอบช่วงวันที่ที่เลือก
          </p>
        ) : query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState retry={() => void query.refetch()} />
        ) : !query.data?.rows.length ? (
          <EmptyState text={hasFilters ? 'ไม่พบข้อมูลที่ตรงกับตัวกรอง' : undefined}>
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setFrom('');
                  setTo('');
                  setSiteFilter('');
                  setDeptFilter('');
                  setCategoryFilter('');
                  setStatusFilter('');
                  setPriorityFilter('');
                  setSearch('');
                  setDebouncedSearch('');
                }}
              >
                ล้างตัวกรอง
              </button>
            )}
          </EmptyState>
        ) : (
          <>
            <p className="muted" style={{ marginTop: 14 }}>
              {(query.data?.count ?? 0).toLocaleString('th-TH')} รายการที่ตรงเงื่อนไข · แสดงตัวอย่างสูงสุด 100 แถว
            </p>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    {activeModule?.columns.map((c) => (
                      <th key={c}>{fieldLabel(c, activeModule.fields)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {query.data?.rows.map((r) => (
                    <tr key={r.id}>
                      {activeModule.columns.map((c, i) => {
                        const cellText = labels[c]?.[String(r[c])] ?? displayValue(c, r[c], key);
                        return (
                          <td key={c} title={['status', 'priority'].includes(c) ? undefined : cellText}>
                            {['status', 'priority'].includes(c) ? (
                              <StatusBadge value={r[c]} />
                            ) : i === 0 && activeModule.path ? (
                              <Link className="record-link" to={`${activeModule.path}/${r.id}`}>
                                {cellText}
                              </Link>
                            ) : (
                              cellText
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
      {printOpen && activeModule && (
        <PrintListModal
          module={activeModule}
          columns={activeModule.columns}
          options={{ from, to, search: debouncedSearch, filters: activeFilters }}
          filterSummary={filterSummary}
          onClose={() => setPrintOpen(false)}
        />
      )}
    </>
  );
}

export function Labels() {
  const { grants } = useAuth();
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [siteFilter, setSiteFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [qrPage, setQrPage] = useState(0);
  const [selectingAll, setSelectingAll] = useState(false);
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [selectedMap, setSelectedMap] = useState<Record<string, Row>>({});
  const [labelSize, setLabelSize] = useState<LabelSize>('a4');
  const [showBarcode, setShowBarcode] = useState(true);
  const settings = useSystemSettings();
  const canView = can(grants, 'assets', 'view');

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 220);
    return () => clearTimeout(timer);
  }, [search]);

  const refLists = useQuery({
    queryKey: ['qr-filter-refs'],
    enabled: canView,
    staleTime: 300_000,
    queryFn: async () => {
      const [sites, departments, categories] = await Promise.all([
        all('sites', { select: 'id,name', sort: 'name', ascending: true }).catch(() => [] as Row[]),
        all('departments', { select: 'id,name,site_id', sort: 'name', ascending: true }).catch(() => [] as Row[]),
        all('asset_categories', { select: 'id,name', sort: 'name', ascending: true }).catch(() => [] as Row[]),
      ]);
      return {
        sites,
        departments,
        categories,
        siteMap: Object.fromEntries(sites.map((s) => [s.id, String(s.name)])),
        deptMap: Object.fromEntries(departments.map((d) => [d.id, String(d.name)])),
      };
    },
  });

  const visibleDepartments = useMemo(() => {
    const depts = refLists.data?.departments ?? [];
    if (!siteFilter) return depts;
    return depts.filter((d) => !d.site_id || String(d.site_id) === siteFilter);
  }, [refLists.data?.departments, siteFilter]);

  const filters = useMemo(() => {
    const f: Record<string, string> = {};
    if (siteFilter) f.site_id = siteFilter;
    if (deptFilter) f.department_id = deptFilter;
    if (categoryFilter) f.category_id = categoryFilter;
    return f;
  }, [siteFilter, deptFilter, categoryFilter]);

  const QR_PAGE_SIZE = 50;
  const query = useQuery({
    queryKey: ['qr', debouncedSearch, filters, qrPage],
    enabled: canView,
    placeholderData: keepPreviousData,
    queryFn: () =>
      list('assets', {
        search: debouncedSearch,
        filters,
        page: qrPage,
        size: QR_PAGE_SIZE,
        select: 'id,code,name,barcode,serial_number,site_id,department_id',
      }),
  });

  useEffect(() => {
    if (!canView) return;
    const raw = searchParams.get('ids');
    if (!raw) return;
    const ids = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (!ids.length) return;
    void getMany('assets', ids)
      .then((rows) => {
        setSelectedMap(Object.fromEntries(rows.map((r) => [r.id, r])));
      })
      .catch((e) => {
        toast.error(friendlyError(e));
      });
  }, [canView, searchParams]);

  useEffect(() => {
    const cleanup = () => {
      delete document.body.dataset.printMode;
    };
    window.addEventListener('afterprint', cleanup);
    return () => {
      cleanup();
      window.removeEventListener('afterprint', cleanup);
    };
  }, []);

  if (!canView) return <EmptyState text="คุณไม่มีสิทธิ์เข้าถึงหน้าพิมพ์ป้ายทรัพย์สิน" />;

  const selectedList = Object.values(selectedMap);
  const totalMatched = query.data?.count ?? 0;

  async function selectAllMatching() {
    setSelectingAll(true);
    try {
      const res = await list('assets', {
        search: debouncedSearch,
        filters,
        page: 0,
        size: MAX_QR_BULK_SELECT,
        select: 'id,code,name,barcode,serial_number,site_id,department_id',
      });
      setSelectedMap((prev) => {
        const next = { ...prev };
        for (const row of res.rows) next[row.id] = row;
        return next;
      });
      if (res.count > MAX_QR_BULK_SELECT) {
        toast.warning(
          `เลือกสูงสุด ${MAX_QR_BULK_SELECT} รายการต่อครั้ง (พบทั้งหมด ${res.count.toLocaleString('th-TH')} รายการ) แนะนำกรองตามแผนกเพื่อพิมพ์เป็นชุด`,
        );
      } else {
        toast.success(`เลือกทรัพย์สินที่ตรงตัวกรองแล้ว ${res.rows.length.toLocaleString('th-TH')} รายการ`);
      }
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setSelectingAll(false);
    }
  }

  function printSelectedLabels() {
    document.body.dataset.printMode = 'qr';
    window.print();
  }

  return (
    <>
      <PageHeader
        title="ป้ายทรัพย์สิน"
        description="เลือกทรัพย์สินและขนาดสติกเกอร์เพื่อพิมพ์ป้าย QR และบาร์โค้ด 1D"
        breadcrumbs={[{ label: 'จัดการทรัพย์สิน' }, { label: 'ป้าย QR / บาร์โค้ด' }]}
      >
        <button
          type="button"
          className="primary"
          disabled={selectedList.length === 0}
          onClick={printSelectedLabels}
        >
          <Printer size={15} />
          พิมพ์ป้ายที่เลือก ({selectedList.length})
        </button>
      </PageHeader>
      <section className="panel padded no-print">
        <div className="filters import-module-bar">
          <div style={{ minWidth: 220, flex: '1 1 220px' }}>
            <SearchInput
              ariaLabel="ค้นหาทรัพย์สินสำหรับพิมพ์ป้าย"
              placeholder="ค้นหารหัส, ชื่อ, S/N…"
              value={search}
              onChange={(val) => {
                setSearch(val);
                setQrPage(0);
              }}
            />
          </div>
          <label>
            <span>สาขา</span>
            <select
              value={siteFilter}
              onChange={(e) => {
                const nextSite = e.target.value;
                setSiteFilter(nextSite);
                setQrPage(0);
                if (nextSite && deptFilter) {
                  const dept = refLists.data?.departments.find((d) => d.id === deptFilter);
                  if (dept?.site_id && String(dept.site_id) !== nextSite) setDeptFilter('');
                }
              }}
            >
              <option value="">ทุกสาขา</option>
              {(refLists.data?.sites ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {String(s.name)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>แผนก</span>
            <select
              value={deptFilter}
              onChange={(e) => {
                setDeptFilter(e.target.value);
                setQrPage(0);
              }}
            >
              <option value="">ทุกแผนก</option>
              {visibleDepartments.map((d) => (
                <option key={d.id} value={d.id}>
                  {String(d.name)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>หมวดหมู่</span>
            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setQrPage(0);
              }}
            >
              <option value="">ทุกหมวดหมู่</option>
              {(refLists.data?.categories ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {String(c.name)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>ขนาดป้ายสติกเกอร์</span>
            <select value={labelSize} onChange={(e) => setLabelSize(e.target.value as LabelSize)}>
              <option value="a4">มาตรฐาน A4 (3 คอลัมน์)</option>
              <option value="thermal-70x40">สติกเกอร์ความร้อน 70×40 mm</option>
              <option value="thermal-50x30">สติกเกอร์ความร้อน 50×30 mm</option>
            </select>
          </label>
          <label className="check-row" style={{ margin: '0 0 6px' }}>
            <input
              type="checkbox"
              checked={showBarcode}
              onChange={(e) => setShowBarcode(e.target.checked)}
            />
            แสดงบาร์โค้ด 1D (Code 128)
          </label>
        </div>
        <p className="muted" style={{ marginTop: 8 }}>
          พบทั้งหมด {totalMatched.toLocaleString('th-TH')} รายการ (หน้า {qrPage + 1} จาก{' '}
          {Math.max(1, Math.ceil(totalMatched / QR_PAGE_SIZE))}) · เลือกไว้แล้ว{' '}
          {selectedList.length.toLocaleString('th-TH')} รายการ
          (รายการที่เลือกจะยังคงอยู่เมื่อเปลี่ยนตัวกรองหรือเปลี่ยนหน้า)
        </p>
        <div className="actions" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={!query.data?.rows.length}
            onClick={() =>
              setSelectedMap((prev) => {
                const next = { ...prev };
                for (const row of query.data?.rows ?? []) next[row.id] = row;
                return next;
              })
            }
          >
            เลือกทั้งหมดที่แสดง ({query.data?.rows.length ?? 0})
          </button>
          {totalMatched > (query.data?.rows.length ?? 0) && (
            <button
              type="button"
              disabled={selectingAll || totalMatched === 0}
              onClick={() => void selectAllMatching()}
            >
              {selectingAll
                ? 'กำลังโหลด…'
                : `เลือกทั้งหมดที่ตรงตัวกรอง (${Math.min(totalMatched, MAX_QR_BULK_SELECT).toLocaleString('th-TH')})`}
            </button>
          )}
          {(siteFilter || deptFilter || categoryFilter || search) && (
            <button
              type="button"
              onClick={() => {
                setSiteFilter('');
                setDeptFilter('');
                setCategoryFilter('');
                setSearch('');
                setDebouncedSearch('');
                setQrPage(0);
              }}
            >
              ล้างตัวกรอง
            </button>
          )}
          <button
            type="button"
            className={selectedOnly ? 'primary' : undefined}
            disabled={selectedList.length === 0 && !selectedOnly}
            onClick={() => setSelectedOnly((v) => !v)}
          >
            ดูเฉพาะที่เลือก ({selectedList.length})
          </button>
          <button
            type="button"
            disabled={selectedList.length === 0}
            onClick={() => {
              setSelectedMap({});
              setSelectedOnly(false);
            }}
          >
            ยกเลิกการเลือกทั้งหมด
          </button>
        </div>
        {selectedOnly ? (
          !selectedList.length ? (
            <EmptyState text="ยังไม่ได้เลือกทรัพย์สิน" />
          ) : (
            <div className="qr-picker-list">
              {selectedList.map((r) => {
                const siteName = r.site_id ? refLists.data?.siteMap[String(r.site_id)] : '';
                const deptName = r.department_id ? refLists.data?.deptMap[String(r.department_id)] : '';
                const meta = [siteName, deptName].filter(Boolean).join(' / ');
                return (
                  <label className="check-row" key={r.id}>
                    <input
                      type="checkbox"
                      checked
                      onChange={() =>
                        setSelectedMap((prev) => {
                          const next = { ...prev };
                          delete next[r.id];
                          return next;
                        })
                      }
                    />
                    <span>
                      <strong>{String(r.code ?? '—')}</strong> · {String(r.name ?? '—')}
                      {meta && (
                        <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>
                          ({meta})
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          )
        ) : query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState retry={() => void query.refetch()} />
        ) : !query.data?.rows.length ? (
          <EmptyState text="ไม่พบทรัพย์สินที่ตรงกับเงื่อนไขการกรอง" />
        ) : (
          <div className="qr-picker-list">
            {query.data.rows.map((r) => {
              const siteName = r.site_id ? refLists.data?.siteMap[String(r.site_id)] : '';
              const deptName = r.department_id ? refLists.data?.deptMap[String(r.department_id)] : '';
              const meta = [siteName, deptName].filter(Boolean).join(' / ');
              return (
                <label className="check-row" key={r.id}>
                  <input
                    type="checkbox"
                    checked={Boolean(selectedMap[r.id])}
                    onChange={() =>
                      setSelectedMap((prev) => {
                        const next = { ...prev };
                        if (next[r.id]) delete next[r.id];
                        else next[r.id] = r;
                        return next;
                      })
                    }
                  />
                  <span>
                    <strong>{String(r.code ?? '—')}</strong> · {String(r.name ?? '—')}
                    {meta && (
                      <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>
                        ({meta})
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>
        )}
        {!selectedOnly && totalMatched > QR_PAGE_SIZE && (
          <footer className="pagination" style={{ paddingTop: 12 }}>
            <span>
              หน้า {qrPage + 1} จาก {Math.max(1, Math.ceil(totalMatched / QR_PAGE_SIZE))}
            </span>
            <div className="actions">
              <button
                type="button"
                disabled={qrPage === 0}
                onClick={() => setQrPage((p) => Math.max(0, p - 1))}
              >
                ก่อนหน้า
              </button>
              <button
                type="button"
                disabled={(qrPage + 1) * QR_PAGE_SIZE >= totalMatched}
                onClick={() => setQrPage((p) => p + 1)}
              >
                ถัดไป
              </button>
            </div>
          </footer>
        )}
      </section>
      <div className={'label-grid label-grid-' + labelSize}>
        {selectedList.map((r) => (
          <div className="qr-preview-item" key={r.id}>
            <button
              type="button"
              className="icon-button qr-preview-remove no-print"
              aria-label={`นำ ${String(r.code ?? '')} ออกจากรายการพิมพ์`}
              title="นำออกจากรายการพิมพ์"
              onClick={() =>
                setSelectedMap((prev) => {
                  const next = { ...prev };
                  delete next[r.id];
                  return next;
                })
              }
            >
              <X size={14} />
            </button>
            <QRLabel
              asset={r}
              size={labelSize}
              showBarcode={showBarcode}
              companyName={settings.data?.companyName}
              departmentName={
                r.department_id ? (refLists.data?.deptMap[String(r.department_id)] ?? '') : ''
              }
            />
          </div>
        ))}
      </div>
    </>
  );
}

const masterSectionIcon: Record<string, typeof Building2> = {
  org: Building2,
  catalog: FolderTree,
  operations: Wrench,
};

export function MasterData() {
  const { grants } = useAuth();
  const sections = masterDataSections
    .map((section) => ({
      ...section,
      items: section.keys
        .filter((k) => byKey[k] && can(grants, k, 'view'))
        .map((k) => byKey[k]),
    }))
    .filter((section) => section.items.length > 0);

  return (
    <>
      <PageHeader
        title="ข้อมูลหลัก"
        description="จัดการข้อมูลอ้างอิงและโครงสร้างองค์กร จัดหมวดหมู่ตามลักษณะการใช้งาน"
        breadcrumbs={[{ label: 'ตั้งค่าและผู้ดูแลระบบ' }, { label: 'ข้อมูลหลัก' }]}
      />
      {sections.length === 0 ? (
        <EmptyState text="คุณยังไม่มีสิทธิ์เข้าถึงข้อมูลหลักในหมวดใด" />
      ) : (
        sections.map((section) => {
          const Icon = masterSectionIcon[section.id] ?? Database;
          return (
            <section key={section.id} className="master-section">
              <div className="master-section-head">
                <div className="master-section-title">
                  <span className="master-section-icon">
                    <Icon size={17} />
                  </span>
                  <div>
                    <h2>{section.title}</h2>
                    <p>{section.description}</p>
                  </div>
                </div>
              </div>
              <div className="module-grid">
                {section.items.map((m) => (
                  <Link className="panel padded master-card" to={m.path} key={m.key}>
                    <div className="master-card-top">
                      <h3>{m.title}</h3>
                      <ArrowRight size={15} className="muted" />
                    </div>
                    <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>
                      จัดการข้อมูล{m.title}
                    </p>
                  </Link>
                ))}
              </div>
            </section>
          );
        })
      )}
    </>
  );
}
