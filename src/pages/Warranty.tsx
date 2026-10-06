import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { addDays, format } from 'date-fns';
import { list, all, audit } from '../services/data';
import { useAuth } from '../app/auth';
import { can, friendlyError } from '../lib/permissions';
import { ReferenceSelect } from '../components/RecordForm';
import { PageHeader, LoadingSkeleton, ErrorState, EmptyState, StatusBadge } from '../components/ui';
export default function Warranty() {
  const { grants } = useAuth();
  const [filters, setFilters] = useState<Record<string, string>>({}),
    [search, setSearch] = useState(''),
    [page, setPage] = useState(0),
    [days, setDays] = useState(30),
    [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ['warranty-overview', filters, search, page],
    queryFn: () => list('warranty_overview', { filters, search, page }),
  });
  const today = format(new Date(), 'yyyy-MM-dd'),
    soon = format(addDays(new Date(), days), 'yyyy-MM-dd');
  return (
    <>
      <PageHeader
        title="Warranty overview"
        description="Primary asset warranties and additional coverage, in one register."
      >
        {can(grants, 'warranties', 'create') && (
          <Link className="button primary" to="/warranty/new">
            Add warranty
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
              XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Warranties');
              XLSX.writeFile(wb, 'warranties.xlsx');
            } catch (e) {
              toast.error(friendlyError(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          Export Excel
        </button>
      </PageHeader>
      <section className="panel">
        <div className="filters">
          <label>
            Search
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
            />
          </label>
          {[
            { key: 'asset_id', label: 'Asset', ref: 'assets' },
            { key: 'vendor_id', label: 'Vendor', ref: 'vendors' },
            { key: 'department_id', label: 'Department', ref: 'departments' },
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
            Warning period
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
                  {n} days
                </option>
              ))}
            </select>
          </label>
          <label>
            Coverage
            <select
              value={filters.__warranty ?? ''}
              onChange={(e) => {
                setFilters({ ...filters, __warranty: e.target.value });
                setPage(0);
              }}
            >
              <option value="">All</option>
              <option value="active">Active</option>
              <option value={String(days)}>Expiring soon</option>
              <option value="expired">Expired</option>
            </select>
          </label>
        </div>
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState />
        ) : !query.data?.rows.length ? (
          <EmptyState />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Coverage</th>
                  <th>Start</th>
                  <th>Expires</th>
                  <th>Status</th>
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
                    <td>{r.provider ?? 'Primary coverage'}</td>
                    <td>{r.start_date ?? '—'}</td>
                    <td>{r.end_date ?? '—'}</td>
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
            {query.data?.count ?? 0} warranties · Page {page + 1}
          </span>
          <div className="actions">
            <button disabled={!page} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <button
              disabled={(page + 1) * 20 >= (query.data?.count ?? 0)}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </div>
        </footer>
      </section>
    </>
  );
}
