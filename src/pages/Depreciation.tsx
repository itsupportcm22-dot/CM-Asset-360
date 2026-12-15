import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Calculator,
  Download,
  Pencil,
  Plus,
  Printer,
  Sparkles,
  Trash2,
  TrendingDown,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { all, audit, localToday, remove, save, saveMany } from '../services/data';
import { invalidateModule } from '../services/query-cache';
import { useAuth } from '../app/auth';
import { can, friendlyError } from '../lib/permissions';
import { byKey } from '../lib/modules';
import { depreciation } from '../lib/validation';
import { money } from '../lib/theme';
import { formatDate } from '../lib/locale';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  MetricCard,
  PageHeader,
} from '../components/ui';
import { RecordForm } from '../components/RecordForm';
import { PrintDepreciationModal } from '../components/PrintDocuments';
import type { Row, Value } from '../types/domain';

export default function Depreciation() {
  const { grants } = useAuth();
  const qc = useQueryClient();
  const mod = byKey.depreciation_records;

  const [asOfDate, setAsOfDate] = useState(localToday());
  const [search, setSearch] = useState('');
  const [siteFilter, setSiteFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [printOpen, setPrintOpen] = useState(false);
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [autoConfirmOpen, setAutoConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const canView = can(grants, 'depreciation_records', 'view');
  const canCreate = can(grants, 'depreciation_records', 'create');
  const canUpdate = can(grants, 'depreciation_records', 'update');
  const canDelete = can(grants, 'depreciation_records', 'delete');
  const canExport = can(grants, 'depreciation_records', 'export');

  const query = useQuery({
    queryKey: ['depreciation-dashboard'],
    enabled: canView,
    queryFn: async () => {
      const [records, assets, sites, departments] = await Promise.all([
        all('depreciation_records'),
        all('assets', {
          select: 'id,code,name,site_id,department_id,status,purchase_price,purchase_date,it_type',
        }).catch(() => [] as Row[]),
        all('sites', { select: 'id,name', sort: 'name', ascending: true }).catch(() => [] as Row[]),
        all('departments', { select: 'id,name,site_id', sort: 'name', ascending: true }).catch(() => [] as Row[]),
      ]);
      return {
        records,
        assets,
        sites,
        departments,
        assetMap: Object.fromEntries(assets.map((a) => [a.id, a])),
        siteMap: Object.fromEntries(sites.map((s) => [s.id, String(s.name)])),
        deptMap: Object.fromEntries(departments.map((d) => [d.id, String(d.name)])),
        deptSiteMap: Object.fromEntries(
          departments.map((d) => [d.id, d.site_id ? String(d.site_id) : '']),
        ),
      };
    },
  });

  const asOfObj = useMemo(() => {
    const parsed = asOfDate ? new Date(`${asOfDate}T23:59:59`) : new Date();
    return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  }, [asOfDate]);

  const enriched = useMemo(() => {
    const data = query.data;
    if (!data) return [];
    return data.records.map((rec) => {
      const asset = data.assetMap[String(rec.asset_id)];
      const deptId = asset?.department_id ? String(asset.department_id) : '';
      const deptName = deptId ? (data.deptMap[deptId] ?? '') : '';
      const siteId = asset?.site_id
        ? String(asset.site_id)
        : deptId
          ? (data.deptSiteMap[deptId] ?? '')
          : '';
      const siteName = siteId ? (data.siteMap[siteId] ?? '') : '';
      const calc = depreciation(rec, asOfObj);
      const cost = Math.max(0, Number(rec.acquisition_cost ?? 0) || 0);
      const salvage = Math.min(cost, Math.max(0, Number(rec.salvage_value ?? 0) || 0));
      const depreciable = Math.max(0, cost - salvage);
      const progressPct =
        depreciable > 0 ? Math.min(100, Math.round((calc.accumulated / depreciable) * 100)) : 100;
      return {
        rec,
        asset,
        siteId,
        siteName,
        deptId,
        deptName,
        cost,
        salvage,
        calc,
        monthly: calc.annual / 12,
        progressPct,
      };
    });
  }, [query.data, asOfObj]);

  const visibleDepartments = useMemo(() => {
    const allDepts = query.data?.departments ?? [];
    if (!siteFilter) return allDepts;
    return allDepts.filter((d) => !d.site_id || String(d.site_id) === siteFilter);
  }, [query.data?.departments, siteFilter]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter(({ rec, asset, siteId, siteName, deptId, deptName }) => {
      if (siteFilter && siteId !== siteFilter) return false;
      if (deptFilter && deptId !== deptFilter) return false;
      if (!q) return true;
      return [asset?.code, asset?.name, siteName, deptName, rec.start_date].some(
        (v) => v && String(v).toLowerCase().includes(q),
      );
    });
  }, [enriched, siteFilter, deptFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const pageItems = useMemo(
    () => filtered.slice(safePage * pageSize, (safePage + 1) * pageSize),
    [filtered, safePage, pageSize],
  );

  const filterSummary = useMemo(() => {
    const parts: string[] = [];
    if (siteFilter && query.data?.siteMap[siteFilter]) {
      parts.push(`สาขา: ${query.data.siteMap[siteFilter]}`);
    }
    if (deptFilter && query.data?.deptMap[deptFilter]) {
      parts.push(`แผนก: ${query.data.deptMap[deptFilter]}`);
    }
    if (search.trim()) {
      parts.push(`คำค้น: "${search.trim()}"`);
    }
    return parts;
  }, [siteFilter, deptFilter, search, query.data]);

  const totals = useMemo(() => {
    let cost = 0;
    let accumulated = 0;
    let book = 0;
    let annual = 0;
    for (const item of filtered) {
      cost += item.cost;
      accumulated += item.calc.accumulated;
      book += item.calc.book;
      annual += item.calc.remaining > 0 ? item.calc.annual : 0;
    }
    return {
      cost,
      accumulated,
      book,
      annual,
      monthly: annual / 12,
      pct: cost > 0 ? Math.round((accumulated / cost) * 100) : 0,
    };
  }, [filtered]);

  // Assets with purchase price + date that don't yet have a depreciation record (for 1-click auto-create).
  const missingAssets = useMemo(() => {
    if (!query.data) return [];
    const tracked = new Set(query.data.records.map((r) => String(r.asset_id)));
    return query.data.assets.filter(
      (a) =>
        !tracked.has(a.id) &&
        !['disposed', 'retired'].includes(String(a.status)) &&
        Number(a.purchase_price ?? 0) > 0 &&
        Boolean(a.purchase_date),
    );
  }, [query.data]);

  if (!canView) return <EmptyState text="ไม่มีสิทธิ์เข้าถึงข้อมูลค่าเสื่อมราคา" />;

  async function saveRecord(values: Record<string, Value | undefined>) {
    setBusy(true);
    try {
      await save(
        'depreciation_records',
        values,
        editing && editing !== 'new' ? editing.id : undefined,
      );
      setEditing(null);
      await invalidateModule(qc, 'depreciation_records');
      toast.success('บันทึกข้อมูลค่าเสื่อมราคาแล้ว');
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      await remove('depreciation_records', deleting.id);
      setDeleting(null);
      await invalidateModule(qc, 'depreciation_records');
      toast.success('ลบรายการค่าเสื่อมราคาแล้ว');
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  async function autoCreateMissing() {
    if (!missingAssets.length) return;
    setBusy(true);
    try {
      const batch = missingAssets.map((a) => ({
        asset_id: a.id,
        acquisition_cost: Number(a.purchase_price),
        salvage_value: 1,
        useful_life: a.it_type ? 3 : 5,
        start_date: String(a.purchase_date),
      }));
      await saveMany('depreciation_records', batch);
      setAutoConfirmOpen(false);
      await invalidateModule(qc, 'depreciation_records');
      toast.success(`สร้างตารางค่าเสื่อมราคาอัตโนมัติแล้ว ${batch.length} ทรัพย์สิน`);
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  async function exportAccountingExcel() {
    if (!filtered.length || !canExport) return;
    setBusy(true);
    try {
      await audit('depreciation_records', 'EXPORT');
      const XLSX = await import('xlsx');
      const rows = filtered.map((item) => ({
        รหัสทรัพย์สิน: item.asset?.code ?? '—',
        ชื่อทรัพย์สิน: item.asset?.name ?? String(item.rec.asset_id),
        สาขา: item.siteName || '—',
        แผนก: item.deptName || '—',
        วันที่เริ่มคิดค่าเสื่อม: item.rec.start_date ?? '',
        'มูลค่าทุน (บาท)': Math.round(item.cost * 100) / 100,
        'มูลค่าซาก (บาท)': Math.round(item.salvage * 100) / 100,
        'อายุใช้งาน (ปี)': Number(item.rec.useful_life ?? 0),
        'ค่าเสื่อม/ปี (บาท)': Math.round(item.calc.annual * 100) / 100,
        'ค่าเสื่อม/เดือน (บาท)': Math.round(item.monthly * 100) / 100,
        'ค่าเสื่อมสะสม (บาท)': Math.round(item.calc.accumulated * 100) / 100,
        'มูลค่าคงเหลือตามบัญชี NBV (บาท)': Math.round(item.calc.book * 100) / 100,
        'อายุคงเหลือ (ปี)': Math.round(item.calc.remaining * 10) / 10,
      }));
      rows.push({
        รหัสทรัพย์สิน: 'รวมทั้งสิ้น',
        ชื่อทรัพย์สิน: `${filtered.length} รายการ (ณ วันที่ ${asOfDate})`,
        สาขา: '',
        แผนก: '',
        วันที่เริ่มคิดค่าเสื่อม: '',
        'มูลค่าทุน (บาท)': Math.round(totals.cost * 100) / 100,
        'มูลค่าซาก (บาท)':
          Math.round(filtered.reduce((s, i) => s + i.salvage, 0) * 100) / 100,
        'อายุใช้งาน (ปี)': 0,
        'ค่าเสื่อม/ปี (บาท)': Math.round(totals.annual * 100) / 100,
        'ค่าเสื่อม/เดือน (บาท)': Math.round(totals.monthly * 100) / 100,
        'ค่าเสื่อมสะสม (บาท)': Math.round(totals.accumulated * 100) / 100,
        'มูลค่าคงเหลือตามบัญชี NBV (บาท)': Math.round(totals.book * 100) / 100,
        'อายุคงเหลือ (ปี)': 0,
      });
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'งบค่าเสื่อมราคา');
      XLSX.writeFile(wb, `depreciation-schedule-${asOfDate}.xlsx`);
      toast.success('ส่งออกงบค่าเสื่อมราคา Excel แล้ว');
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="ค่าเสื่อมราคา"
        description="คำนวณค่าเสื่อมราคาแบบเส้นตรง (Straight-Line) สรุปมูลค่าตามบัญชีสุทธิทั้งองค์กร และส่งออกงบให้ฝ่ายบัญชี"
        breadcrumbs={[{ label: 'จัดซื้อ สัญญา และการเงิน' }, { label: 'ค่าเสื่อมราคา' }]}
      >
        {canCreate && missingAssets.length > 0 && (
          <button type="button" disabled={busy} onClick={() => setAutoConfirmOpen(true)}>
            <Sparkles size={15} />
            สร้างอัตโนมัติ ({missingAssets.length} ทรัพย์สิน)
          </button>
        )}
        {filtered.length > 0 && (
          <button type="button" disabled={busy} onClick={() => setPrintOpen(true)}>
            <Printer size={15} />
            พิมพ์
          </button>
        )}
        {canExport && filtered.length > 0 && (
          <button type="button" disabled={busy} onClick={() => void exportAccountingExcel()}>
            <Download size={15} />
            ส่งออกงบ Excel
          </button>
        )}
        {canCreate && (
          <button type="button" className="primary" onClick={() => setEditing('new')}>
            <Plus size={16} />
            เพิ่มค่าเสื่อมราคา
          </button>
        )}
      </PageHeader>

      {query.isLoading ? (
        <LoadingSkeleton />
      ) : query.isError ? (
        <ErrorState retry={() => void query.refetch()} />
      ) : (
        <>
          <div className="metrics reliability">
            <MetricCard
              label="มูลค่าทุนรวม"
              value={money(totals.cost)}
              hint={`${filtered.length} ทรัพย์สินที่คิดค่าเสื่อม`}
              icon={<Wallet size={18} />}
            />
            <MetricCard
              label="ค่าเสื่อมราคาสะสม"
              value={money(totals.accumulated)}
              hint={`${totals.pct}% ของมูลค่าทุน ณ ${formatDate(asOfDate)}`}
              icon={<TrendingDown size={18} />}
            />
            <MetricCard
              label="มูลค่าคงเหลือตามบัญชี (NBV)"
              value={money(totals.book)}
              hint="Net Book Value สุทธิ"
              icon={<Calculator size={18} />}
            />
            <MetricCard
              label="ค่าเสื่อมเฉลี่ย / เดือน"
              value={money(totals.monthly)}
              hint={`เฉลี่ย ${money(totals.annual)} / ปี (เฉพาะรายการที่ยังไม่หมดอายุ)`}
              icon={<TrendingDown size={18} />}
            />
          </div>

          <section className="panel">
            <div className="table-toolbar" style={{ flexWrap: 'wrap' }}>
              <div className="search-input">
                <input
                  aria-label="ค้นหารายการค่าเสื่อมราคา"
                  placeholder="ค้นหารหัสทรัพย์สิน ชื่อทรัพย์สิน สาขา แผนก…"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                />
              </div>
              <select
                aria-label="กรองตามสาขา"
                style={{ width: 190 }}
                value={siteFilter}
                onChange={(e) => {
                  const nextSite = e.target.value;
                  setSiteFilter(nextSite);
                  const deptSite = deptFilter ? query.data?.deptSiteMap[deptFilter] : '';
                  if (nextSite && deptSite && deptSite !== nextSite) {
                    setDeptFilter('');
                  }
                  setPage(0);
                }}
              >
                <option value="">ทุกสาขา</option>
                {query.data?.sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {String(s.name)}
                  </option>
                ))}
              </select>
              <select
                aria-label="กรองตามแผนก"
                style={{ width: 200 }}
                value={deptFilter}
                onChange={(e) => {
                  setDeptFilter(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">ทุกแผนก</option>
                {visibleDepartments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {String(d.name)}
                  </option>
                ))}
              </select>
              {(siteFilter || deptFilter || search) && (
                <button
                  type="button"
                  onClick={() => {
                    setSiteFilter('');
                    setDeptFilter('');
                    setSearch('');
                    setPage(0);
                  }}
                >
                  ล้างตัวกรอง
                </button>
              )}
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  margin: 0,
                  fontSize: 13,
                  whiteSpace: 'nowrap',
                }}
              >
                <span className="muted">คำนวณ ณ วันที่</span>
                <input
                  type="date"
                  aria-label="คำนวณค่าเสื่อม ณ วันที่"
                  style={{ width: 155, marginTop: 0 }}
                  value={asOfDate}
                  onChange={(e) => setAsOfDate(e.target.value)}
                />
              </label>
            </div>

            {!filtered.length ? (
              <EmptyState text="ยังไม่มีรายการคำนวณค่าเสื่อมราคา กด '+ เพิ่มค่าเสื่อมราคา' หรือ 'สร้างอัตโนมัติ' เพื่อเริ่มต้น" />
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>ทรัพย์สิน</th>
                      <th>สาขา / แผนก</th>
                      <th>เริ่มคิดค่าเสื่อม</th>
                      <th>มูลค่าทุน</th>
                      <th>ค่าเสื่อม / ปี</th>
                      <th>ค่าเสื่อมสะสม</th>
                      <th>คงเหลือ (NBV)</th>
                      <th>ความคืบหน้า</th>
                      <th>การดำเนินการ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageItems.map((item) => (
                      <tr key={item.rec.id}>
                        <td>
                          <Link className="record-link" to={'/depreciation/' + item.rec.id}>
                            {item.asset?.code ?? '—'} · {item.asset?.name ?? item.rec.asset_id}
                          </Link>
                          <div className="muted" style={{ fontSize: 12 }}>
                            อายุใช้งาน {item.rec.useful_life} ปี · คงเหลือ{' '}
                            {item.calc.remaining.toFixed(1)} ปี
                          </div>
                        </td>
                        <td>
                          {item.siteName || item.deptName ? (
                            <>
                              <div>{item.deptName || '—'}</div>
                              {item.siteName && (
                                <small className="muted">{item.siteName}</small>
                              )}
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td>{formatDate(item.rec.start_date)}</td>
                        <td>{money(item.cost)}</td>
                        <td>{money(item.calc.annual)}</td>
                        <td>{money(item.calc.accumulated)}</td>
                        <td>
                          <strong>{money(item.calc.book)}</strong>
                        </td>
                        <td style={{ minWidth: 115 }}>
                          <div className="dep-bar">
                            <span style={{ width: `${item.progressPct}%` }} />
                          </div>
                          <small className="muted">{item.progressPct}%</small>
                        </td>
                        <td>
                          <div className="actions">
                            {canUpdate && (
                              <button
                                type="button"
                                className="icon-button"
                                aria-label="แก้ไขรายการ"
                                onClick={() => setEditing(item.rec)}
                              >
                                <Pencil size={15} />
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                className="icon-button"
                                aria-label="ลบรายการ"
                                onClick={() => setDeleting(item.rec)}
                              >
                                <Trash2 size={15} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {filtered.length > 0 && (
              <footer className="pagination">
                <span>
                  หน้า {safePage + 1} จาก {totalPages} · แสดง{' '}
                  {(safePage * pageSize + 1).toLocaleString('th-TH')}–
                  {Math.min((safePage + 1) * pageSize, filtered.length).toLocaleString('th-TH')} จาก{' '}
                  {filtered.length.toLocaleString('th-TH')} รายการ
                </span>
                <div className="actions">
                  <select
                    aria-label="จำนวนรายการต่อหน้า"
                    className="page-size-select"
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setPage(0);
                    }}
                  >
                    <option value={50}>50 / หน้า</option>
                    <option value={100}>100 / หน้า</option>
                    <option value={200}>200 / หน้า</option>
                  </select>
                  <button
                    type="button"
                    disabled={safePage === 0}
                    onClick={() => setPage(Math.max(0, safePage - 1))}
                  >
                    ก่อนหน้า
                  </button>
                  <button
                    type="button"
                    disabled={safePage + 1 >= totalPages}
                    onClick={() => setPage(Math.min(totalPages - 1, safePage + 1))}
                  >
                    ถัดไป
                  </button>
                </div>
              </footer>
            )}
          </section>
        </>
      )}

      {printOpen && (
        <PrintDepreciationModal
          asOfDate={asOfDate}
          filterSummary={filterSummary}
          totals={totals}
          items={filtered.map((item) => ({
            id: item.rec.id,
            assetCode: String(item.asset?.code ?? '—'),
            assetName: String(item.asset?.name ?? item.rec.asset_id),
            siteName: item.siteName,
            deptName: item.deptName,
            startDate: String(item.rec.start_date ?? ''),
            usefulLife: Number(item.rec.useful_life ?? 0),
            cost: item.cost,
            annual: item.calc.annual,
            accumulated: item.calc.accumulated,
            book: item.calc.book,
            remaining: item.calc.remaining,
          }))}
          onClose={() => setPrintOpen(false)}
        />
      )}

      {editing && (
        <RecordForm
          module={mod}
          record={editing === 'new' ? undefined : editing}
          busy={busy}
          onClose={() => setEditing(null)}
          onSubmit={saveRecord}
        />
      )}

      {autoConfirmOpen && (
        <ConfirmDialog
          title={`สร้างตารางค่าเสื่อมราคาอัตโนมัติ (${missingAssets.length} ทรัพย์สิน)?`}
          message="ระบบจะสร้างรายการค่าเสื่อมราคาจากราคาซื้อและวันที่ซื้อของทรัพย์สินที่ยังไม่มีตาราง โดยใช้อายุใช้งานเริ่มต้น 3 ปีสำหรับอุปกรณ์ไอที, 5 ปีสำหรับทรัพย์สินทั่วไป และมูลค่าซาก 1 บาท (สามารถแก้ไขทีหลังได้)"
          busy={busy}
          onClose={() => setAutoConfirmOpen(false)}
          onConfirm={() => void autoCreateMissing()}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title="ยืนยันลบรายการค่าเสื่อมราคา?"
          message="รายการคำนวณค่าเสื่อมราคานี้จะถูกลบออก (ไม่กระทบข้อมูลทะเบียนทรัพย์สินหลัก)"
          busy={busy}
          onClose={() => setDeleting(null)}
          onConfirm={() => void confirmDelete()}
        />
      )}
    </>
  );
}
