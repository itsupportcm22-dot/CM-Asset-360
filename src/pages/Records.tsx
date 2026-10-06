import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  Plus,
  Download,
  Search,
  ArrowUpDown,
  Pencil,
  Trash2,
  SlidersHorizontal,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Module, Row, Value } from '../types/domain';
import { list, save, remove, all, audit } from '../services/data';
import { can, friendlyError } from '../lib/permissions';
import { useAuth } from '../app/auth';
import {
  PageHeader,
  StatusBadge,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  ConfirmDialog,
} from '../components/ui';
import { RecordForm } from '../components/RecordForm';
import { depreciation, sla } from '../lib/validation';
import { money } from '../lib/theme';
import { useLabels } from '../services/labels';
export async function exportRows(module: Module, filters: Parameters<typeof list>[1]) {
  const rows = (await all(module.key, filters)).map((r) =>
    module.key === 'depreciation_records'
      ? {
          ...r,
          annual_depreciation: depreciation(r).annual,
          accumulated_depreciation: depreciation(r).accumulated,
          book_value: depreciation(r).book,
          remaining_years: depreciation(r).remaining,
        }
      : module.key === 'purchase_records'
        ? { ...r, total_amount: Number(r.quantity) * Number(r.unit_price) }
        : r,
  );
  await audit(module.key, 'EXPORT');
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Records');
  XLSX.writeFile(wb, module.key + '-' + new Date().toISOString().slice(0, 10) + '.xlsx');
}
export default function Records({
  module,
  initialNew = false,
  fixedFilters = {},
}: {
  module: Module;
  initialNew?: boolean;
  fixedFilters?: Record<string, string>;
}) {
  const navigate = useNavigate();
  const { grants } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState(''),
    [page, setPage] = useState(0),
    [sort, setSort] = useState('created_at'),
    [ascending, setAscending] = useState(false),
    [filters, setFilters] = useState<Record<string, string>>(fixedFilters),
    [columns, setColumns] = useState(module.columns),
    [showColumns, setShowColumns] = useState(false),
    [editing, setEditing] = useState<Row | undefined>(),
    [open, setOpen] = useState(initialNew),
    [pending, setPending] = useState<{
      values: Record<string, Value | undefined>;
      id?: string;
    } | null>(null),
    [deleting, setDeleting] = useState<Row | null>(null),
    [exporting, setExporting] = useState(false);
  const options = { search, page, sort, ascending, filters };
  const query = useQuery({
    queryKey: ['records', module.key, options],
    queryFn: () => list(module.key, options),
    enabled: can(grants, module.key, 'view'),
  });
  const filterFields = module.fields
    .filter((f) =>
      module.key === 'assets'
        ? ['category_id', 'department_id', 'status', 'location_id', 'vendor_id'].includes(f.key)
        : Boolean(f.options || f.ref),
    )
    .slice(0, 8);
  const labels = useLabels(
    {
      ...module,
      fields: module.fields.filter(
        (f) => columns.includes(f.key) || filterFields.some((v) => v.key === f.key),
      ),
    },
    query.data?.rows ?? [],
  );
  const mutation = useMutation({
    mutationFn: ({ values, id }: { values: Record<string, Value | undefined>; id?: string }) =>
      save(module.key, values, id),
    onSuccess: () => {
      void qc.invalidateQueries();
      setOpen(false);
      setEditing(undefined);
      setPending(null);
      toast.success('Record saved');
      if (initialNew) navigate(module.path);
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const deletion = useMutation({
    mutationFn: (id: string) => remove(module.key, id),
    onSuccess: () => {
      void qc.invalidateQueries();
      setDeleting(null);
      toast.success('Record deleted');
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
    return <EmptyState text="You do not have access to this module." />;
  return (
    <>
      <PageHeader
        title={module.title}
        description="Keep your operational records accurate and connected."
      >
        <button
          disabled={exporting || !can(grants, module.key, 'export')}
          onClick={async () => {
            setExporting(true);
            try {
              await exportRows(module, options);
              toast.success('Export downloaded');
            } catch (e) {
              toast.error(friendlyError(e));
            } finally {
              setExporting(false);
            }
          }}
        >
          <Download size={16} />
          {exporting ? 'Exporting…' : 'Export'}
        </button>
        {!module.noCreate && can(grants, module.key, 'create') && (
          <button
            className="primary"
            onClick={() => {
              setEditing(undefined);
              setOpen(true);
            }}
          >
            <Plus size={17} />
            New {module.singular.toLowerCase()}
          </button>
        )}
      </PageHeader>
      {module.key === 'profiles' && (
        <p className="notice">
          Invite users through Supabase Authentication. Profiles are created automatically. Open a
          user to manage role membership.
        </p>
      )}
      <section className="panel">
        <div className="table-toolbar">
          <div className="search-input">
            <Search size={17} />
            <input
              aria-label="Search records"
              placeholder={'Search ' + module.title.toLowerCase() + '…'}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
            />
          </div>
          <span className="muted">{query.data?.count ?? 0} records</span>
          <button onClick={() => setShowColumns(!showColumns)}>
            <SlidersHorizontal size={16} />
            Columns
          </button>
        </div>
        <div className="filters">
          {filterFields.map((f) => (
            <label key={f.key}>
              <span>{f.label}</span>
              <select
                value={filters[f.key] ?? ''}
                onChange={(e) => {
                  setFilters({ ...filters, [f.key]: e.target.value });
                  setPage(0);
                }}
              >
                <option value="">All</option>
                {f.options?.map((o) => (
                  <option key={o}>{o}</option>
                ))}
                {f.ref &&
                  Object.entries(labels[f.key] ?? {}).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
              </select>
            </label>
          ))}
          {module.key === 'assets' && (
            <label>
              <span>Warranty</span>
              <select
                aria-label="Warranty filter"
                value={filters.__warranty ?? ''}
                onChange={(e) => {
                  setFilters({ ...filters, __warranty: e.target.value });
                  setPage(0);
                }}
              >
                <option value="">All</option>
                <option value="active">Active</option>
                <option value="30">Expiring in 30 days</option>
                <option value="60">Expiring in 60 days</option>
                <option value="90">Expiring in 90 days</option>
                <option value="expired">Expired</option>
              </select>
            </label>
          )}
          {Object.entries(filters).some(
            ([k, v]) => (!k.startsWith('__') && v) || (k === '__warranty' && v),
          ) && (
            <button
              onClick={() => {
                setFilters(fixedFilters);
                setPage(0);
              }}
            >
              Clear filters
            </button>
          )}
        </div>
        {showColumns && (
          <div className="column-picker">
            {module.fields.map((f) => (
              <label key={f.key}>
                <input
                  type="checkbox"
                  checked={columns.includes(f.key)}
                  onChange={() =>
                    setColumns(
                      columns.includes(f.key)
                        ? columns.filter((c) => c !== f.key)
                        : [...columns, f.key],
                    )
                  }
                />
                {f.label}
              </label>
            ))}
          </div>
        )}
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
                  {columns.map((c) => (
                    <th key={c}>
                      <button
                        className="sort-button"
                        onClick={() => {
                          setSort(c);
                          setAscending(sort === c ? !ascending : true);
                        }}
                      >
                        {module.fields.find((f) => f.key === c)?.label ?? c.replaceAll('_', ' ')}
                        <ArrowUpDown size={12} />
                      </button>
                    </th>
                  ))}
                  {[
                    'work_orders',
                    'depreciation_records',
                    'spare_parts',
                    'purchase_records',
                    'software_licenses',
                    'asset_disposals',
                  ].includes(module.key) && <th>Insight</th>}
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {query.data.rows.map((row) => (
                  <tr key={row.id}>
                    {columns.map((c, i) => (
                      <td key={c}>
                        {['status', 'priority'].includes(c) ? (
                          <StatusBadge value={row[c]} />
                        ) : i === 0 ? (
                          <Link className="record-link" to={module.path + '/' + row.id}>
                            {labels[c]?.[String(row[c])] ?? String(row[c] ?? '—')}
                          </Link>
                        ) : (
                          (labels[c]?.[String(row[c])] ?? String(row[c] ?? '—'))
                        )}
                      </td>
                    ))}
                    {module.key === 'work_orders' && (
                      <td>
                        <StatusBadge value={sla(row)} />
                      </td>
                    )}
                    {module.key === 'depreciation_records' && (
                      <td>{money(depreciation(row).book)} book value</td>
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
                        {String(row.allocated_quantity ?? 0)} allocated ·{' '}
                        {String(row.available_quantity ?? row.purchased_quantity)} available
                      </td>
                    )}
                    {module.key === 'purchase_records' && (
                      <td>{money(Number(row.quantity) * Number(row.unit_price))}</td>
                    )}
                    <td>
                      <div className="actions">
                        {!module.immutable && can(grants, module.key, 'update') && (
                          <button
                            aria-label="Edit record"
                            className="icon-button"
                            onClick={() => {
                              setEditing(row);
                              setOpen(true);
                            }}
                          >
                            <Pencil size={15} />
                          </button>
                        )}
                        {!module.noDelete &&
                          !module.immutable &&
                          can(grants, module.key, 'delete') && (
                            <button
                              aria-label="Delete record"
                              className="icon-button"
                              onClick={() => setDeleting(row)}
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
        <footer className="pagination">
          <span>
            Page {page + 1} of {Math.max(1, Math.ceil((query.data?.count ?? 0) / 20))}
          </span>
          <div className="actions">
            <button disabled={page === 0} onClick={() => setPage(page - 1)}>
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
      {open && (
        <RecordForm
          module={module}
          record={editing}
          defaults={Object.fromEntries(
            Object.entries(fixedFilters).filter(([k]) => !k.startsWith('__')),
          )}
          busy={mutation.isPending}
          onSubmit={submit}
          onClose={() => {
            setOpen(false);
            if (initialNew) navigate(module.path);
          }}
        />
      )}
      {pending && (
        <ConfirmDialog
          title="Confirm operational change"
          message="This action updates related records and will be recorded in the audit history. Confirm the details before continuing."
          onClose={() => setPending(null)}
          busy={mutation.isPending}
          onConfirm={() => mutation.mutate(pending)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete record?"
          message="This cannot be undone. Records that are in use cannot be deleted."
          busy={deletion.isPending}
          onClose={() => setDeleting(null)}
          onConfirm={() => deletion.mutate(deleting.id)}
        />
      )}
    </>
  );
}
