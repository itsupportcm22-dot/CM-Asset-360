import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { addDays, format } from 'date-fns';
import { list, all, audit, localToday } from '../services/data';
import { useAuth } from '../app/auth';
import { can, friendlyError } from '../lib/permissions';
import { ReferenceSelect } from '../components/RecordForm';
import { PageHeader, LoadingSkeleton, ErrorState, EmptyState, StatusBadge } from '../components/ui';
import { formatDate, localizeExportRows } from '../lib/locale';

export default function Warranty() {
  const { grants } = useAuth();
  const [searchParams] = useSearchParams();
  const initialWarranty = searchParams.get('__warranty') ?? '';
  const [filters, setFilters] = useState<Record<string, string>>(() =>
    initialWarranty ? ({ __warranty: initialWarranty } as Record<string, string>) : {},
  );
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(0);
  const [days, setDays] = useState(() =>
    [30, 60, 90].includes(Number(initialWarranty)) ? Number(initialWarranty) : 30,
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 220);
    return () => clearTimeout(timer);
  }, [search]);

  const canView = can(grants, 'warranties', 'view') || can(grants, 'assets', 'view');

  const query = useQuery({
    queryKey: ['warranty-overview', filters, debouncedSearch, page],
    queryFn: () => list('warranty_overview', { filters, search: debouncedSearch, page }),
    enabled: canView,
    placeholderData: keepPreviousData,
  });

  if (!canView) return <EmptyState text="คุณไม่มีสิทธิ์เข้าถึงหมวดงานนี้" />;

  const today = localToday();
  const soon = format(addDays(new Date(), days), 'yyyy-MM-dd');

  return (
    <>
      <PageHeader
        title="ภาพรวมการรับประกัน"
        description="รวมประกันหลักของทรัพย์สินและประกันเพิ่มเติมไว้ในทะเบียนเดียว"
        breadcrumbs={[{ label: 'จัดซื้อ สัญญา และการเงิน' }, { label: 'การรับประกัน' }]}
      >
        {can(grants, 'warranties', 'create') && (
          <Link className="button primary" to="/warranty/new">
            เพิ่มการรับประกัน
          </Link>
        )}
        <button
          disabled={busy || !can(grants, 'warranties', 'export')}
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
            } catch (e) {
              toast.error(friendlyError(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          ส่งออก Excel
        </button>
      </PageHeader>
      <section className="panel">
        <div className="filters">
          <label>
            ค้นหา
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
            />
          </label>
          {[
            { key: 'asset_id', label: 'ทรัพย์สิน', ref: 'assets' },
            { key: 'vendor_id', label: 'ผู้ขาย / ผู้ให้บริการ', ref: 'vendors' },
            { key: 'department_id', label: 'แผนก', ref: 'departments' },
          ].map((f) => (
            <label key={f.key}>
              {f.label}
              <ReferenceSelect
                field={f}
                value={filters[f.key] ?? ''}
                onChange={(v) => {
                  setFilters({ ...filters, [f.key]: v });
                  setPage(0);
                }}
              />
            </label>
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
                setFilters({ ...filters, __warranty: e.target.value });
                setPage(0);
              }}
            >
              <option value="">ทั้งหมด</option>
              <option value="active">ใช้งานอยู่</option>
              <option value={String(days)}>ใกล้หมดอายุ</option>
              <option value="expired">หมดอายุ</option>
            </select>
          </label>
          {(search || Object.values(filters).some(Boolean)) && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setDebouncedSearch('');
                setFilters({});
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
          <EmptyState />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>ทรัพย์สิน</th>
                  <th>ความคุ้มครอง</th>
                  <th>เริ่ม</th>
                  <th>หมดอายุ</th>
                  <th>สถานะ</th>
                </tr>
              </thead>
              <tbody>
                {query.data.rows.map((r) => (
                  <tr key={String(r.source) + r.id}>
                    <td>
                      <Link to={(r.source === 'assets' ? '/assets/' : '/warranty/') + r.id}>
                        {r.asset_code} · {r.name}
                      </Link>
                    </td>
                    <td>{r.provider ?? 'ประกันหลัก'}</td>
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
            {query.data?.count ?? 0} รายการรับประกัน · หน้า {page + 1}
          </span>
          <div className="actions">
            <button disabled={!page} onClick={() => setPage(page - 1)}>
              ก่อนหน้า
            </button>
            <button
              disabled={(page + 1) * 20 >= (query.data?.count ?? 0)}
              onClick={() => setPage(page + 1)}
            >
              ถัดไป
            </button>
          </div>
        </footer>
      </section>
    </>
  );
}
