import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, ArrowUpDown, Download, Plus, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { addDays, format } from 'date-fns';
import { list, all, audit, localToday, save } from '../services/data';
import { invalidateModule } from '../services/query-cache';
import { byKey } from '../lib/modules';
import { useAuth } from '../app/auth';
import { can, friendlyError } from '../lib/permissions';
import { RecordForm, ReferenceSelect } from '../components/RecordForm';
import {
  PageHeader,
  LoadingSkeleton,
  ErrorState,
  EmptyState,
  StatusBadge,
  SearchInput,
} from '../components/ui';
import { formatDate, localizeExportRows } from '../lib/locale';
import type { Value } from '../types/domain';

export default function Warranty() {
  const { grants } = useAuth();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialWarranty = searchParams.get('__warranty') ?? '';
  const [filters, setFilters] = useState<Record<string, string>>(() =>
    initialWarranty ? ({ __warranty: initialWarranty } as Record<string, string>) : {},
  );
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<'end_date' | 'start_date'>('end_date');
  const [ascending, setAscending] = useState(true);
  const [days, setDays] = useState(() =>
    [30, 60, 90].includes(Number(initialWarranty)) ? Number(initialWarranty) : 30,
  );
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 220);
    return () => clearTimeout(timer);
  }, [search]);

  const canView = can(grants, 'warranties', 'view') || can(grants, 'assets', 'view');
  const canCreate = can(grants, 'warranties', 'create');
  const canExport = can(grants, 'warranties', 'export');

  const query = useQuery({
    queryKey: ['warranty-overview', filters, debouncedSearch, page, sort, ascending],
    queryFn: () =>
      list('warranty_overview', {
        filters,
        search: debouncedSearch,
        page,
        sort,
        ascending,
      }),
    enabled: canView,
    placeholderData: keepPreviousData,
  });

  if (!canView) return <EmptyState text="คุณไม่มีสิทธิ์เข้าถึงหมวดงานนี้" />;

  const today = localToday();
  const soon = format(addDays(new Date(), days), 'yyyy-MM-dd');
  const totalCount = query.data?.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / 20));
  const hasFilters = Boolean(search || Object.values(filters).some(Boolean));

  function toggleSort(col: 'end_date' | 'start_date') {
    if (sort === col) setAscending((a) => !a);
    else {
      setSort(col);
      setAscending(true);
    }
    setPage(0);
  }

  async function saveWarranty(values: Record<string, Value | undefined>) {
    setSaving(true);
    try {
      await save('warranties', values);
      await invalidateModule(qc, 'warranties');
      void qc.invalidateQueries({ queryKey: ['warranty-overview'] });
      setAdding(false);
      toast.success('เพิ่มข้อมูลการรับประกันแล้ว');
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader
        title="ภาพรวมการรับประกัน"
        description="รวมประกันหลักของทรัพย์สินและประกันเพิ่มเติมไว้ในทะเบียนเดียว"
        breadcrumbs={[{ label: 'จัดซื้อ สัญญา และการเงิน' }, { label: 'การรับประกัน' }]}
      >
        <button type="button" onClick={() => window.print()} disabled={busy || !totalCount}>
          <Printer size={15} />
          พิมพ์
        </button>
        {canExport && (
          <button
            type="button"
            disabled={busy || !totalCount}
            onClick={async () => {
              setBusy(true);
              try {
                const rows = await all('warranty_overview', { filters, search });
                await audit('warranties', 'EXPORT');
                const XLSX = await import('xlsx');
                const wb = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(
                  wb,
                  XLSX.utils.json_to_sheet(localizeExportRows(rows)),
                  'การรับประกัน',
                );
                XLSX.writeFile(wb, 'warranties-' + today + '.xlsx');
                toast.success('ส่งออกข้อมูลการรับประกันแล้ว');
              } catch (e) {
                toast.error(friendlyError(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <Download size={15} />
            {busy ? 'กำลังส่งออก…' : 'ส่งออก Excel'}
          </button>
        )}
        {canCreate && (
          <button type="button" className="primary" onClick={() => setAdding(true)}>
            <Plus size={16} />
            เพิ่มการรับประกัน
          </button>
        )}
      </PageHeader>
      <section className="panel">
        <div className="filters">
          <div style={{ minWidth: 220, flex: '1 1 220px' }}>
            <SearchInput
              ariaLabel="ค้นหาการรับประกัน"
              placeholder="ค้นหารหัสทรัพย์สิน ชื่อ หรือผู้ให้บริการ…"
              value={search}
              onChange={(val) => {
                setSearch(val);
                setPage(0);
              }}
            />
          </div>
          {[
            { key: 'asset_id', label: 'ทรัพย์สิน', ref: 'assets' },
            { key: 'vendor_id', label: 'ผู้ขาย / ผู้ให้บริการ', ref: 'vendors' },
            { key: 'department_id', label: 'แผนก', ref: 'departments' },
          ].map((f) => (
            <div className="field-group" key={f.key}>
              <label>{f.label}</label>
              <ReferenceSelect
                compact
                field={f}
                value={filters[f.key] ?? ''}
                onChange={(v) => {
                  setFilters({ ...filters, [f.key]: v });
                  setPage(0);
                }}
              />
            </div>
          ))}
          <label>
            ช่วงแจ้งเตือนล่วงหน้า
            <select
              value={days}
              onChange={(e) => {
                setDays(Number(e.target.value));
                if (filters.__warranty && !['active', 'expired'].includes(filters.__warranty))
                  setFilters({ ...filters, __warranty: e.target.value });
                setPage(0);
              }}
            >
              {[30, 60, 90].map((n) => (
                <option value={n} key={n}>
                  {n} วัน
                </option>
              ))}
            </select>
          </label>
          <label>
            ความคุ้มครอง
            <select
              value={filters.__warranty ?? ''}
              onChange={(e) => {
                const nextW = e.target.value;
                setFilters({ ...filters, __warranty: nextW });
                const nextParams = new URLSearchParams(searchParams);
                if (nextW) nextParams.set('__warranty', nextW);
                else nextParams.delete('__warranty');
                setSearchParams(nextParams, { replace: true });
                setPage(0);
              }}
            >
              <option value="">ทั้งหมด</option>
              <option value="active">ใช้งานอยู่</option>
              <option value={String(days)}>ใกล้หมดอายุ (ภายใน {days} วัน)</option>
              <option value="expired">หมดอายุแล้ว</option>
            </select>
          </label>
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setDebouncedSearch('');
                setFilters({});
                setSearchParams({}, { replace: true });
                setPage(0);
              }}
            >
              ล้างตัวกรอง
            </button>
          )}
        </div>
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState retry={() => void query.refetch()} />
        ) : !query.data?.rows.length ? (
          <EmptyState text={hasFilters ? 'ไม่พบรายการรับประกันที่ตรงกับตัวกรอง' : undefined}>
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setDebouncedSearch('');
                  setFilters({});
                  setSearchParams({}, { replace: true });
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
                  <th>ความคุ้มครอง</th>
                  <th>
                    <button type="button" className="sort-btn" onClick={() => toggleSort('start_date')}>
                      เริ่ม
                      {sort === 'start_date' ? (
                        ascending ? <ArrowUp size={13} /> : <ArrowDown size={13} />
                      ) : (
                        <ArrowUpDown size={13} />
                      )}
                    </button>
                  </th>
                  <th>
                    <button type="button" className="sort-btn" onClick={() => toggleSort('end_date')}>
                      หมดอายุ
                      {sort === 'end_date' ? (
                        ascending ? <ArrowUp size={13} /> : <ArrowDown size={13} />
                      ) : (
                        <ArrowUpDown size={13} />
                      )}
                    </button>
                  </th>
                  <th>สถานะ</th>
                </tr>
              </thead>
              <tbody>
                {query.data.rows.map((r) => (
                  <tr key={String(r.source) + r.id}>
                    <td>
                      <Link
                        className="record-link"
                        to={(r.source === 'assets' ? '/assets/' : '/warranty/') + r.id}
                      >
                        {r.asset_code} · {r.name}
                      </Link>
                    </td>
                    <td>
                      <span
                        className={'badge ' + (r.source === 'assets' ? 'slate' : 'blue')}
                        style={{ marginRight: 6 }}
                      >
                        {r.source === 'assets' ? 'ประกันหลัก' : 'ประกันเสริม'}
                      </span>
                      {r.provider ? String(r.provider) : ''}
                    </td>
                    <td>{formatDate(r.start_date)}</td>
                    <td>{formatDate(r.end_date)}</td>
                    <td>
                      <StatusBadge
                        value={
                          !r.end_date
                            ? 'Unspecified'
                            : String(r.end_date) < today
                              ? 'Expired'
                              : String(r.end_date) <= soon
                                ? 'Expiring soon'
                                : 'Active'
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <footer className="pagination">
          <span>
            หน้า {page + 1} จาก {totalPages} · ทั้งหมด {totalCount.toLocaleString('th-TH')} รายการรับประกัน
          </span>
          <div className="actions">
            <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>
              ก่อนหน้า
            </button>
            <button
              type="button"
              disabled={(page + 1) * 20 >= totalCount}
              onClick={() => setPage(page + 1)}
            >
              ถัดไป
            </button>
          </div>
        </footer>
      </section>
      {adding && (
        <RecordForm
          module={byKey.warranties}
          busy={saving}
          onClose={() => setAdding(false)}
          onSubmit={saveWarranty}
        />
      )}
    </>
  );
}
