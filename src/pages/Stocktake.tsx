import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ClipboardCheck,
  QrCode,
  Plus,
  Download,
  Printer,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Lock,
  RotateCcw,
  StickyNote,
} from 'lucide-react';
import { toast } from 'sonner';
import { all, audit, list, localToday, save, saveMany, updateMany } from '../services/data';
import { invalidateModule } from '../services/query-cache';
import { useAuth } from '../app/auth';
import { can, friendlyError } from '../lib/permissions';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  MetricCard,
  Modal,
  PageHeader,
  SearchInput,
  StatusBadge,
} from '../components/ui';
import { ReferenceSelect } from '../components/RecordForm';
import { Scanner } from '../components/Scanner';
import { PrintStocktakeModal } from '../components/PrintDocuments';
import { formatDate, t } from '../lib/locale';
import type { Row } from '../types/domain';

export default function Stocktake() {
  const { grants, user } = useAuth();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const activeSessionId = searchParams.get('session');
  const setActiveSessionId = (nextId: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (nextId) next.set('session', nextId);
    else next.delete('session');
    setSearchParams(next, { replace: true });
  };
  const [createOpen, setCreateOpen] = useState(false);
  const [sessionName, setSessionName] = useState('');
  const [scopeSite, setScopeSite] = useState('');
  const [scopeDept, setScopeDept] = useState('');
  const [scopeLocation, setScopeLocation] = useState('');
  const [scanModal, setScanModal] = useState(false);
  const [quickScan, setQuickScan] = useState('');
  const [tableSearch, setTableSearch] = useState('');
  const quickScanRef = useRef<HTMLInputElement>(null);
  const [filterStatus, setFilterStatus] = useState('');
  const [page, setPage] = useState(0);
  const [printOpen, setPrintOpen] = useState(false);
  const [finalizeOpen, setFinalizeOpen] = useState(false);
  const [noteItem, setNoteItem] = useState<Row | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const canView = can(grants, 'stocktake_sessions', 'view') || can(grants, 'assets', 'view');
  const canCreate = can(grants, 'stocktake_sessions', 'create') || can(grants, 'assets', 'update');
  const canUpdate = can(grants, 'stocktake_items', 'update') || can(grants, 'assets', 'update');
  const canExport = can(grants, 'stocktake_items', 'export') || can(grants, 'assets', 'export');

  const sessionsQuery = useQuery({
    queryKey: ['stocktake-sessions'],
    enabled: canView,
    queryFn: () => list('stocktake_sessions', { size: 100 }),
  });

  const activeSession = useMemo(
    () =>
      sessionsQuery.data?.rows.find((s) => s.id === activeSessionId) ??
      sessionsQuery.data?.rows[0] ??
      null,
    [sessionsQuery.data, activeSessionId],
  );

  // Decouple slim asset + master lookups (cached 5 min) from stocktake_items so scanning never re-downloads 2,090 assets!
  const assetsLookupQuery = useQuery({
    queryKey: ['stocktake-assets-lookup'],
    enabled: canView && Boolean(activeSession?.id),
    staleTime: 300000,
    queryFn: async () => {
      const assets = await all('assets', {
        select: 'id,code,name,barcode,asset_tag,serial_number,location_id,status',
      });
      return Object.fromEntries(assets.map((a) => [a.id, a]));
    },
  });

  const masterLookupQuery = useQuery({
    queryKey: ['stocktake-master-lookups'],
    enabled: canView && Boolean(activeSession?.id),
    staleTime: 300000,
    queryFn: async () => {
      const [locations, sites, departments] = await Promise.all([
        all('locations', { select: 'id,name' }).catch(() => [] as Row[]),
        all('sites', { select: 'id,name' }).catch(() => [] as Row[]),
        all('departments', { select: 'id,name' }).catch(() => [] as Row[]),
      ]);
      return {
        locMap: Object.fromEntries(locations.map((l) => [l.id, String(l.name)])),
        siteMap: Object.fromEntries(sites.map((s) => [s.id, String(s.name)])),
        deptMap: Object.fromEntries(departments.map((d) => [d.id, String(d.name)])),
      };
    },
  });

  const sessionItemsQuery = useQuery({
    queryKey: ['stocktake-items', activeSession?.id],
    enabled: Boolean(activeSession?.id),
    queryFn: () => all('stocktake_items', { filters: { session_id: activeSession!.id } }),
  });

  const itemsQuery = {
    isLoading: sessionItemsQuery.isLoading || assetsLookupQuery.isLoading,
    isError: sessionItemsQuery.isError || assetsLookupQuery.isError,
    refetch: async () => {
      await Promise.all([
        sessionItemsQuery.refetch(),
        assetsLookupQuery.refetch(),
        masterLookupQuery.refetch(),
      ]);
    },
    data:
      sessionItemsQuery.data && assetsLookupQuery.data
        ? {
            items: sessionItemsQuery.data,
            assetMap: assetsLookupQuery.data,
            locMap: masterLookupQuery.data?.locMap ?? {},
            siteMap: masterLookupQuery.data?.siteMap ?? {},
            deptMap: masterLookupQuery.data?.deptMap ?? {},
          }
        : undefined,
  };

  if (!canView) return <EmptyState text="คุณไม่มีสิทธิ์เข้าถึงระบบตรวจนับทรัพย์สิน" />;

  async function createSession(e: React.FormEvent) {
    e.preventDefault();
    if (!sessionName.trim()) {
      toast.error('กรุณาระบุชื่อรอบตรวจนับ');
      return;
    }
    setBusy(true);
    try {
      const filters: Record<string, string> = {};
      if (scopeSite) filters.site_id = scopeSite;
      if (scopeDept) filters.department_id = scopeDept;
      if (scopeLocation) filters.location_id = scopeLocation;
      const targetAssets = (await all('assets', { filters })).filter(
        (a) => !['disposed', 'retired'].includes(String(a.status)),
      );
      if (!targetAssets.length) {
        toast.error('ไม่พบทรัพย์สินที่ยังใช้งานอยู่ในขอบเขตที่เลือก');
        setBusy(false);
        return;
      }

      const session = await save('stocktake_sessions', {
        name: sessionName.trim(),
        site_id: scopeSite || null,
        department_id: scopeDept || null,
        location_id: scopeLocation || null,
        status: 'Open',
        started_at: new Date().toISOString(),
      });

      await saveMany(
        'stocktake_items',
        targetAssets.map((asset) => ({
          session_id: session.id,
          asset_id: asset.id,
          expected_location_id: asset.location_id ?? null,
          status: 'Pending',
        })),
      );

      setActiveSessionId(session.id);
      setCreateOpen(false);
      setSessionName('');
      setScopeSite('');
      setScopeDept('');
      setScopeLocation('');
      setPage(0);
      await invalidateModule(qc, 'stocktake_sessions');
      toast.success(`สร้างรอบตรวจนับแล้ว (${targetAssets.length} รายการ)`);
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function markItem(
    item: Row,
    status: 'Pending' | 'Found' | 'Misplaced' | 'Missing',
    notes?: string,
    silent = false,
  ) {
    setBusyItemId(item.id);
    try {
      const isPending = status === 'Pending';
      const scannedAt = isPending ? null : new Date().toISOString();
      const updated = await save(
        'stocktake_items',
        {
          status,
          scanned_at: scannedAt,
          scanned_by: isPending ? null : (user?.id ?? null),
          found_location_id: status === 'Found' ? (item.expected_location_id ?? null) : null,
          ...(notes !== undefined ? { notes } : {}),
        },
        item.id,
      );
      // Update cached session items directly without refetching 2,090 assets!
      if (activeSession?.id) {
        qc.setQueryData<Row[]>(['stocktake-items', activeSession.id], (prev) =>
          prev ? prev.map((row) => (row.id === item.id ? { ...row, ...updated } : row)) : prev,
        );
      }
      if (!silent) {
        const asset = itemsQuery.data?.assetMap[String(item.asset_id)];
        const label =
          status === 'Pending'
            ? 'ย้อนกลับเป็นรอตรวจนับ'
            : status === 'Found'
              ? 'บันทึกพบตรงตำแหน่ง'
              : status === 'Misplaced'
                ? 'บันทึกพบผิดสถานที่'
                : 'บันทึกไม่พบ / ขาดบัญชี';
        toast.success(`${label}: ${asset?.code ?? ''}`);
      }
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusyItemId(null);
    }
  }

  async function saveItemNote() {
    if (!noteItem) return;
    setBusyItemId(noteItem.id);
    try {
      const updated = await save('stocktake_items', { notes: noteDraft.trim() || null }, noteItem.id);
      if (activeSession?.id) {
        qc.setQueryData<Row[]>(['stocktake-items', activeSession.id], (prev) =>
          prev ? prev.map((row) => (row.id === noteItem.id ? { ...row, ...updated } : row)) : prev,
        );
      }
      setNoteItem(null);
      setNoteDraft('');
      toast.success('บันทึกหมายเหตุแล้ว');
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusyItemId(null);
    }
  }

  async function handleScannedAssetId(
    assetIdOrCode: string,
  ): Promise<{ ok: boolean; message: string }> {
    if (!activeSession || activeSession.status === 'Completed' || !itemsQuery.data) {
      return { ok: false, message: 'รอบตรวจนับนี้ปิดแล้วหรือไม่พร้อมใช้งาน' };
    }
    const raw = assetIdOrCode.trim();
    if (!raw) return { ok: false, message: 'กรุณาระบุรหัสทรัพย์สิน' };
    const lower = raw.toLowerCase();
    const { items, assetMap } = itemsQuery.data;

    // Match by asset_id, asset code, barcode, asset_tag, or serial number.
    const matchedItem = items.find((item) => {
      const asset = assetMap[String(item.asset_id)];
      if (!asset) return false;
      return [asset.id, asset.code, asset.barcode, asset.asset_tag, asset.serial_number].some(
        (v) => v && String(v).toLowerCase() === lower,
      );
    });

    if (matchedItem) {
      const asset = assetMap[String(matchedItem.asset_id)];
      if (matchedItem.status === 'Misplaced') {
        const msg = `บันทึกผิดสถานที่ไว้แล้ว: ${asset?.code} · ${asset?.name}`;
        toast.info(msg);
        return { ok: true, message: msg };
      }
      await markItem(matchedItem, 'Found', undefined, true);
      const msg = `ตรวจพบแล้ว: ${asset?.code} · ${asset?.name}`;
      toast.success(msg);
      return { ok: true, message: msg };
    }

    // Asset exists in system but outside this session's scope -> record as Misplaced!
    const outsideAsset = Object.values(assetMap).find((asset) =>
      [asset.id, asset.code, asset.barcode, asset.asset_tag, asset.serial_number].some(
        (v) => v && String(v).toLowerCase() === lower,
      ),
    );
    if (outsideAsset) {
      const existingOutside = items.find((item) => item.asset_id === outsideAsset.id);
      if (existingOutside) {
        const msg = `รายการนี้ถูกบันทึกไว้ในรอบนี้แล้ว: ${outsideAsset.code} · ${outsideAsset.name}`;
        toast.info(msg);
        return { ok: true, message: msg };
      }
      setBusy(true);
      try {
        const createdItem = await save('stocktake_items', {
          session_id: activeSession.id,
          asset_id: outsideAsset.id,
          expected_location_id: outsideAsset.location_id ?? null,
          found_location_id: activeSession.location_id ?? null,
          status: 'Misplaced',
          scanned_at: new Date().toISOString(),
          scanned_by: user?.id ?? null,
          notes: 'พบนอกขอบเขตสถานที่ที่กำหนดไว้ในทะเบียน',
        });
        qc.setQueryData<Row[]>(['stocktake-items', activeSession.id], (prev) =>
          prev ? [createdItem, ...prev] : [createdItem],
        );
        const msg = `พบทรัพย์สินผิดสถานที่: ${outsideAsset.code} · ${outsideAsset.name}`;
        toast.warning(msg);
        return { ok: true, message: msg };
      } catch (err) {
        const msg = friendlyError(err);
        toast.error(msg);
        return { ok: false, message: msg };
      } finally {
        setBusy(false);
      }
    }

    const msg = `ไม่พบทรัพย์สิน "${raw}" ในทะเบียนระบบ`;
    toast.error(msg);
    return { ok: false, message: msg };
  }

  async function finalizeSession() {
    if (!activeSession || !itemsQuery.data) return;
    setBusy(true);
    try {
      const pendingIds = itemsQuery.data.items
        .filter((i) => i.status === 'Pending')
        .map((i) => i.id);
      if (pendingIds.length) {
        await updateMany('stocktake_items', pendingIds, { status: 'Missing' });
      }
      await save(
        'stocktake_sessions',
        { status: 'Completed', completed_at: new Date().toISOString() },
        activeSession.id,
      );
      setFinalizeOpen(false);
      await invalidateModule(qc, 'stocktake_sessions');
      toast.success('ปิดรอบตรวจนับทรัพย์สินเรียบร้อยแล้ว');
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function exportAuditExcel() {
    if (!activeSession || !itemsQuery.data || !canExport) return;
    setBusy(true);
    try {
      const { items, assetMap, locMap } = itemsQuery.data;
      const rows = items.map((item) => {
        const asset = assetMap[String(item.asset_id)];
        return {
          รหัสรอบตรวจนับ: activeSession.code ?? '',
          รหัสทรัพย์สิน: asset?.code ?? '',
          ชื่อทรัพย์สิน: asset?.name ?? '',
          หมายเลขเครื่อง: asset?.serial_number ?? '',
          สถานที่ตามทะเบียน: locMap[String(item.expected_location_id ?? '')] ?? '—',
          ผลการตรวจนับ: item.status === 'Pending' ? 'รอตรวจนับ' : t(String(item.status)),
          เวลาที่ตรวจพบ: item.scanned_at ? formatDate(item.scanned_at, true) : '—',
          หมายเหตุ: item.notes ?? '',
        };
      });
      await audit('stocktake_sessions', 'EXPORT', activeSession.id);
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'ผลตรวจนับ');
      XLSX.writeFile(wb, `stocktake-${activeSession.code ?? localToday()}.xlsx`);
      toast.success('ส่งออกรายงานตรวจนับแล้ว');
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  const items = itemsQuery.data?.items ?? [];
  const counts = {
    total: items.length,
    found: items.filter((i) => i.status === 'Found').length,
    misplaced: items.filter((i) => i.status === 'Misplaced').length,
    pending: items.filter((i) => i.status === 'Pending').length,
    missing: items.filter((i) => i.status === 'Missing').length,
  };
  const checkedCount = counts.found + counts.misplaced + counts.missing;
  const searchNeedle = tableSearch.trim().toLowerCase();
  const visibleItems = items.filter((i) => {
    if (filterStatus && i.status !== filterStatus) return false;
    if (!searchNeedle) return true;
    const asset = itemsQuery.data?.assetMap[String(i.asset_id)];
    const loc = itemsQuery.data?.locMap[String(i.expected_location_id ?? '')] ?? '';
    return [
      asset?.code,
      asset?.name,
      asset?.serial_number,
      asset?.barcode,
      loc,
      i.notes,
    ].some((v) => v && String(v).toLowerCase().includes(searchNeedle));
  });
  const PAGE_SIZE = 50;
  const totalPages = Math.max(1, Math.ceil(visibleItems.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageItems = visibleItems.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  return (
    <>
      <PageHeader
        title="ตรวจนับทรัพย์สิน (Stocktake)"
        description="สร้างรอบตรวจนับ สแกน QR/บาร์โค้ดหน้างาน ตรวจสอบทรัพย์สินผิดสถานที่หรือสูญหาย และส่งออกรายงานบัญชี"
        breadcrumbs={[{ label: 'จัดการทรัพย์สิน' }, { label: 'ตรวจนับทรัพย์สิน' }]}
      >
        {activeSession && (
          <button
            type="button"
            disabled={busy || itemsQuery.isLoading || !items.length}
            onClick={() => setPrintOpen(true)}
          >
            <Printer size={16} />
            พิมพ์รายงาน (PDF)
          </button>
        )}
        {activeSession && canExport && (
          <button type="button" disabled={busy} onClick={() => void exportAuditExcel()}>
            <Download size={16} />
            ส่งออกรายงานตรวจนับ
          </button>
        )}
        {canCreate && (
          <button type="button" className="primary" onClick={() => setCreateOpen(true)}>
            <Plus size={17} />
            เริ่มรอบตรวจนับใหม่
          </button>
        )}
      </PageHeader>

      {sessionsQuery.isLoading ? (
        <LoadingSkeleton />
      ) : sessionsQuery.isError ? (
        <ErrorState retry={() => void sessionsQuery.refetch()} />
      ) : !sessionsQuery.data?.rows.length ? (
        <section className="panel padded">
          <EmptyState text="ยังไม่มีรอบตรวจนับทรัพย์สิน กดปุ่ม 'เริ่มรอบตรวจนับใหม่' เพื่อเริ่มต้น" />
        </section>
      ) : (
        <>
          <section className="panel padded" style={{ marginBottom: 18 }}>
            <div className="section-heading" style={{ marginBottom: 0 }}>
              <label style={{ maxWidth: 420, width: '100%' }}>
                <span>เลือกรอบตรวจนับ</span>
                <select
                  value={activeSession?.id ?? ''}
                  onChange={(e) => {
                    setActiveSessionId(e.target.value);
                    setPage(0);
                  }}
                >
                  {sessionsQuery.data.rows.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} · {s.name} ({s.status === 'Completed' ? 'ปิดรอบแล้ว' : 'กำลังตรวจนับ'})
                    </option>
                  ))}
                </select>
              </label>
              {activeSession && (
                <div className="actions">
                  <StatusBadge
                    value={
                      activeSession.status === 'Completed'
                        ? 'Stocktake Completed'
                        : 'Stocktake Open'
                    }
                  />
                  {activeSession.status === 'Open' && canUpdate && (
                    <>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => setScanModal(true)}
                      >
                        <QrCode size={16} />
                        เปิดกล้องสแกน
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setFinalizeOpen(true)}
                      >
                        <Lock size={15} />
                        ปิดรอบตรวจนับ
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </section>

          {activeSession && (
            <>
              <div className="metrics">
                <MetricCard
                  label="เป้าหมายทั้งหมด"
                  value={counts.total}
                  icon={<ClipboardCheck size={18} />}
                />
                <MetricCard
                  label="พบตรงตำแหน่ง"
                  value={counts.found}
                  icon={<CheckCircle2 size={18} />}
                />
                <MetricCard
                  label="พบผิดสถานที่"
                  value={counts.misplaced}
                  tone={counts.misplaced > 0 ? 'warn' : 'default'}
                  icon={<AlertTriangle size={18} />}
                />
                <MetricCard
                  label="รอตรวจนับ"
                  value={counts.pending}
                  tone={counts.pending > 0 ? 'warn' : 'default'}
                />
                <MetricCard
                  label="ไม่พบ / ขาดบัญชี"
                  value={counts.missing}
                  tone={counts.missing > 0 ? 'danger' : 'default'}
                  icon={<XCircle size={18} />}
                />
              </div>

              <section className="panel">
                <div className="table-toolbar" style={{ flexWrap: 'wrap' }}>
                  {activeSession.status === 'Open' && canUpdate && (
                    <form
                      style={{ display: 'flex', gap: 8, flex: 1, minWidth: 260 }}
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleScannedAssetId(quickScan).then((res) => {
                          if (res.ok) setQuickScan('');
                          quickScanRef.current?.focus();
                        });
                      }}
                    >
                      <input
                        ref={quickScanRef}
                        aria-label="รหัสทรัพย์สินสำหรับสแกนตรวจนับ"
                        placeholder="ยิงปืนบาร์โค้ด USB หรือพิมพ์รหัสทรัพย์สิน เช่น AST-000001 แล้วกด Enter…"
                        value={quickScan}
                        disabled={busy}
                        onChange={(e) => setQuickScan(e.target.value)}
                      />
                      <button className="primary" disabled={busy || !quickScan.trim()}>
                        ตรวจพบ
                      </button>
                    </form>
                  )}
                  <SearchInput
                    ariaLabel="ค้นหารายการในตารางตรวจนับ"
                    placeholder="ค้นหารหัส ชื่อ S/N หรือสถานที่…"
                    value={tableSearch}
                    onChange={(val) => {
                      setTableSearch(val);
                      setPage(0);
                    }}
                  />
                  <select
                    aria-label="กรองตามผลตรวจนับ"
                    className="toolbar-select"
                    value={filterStatus}
                    onChange={(e) => {
                      setFilterStatus(e.target.value);
                      setPage(0);
                    }}
                  >
                    <option value="">ทุกสถานะ ({counts.total})</option>
                    <option value="Pending">รอตรวจนับ ({counts.pending})</option>
                    <option value="Found">พบตรงตำแหน่ง ({counts.found})</option>
                    <option value="Misplaced">พบผิดสถานที่ ({counts.misplaced})</option>
                    <option value="Missing">ไม่พบ / ขาดบัญชี ({counts.missing})</option>
                  </select>
                </div>

                {counts.total > 0 && (
                  <div style={{ padding: '0 20px' }}>
                    <div
                      className="progress-track"
                      role="progressbar"
                      aria-label="ความคืบหน้าการตรวจนับทรัพย์สิน"
                      aria-valuenow={Math.round((checkedCount / counts.total) * 100)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div
                        className="progress-fill"
                        style={{ width: `${Math.round((checkedCount / counts.total) * 100)}%` }}
                      />
                    </div>
                  </div>
                )}

                {itemsQuery.isLoading ? (
                  <LoadingSkeleton />
                ) : itemsQuery.isError ? (
                  <ErrorState retry={() => void itemsQuery.refetch()} />
                ) : !visibleItems.length ? (
                  <EmptyState text="ไม่มีรายการที่ตรงกับเงื่อนไขที่เลือก">
                    {(filterStatus || tableSearch) && (
                      <button
                        type="button"
                        onClick={() => {
                          setFilterStatus('');
                          setTableSearch('');
                          setPage(0);
                        }}
                      >
                        ล้างตัวกรอง
                      </button>
                    )}
                  </EmptyState>
                ) : (
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>ทรัพย์สิน</th>
                          <th>สถานที่ตามทะเบียน</th>
                          <th>ผลตรวจนับ</th>
                          <th>เวลาตรวจ</th>
                          <th>การดำเนินการ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pageItems.map((item) => {
                          const asset = itemsQuery.data?.assetMap[String(item.asset_id)];
                          return (
                            <tr key={item.id}>
                              <td>
                                <Link className="record-link" to={'/assets/' + item.asset_id}>
                                  {asset?.code ?? item.asset_id} · {asset?.name ?? '—'}
                                </Link>
                              </td>
                              <td>
                                {itemsQuery.data?.locMap[String(item.expected_location_id ?? '')] ??
                                  '—'}
                              </td>
                              <td>
                                <StatusBadge
                                  value={item.status === 'Pending' ? 'Audit Pending' : item.status}
                                />
                              </td>
                              <td>{formatDate(item.scanned_at, true)}</td>
                              <td>
                                {activeSession.status === 'Open' && canUpdate ? (
                                  <div className="actions">
                                    <button
                                      type="button"
                                      disabled={busy || busyItemId === item.id || item.status === 'Found'}
                                      onClick={() => void markItem(item, 'Found')}
                                    >
                                      พบแล้ว
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy || busyItemId === item.id || item.status === 'Misplaced'}
                                      onClick={() =>
                                        void markItem(item, 'Misplaced', 'พบผิดสถานที่ระหว่างตรวจนับ')
                                      }
                                    >
                                      ผิดสถานที่
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy || busyItemId === item.id || item.status === 'Missing'}
                                      onClick={() => void markItem(item, 'Missing')}
                                    >
                                      ไม่พบ
                                    </button>
                                    {item.status !== 'Pending' && (
                                      <button
                                        type="button"
                                        className="icon-button"
                                        aria-label="ย้อนกลับเป็นรอตรวจนับ"
                                        title="ย้อนกลับเป็นรอตรวจนับ"
                                        disabled={busy || busyItemId === item.id}
                                        onClick={() => void markItem(item, 'Pending')}
                                      >
                                        <RotateCcw size={14} />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      className="icon-button"
                                      aria-label="เพิ่มหรือแก้ไขหมายเหตุ"
                                      title={item.notes ? `หมายเหตุ: ${String(item.notes)}` : 'เพิ่มหมายเหตุ'}
                                      disabled={busy || busyItemId === item.id}
                                      onClick={() => {
                                        setNoteItem(item);
                                        setNoteDraft(String(item.notes ?? ''));
                                      }}
                                    >
                                      <StickyNote size={14} />
                                    </button>
                                  </div>
                                ) : (
                                  <span className="muted">{item.notes ?? '—'}</span>
                                )}
                                {activeSession.status === 'Open' && item.notes && (
                                  <small className="muted" style={{ display: 'block', marginTop: 4 }}>
                                    หมายเหตุ: {String(item.notes)}
                                  </small>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {visibleItems.length > PAGE_SIZE && (
                  <footer className="pagination">
                    <span>
                      หน้า {safePage + 1} จาก {totalPages} · แสดง{' '}
                      {(safePage * PAGE_SIZE + 1).toLocaleString('th-TH')}–
                      {Math.min((safePage + 1) * PAGE_SIZE, visibleItems.length).toLocaleString('th-TH')}{' '}
                      จาก {visibleItems.length.toLocaleString('th-TH')} รายการ
                    </span>
                    <div className="actions">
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
        </>
      )}

      {createOpen && (
        <Modal title="เริ่มรอบตรวจนับทรัพย์สินใหม่" onClose={() => setCreateOpen(false)} busy={busy}>
          <form onSubmit={(e) => void createSession(e)}>
            <div className="form-grid">
              <label className="full">
                ชื่อรอบตรวจนับ <span className="required">*</span>
                <input
                  required
                  placeholder="เช่น ตรวจนับทรัพย์สินประจำปี 2569 · อาคารสำนักงานหลัก"
                  value={sessionName}
                  onChange={(e) => setSessionName(e.target.value)}
                />
              </label>
              <label>
                ขอบเขตสาขา (เว้นว่างเพื่อตรวจทุกสาขา)
                <ReferenceSelect
                  field={{ key: 'site_id', label: 'สาขา', ref: 'sites' }}
                  value={scopeSite}
                  onChange={setScopeSite}
                />
              </label>
              <label>
                ขอบเขตแผนก (ไม่บังคับ)
                <ReferenceSelect
                  field={{ key: 'department_id', label: 'แผนก', ref: 'departments' }}
                  value={scopeDept}
                  onChange={setScopeDept}
                />
              </label>
              <label className="full">
                ขอบเขตสถานที่ (ไม่บังคับ)
                <ReferenceSelect
                  field={{ key: 'location_id', label: 'สถานที่', ref: 'locations' }}
                  value={scopeLocation}
                  onChange={setScopeLocation}
                />
              </label>
            </div>
            <div className="form-actions">
              <button type="button" disabled={busy} onClick={() => setCreateOpen(false)}>
                ยกเลิก
              </button>
              <button className="primary" disabled={busy}>
                {busy ? 'กำลังสร้างรายการ…' : 'เริ่มตรวจนับ'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {scanModal && (
        <Scanner
          continuous
          onClose={() => setScanModal(false)}
          onDetectAssetId={(id) => handleScannedAssetId(id)}
        />
      )}

      {activeSession?.status === 'Open' && canUpdate && !scanModal && (
        <button
          type="button"
          className="primary stocktake-fab no-print"
          aria-label="เปิดกล้องสแกนตรวจนับ"
          onClick={() => setScanModal(true)}
        >
          <QrCode size={18} />
          สแกน QR
        </button>
      )}

      {noteItem && (
        <Modal
          title="หมายเหตุรายการตรวจนับ"
          size="sm"
          busy={busyItemId === noteItem.id}
          onClose={() => setNoteItem(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void saveItemNote();
            }}
          >
            <label>
              หมายเหตุเพิ่มเติม (เช่น ส่งซ่อมอยู่ / ย้ายไปอีกห้อง)
              <textarea
                rows={3}
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="ระบุรายละเอียดที่พบหน้างาน…"
              />
            </label>
            <div className="form-actions">
              <button
                type="button"
                disabled={busyItemId === noteItem.id}
                onClick={() => setNoteItem(null)}
              >
                ยกเลิก
              </button>
              <button type="submit" className="primary" disabled={busyItemId === noteItem.id}>
                {busyItemId === noteItem.id ? 'กำลังบันทึก…' : 'บันทึกหมายเหตุ'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {printOpen && activeSession && itemsQuery.data && (
        <PrintStocktakeModal
          session={activeSession}
          scopeText={
            [
              activeSession.site_id
                ? `สาขา: ${itemsQuery.data.siteMap[String(activeSession.site_id)] ?? String(activeSession.site_id)}`
                : '',
              activeSession.department_id
                ? `แผนก: ${itemsQuery.data.deptMap[String(activeSession.department_id)] ?? String(activeSession.department_id)}`
                : '',
              activeSession.location_id
                ? `สถานที่: ${itemsQuery.data.locMap[String(activeSession.location_id)] ?? String(activeSession.location_id)}`
                : '',
            ]
              .filter(Boolean)
              .join(' · ') || 'ทุกสาขา / ทุกแผนก'
          }
          filterLabel={
            filterStatus === 'Pending'
              ? 'เฉพาะรอตรวจนับ'
              : filterStatus
                ? `เฉพาะ ${t(filterStatus)}`
                : 'ทุกรายการในรอบตรวจนับ'
          }
          counts={counts}
          items={visibleItems.map((item) => {
            const asset = itemsQuery.data!.assetMap[String(item.asset_id)];
            return {
              id: item.id,
              assetCode: String(asset?.code ?? item.asset_id),
              assetName: String(asset?.name ?? '—'),
              serialNumber: String(asset?.serial_number ?? ''),
              expectedLocation:
                itemsQuery.data!.locMap[String(item.expected_location_id ?? '')] ?? '—',
              statusLabel: item.status === 'Pending' ? 'รอตรวจนับ' : t(String(item.status)),
              scannedAt: item.scanned_at ? formatDate(item.scanned_at, true) : '—',
              notes: String(item.notes ?? ''),
            };
          })}
          onClose={() => setPrintOpen(false)}
        />
      )}

      {finalizeOpen && (
        <ConfirmDialog
          title="ยืนยันปิดรอบตรวจนับทรัพย์สิน?"
          message={`รายการที่ยังรอตรวจนับอีก ${counts.pending} รายการจะถูกบันทึกเป็น "ไม่พบ / ขาดบัญชี" และไม่สามารถแก้ไขรอบตรวจนับนี้ได้อีก`}
          busy={busy}
          onClose={() => setFinalizeOpen(false)}
          onConfirm={() => void finalizeSession()}
        />
      )}
    </>
  );
}
