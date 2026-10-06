import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import type { Module, Row, Value } from '../types/domain';
import { byKey } from '../lib/modules';
import { get, list, save, rpc } from '../services/data';
import { useLabels } from '../services/labels';
import {
  PageHeader,
  LoadingSkeleton,
  ErrorState,
  EmptyState,
  StatusBadge,
  ConfirmDialog,
} from '../components/ui';
import { RecordForm } from '../components/RecordForm';
import { QRLabel } from '../components/QRLabel';
import { Attachments } from '../components/Attachments';
import { useAuth } from '../app/auth';
import { can, friendlyError } from '../lib/permissions';
import { depreciation, sla } from '../lib/validation';
import { money } from '../lib/theme';
import Records from './Records';
import AccessEditor from './AccessEditor';
const related: Record<string, { label: string; key: string; fk: string }[]> = {
  assets: [
    { label: 'Assignment', key: 'asset_assignments', fk: 'asset_id' },
    { label: 'Movement History', key: 'asset_movements', fk: 'asset_id' },
    { label: 'Maintenance', key: 'work_orders', fk: 'asset_id' },
    { label: 'Requests', key: 'maintenance_requests', fk: 'asset_id' },
    { label: 'PM Plans', key: 'pm_plans', fk: 'asset_id' },
    { label: 'Software', key: 'software_installations', fk: 'asset_id' },
    { label: 'Warranty', key: 'warranties', fk: 'asset_id' },
    { label: 'Purchase', key: 'purchase_records', fk: 'asset_id' },
    { label: 'Depreciation', key: 'depreciation_records', fk: 'asset_id' },
  ],
  vendors: ['assets', 'contracts', 'purchase_records', 'work_orders', 'warranties'].map((key) => ({
    label: byKey[key].title,
    key,
    fk: 'vendor_id',
  })),
  software: [
    { label: 'Installations', key: 'software_installations', fk: 'software_id' },
    { label: 'Licenses', key: 'software_licenses', fk: 'software_id' },
  ],
  software_licenses: [{ label: 'Allocations', key: 'license_allocations', fk: 'license_id' }],
  work_orders: [{ label: 'Parts used', key: 'inventory_transactions', fk: 'work_order_id' }],
  spare_parts: [{ label: 'Transactions', key: 'inventory_transactions', fk: 'part_id' }],
};
export default function Detail({
  module,
  initialEdit = false,
}: {
  module: Module;
  initialEdit?: boolean;
}) {
  const { id } = useParams();
  const qc = useQueryClient(),
    { grants } = useAuth();
  const [approve, setApprove] = useState(false);
  const [tab, setTab] = useState('Overview'),
    [form, setForm] = useState<Module | null>(initialEdit ? module : null),
    [busy, setBusy] = useState(false),
    [pending, setPending] = useState<Record<string, Value | undefined> | null>(null);
  const query = useQuery({
    queryKey: ['record', module.key, id],
    queryFn: () => get(module.key, id!),
    enabled: can(grants, module.key, 'view'),
  });
  const row = query.data;
  const labels = useLabels(module, row ? [row] : [], false);
  const history = useQuery({
    queryKey: ['history', module.key, id],
    queryFn: () =>
      list('audit_logs', { filters: { module: module.key, entity_id: id! }, size: 100 }),
    enabled: tab === 'Audit History' && can(grants, 'audit_logs', 'view'),
  });
  if (!can(grants, module.key, 'view')) return <EmptyState text="Access restricted" />;
  if (query.isLoading) return <LoadingSkeleton />;
  if (query.isError) return <ErrorState />;
  if (!row) return <EmptyState text="Record not found or access restricted." />;
  const links = (related[module.key] ?? []).filter((r) => can(grants, r.key, 'view'));
  const tabs = [
    'Overview',
    ...(module.key === 'assets' ? ['Location'] : []),
    ...links.map((r) => r.label),
    ...(!['roles', 'profiles', 'audit_logs', 'system_settings'].includes(module.key)
      ? ['Attachments']
      : []),
    ...(can(grants, 'audit_logs', 'view') ? ['Audit History'] : []),
  ];
  const rel = links.find((r) => r.label === tab);
  async function commit(values: Record<string, Value | undefined>) {
    if (!form) return;
    setBusy(true);
    try {
      await save(form.key, values, form.key === module.key ? id : undefined);
      void qc.invalidateQueries();
      setForm(null);
      setPending(null);
      toast.success('Record saved');
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageHeader
        title={String(row.name ?? row.code ?? module.singular)}
        description={module.title + ' / ' + String(row.code ?? 'Record details')}
      >
        <Link className="button" to={module.path}>
          Back to list
        </Link>
        {module.key === 'asset_disposals' &&
          row.approval_status !== 'Approved' &&
          can(grants, 'asset_disposals', 'approve') && (
            <button className="primary" onClick={() => setApprove(true)}>
              Approve disposal
            </button>
          )}
        {!module.immutable && can(grants, module.key, 'update') && (
          <button className="primary" onClick={() => setForm(module)}>
            Edit record
          </button>
        )}
        {module.key === 'assets' && can(grants, 'asset_assignments', 'create') && (
          <button onClick={() => setForm(byKey.asset_assignments)}>Assign / return</button>
        )}
        {module.key === 'assets' && can(grants, 'maintenance_requests', 'create') && (
          <button onClick={() => setForm(byKey.maintenance_requests)}>Report problem</button>
        )}
        {module.key === 'maintenance_requests' && can(grants, 'work_orders', 'create') && (
          <button className="primary" onClick={() => setForm(byKey.work_orders)}>
            Create work order
          </button>
        )}
        {module.key === 'work_orders' && can(grants, 'inventory_transactions', 'create') && (
          <button onClick={() => setForm(byKey.inventory_transactions)}>Use spare parts</button>
        )}
      </PageHeader>
      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button
            role="tab"
            aria-selected={tab === t}
            className={tab === t ? 'selected' : ''}
            key={t}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>
      {(tab === 'Overview' || tab === 'Location') && (
        <div className="detail-grid">
          <section className="panel padded">
            <div className="section-heading">
              <h2>{tab === 'Location' ? 'Location & ownership' : 'Record overview'}</h2>
              {row.status && <StatusBadge value={row.status} />}{' '}
              {row.approval_status && <StatusBadge value={row.approval_status} />}
            </div>
            <dl className="definition-grid">
              {module.fields
                .filter(
                  (f) =>
                    tab !== 'Location' ||
                    /location|company|site|building|floor|department|employee|custodian/.test(
                      f.key,
                    ),
                )
                .map((f) => (
                  <div key={f.key}>
                    <dt>{f.label}</dt>
                    <dd>{labels[f.key]?.[String(row[f.key])] ?? String(row[f.key] ?? '—')}</dd>
                  </div>
                ))}
            </dl>
            {module.key === 'depreciation_records' && (
              <p>
                Annual: {money(depreciation(row).annual)} · Accumulated:{' '}
                {money(depreciation(row).accumulated)} · Book value: {money(depreciation(row).book)}
              </p>
            )}
            {module.key === 'work_orders' && (
              <>
                <p>
                  SLA: <StatusBadge value={sla(row)} />
                </p>
                <p>
                  Total cost:{' '}
                  {money(
                    Number(
                      row.total_cost ??
                        Number(row.repair_cost ?? 0) +
                          Number(row.labor_cost ?? 0) +
                          Number(row.parts_cost ?? 0),
                    ),
                  )}{' '}
                  · Parts: {money(Number(row.parts_cost ?? 0))}
                </p>
                {row.started_at && (
                  <p>
                    Actual response:{' '}
                    {(
                      (new Date(String(row.started_at)).getTime() -
                        new Date(String(row.created_at)).getTime()) /
                      3600000
                    ).toFixed(1)}{' '}
                    hours
                  </p>
                )}
                {row.finished_at && (
                  <p>
                    Actual resolution:{' '}
                    {(
                      (new Date(String(row.finished_at)).getTime() -
                        new Date(String(row.created_at)).getTime()) /
                      3600000
                    ).toFixed(1)}{' '}
                    hours
                  </p>
                )}
              </>
            )}
          </section>
          {module.key === 'assets' && (
            <section className="panel padded">
              <QRLabel asset={row} />
              <button onClick={() => window.print()}>Print asset label</button>
            </section>
          )}
        </div>
      )}
      {tab === 'Overview' && ['roles', 'profiles'].includes(module.key) && (
        <AccessEditor module={module.key} record={row} />
      )}
      {rel && <Records key={rel.key} module={byKey[rel.key]} fixedFilters={{ [rel.fk]: row.id }} />}
      {tab === 'Attachments' && <Attachments module={module.key} entityId={row.id} />}
      {tab === 'Audit History' && (
        <section className="panel padded">
          <h2>Audit history</h2>
          {history.isError ? (
            <ErrorState />
          ) : (
            history.data?.rows.map((item) => (
              <article className="timeline-item" key={item.id}>
                <StatusBadge value={item.action} />
                <time>{String(item.created_at)}</time>
                <details>
                  <summary>Change details</summary>
                  <pre>{JSON.stringify(item, null, 2)}</pre>
                </details>
              </article>
            ))
          )}
        </section>
      )}
      {form && (
        <RecordForm
          module={form}
          record={form.key === module.key ? row : undefined}
          defaults={{
            asset_id: module.key === 'assets' ? row.id : (row.asset_id ?? ''),
            request_id: module.key === 'maintenance_requests' ? row.id : '',
            work_order_id: module.key === 'work_orders' ? row.id : '',
            kind: form.key === 'inventory_transactions' ? 'Issue' : 'assignment',
          }}
          busy={busy}
          onClose={() => setForm(null)}
          onSubmit={async (values) => {
            if (
              [
                'asset_assignments',
                'asset_movements',
                'asset_disposals',
                'inventory_transactions',
              ].includes(form.key) ||
              ['Closed', 'Cancelled'].includes(String(values.status))
            )
              setPending(values);
            else await commit(values);
          }}
        />
      )}
      {approve && (
        <ConfirmDialog
          title="Approve asset disposal?"
          message="This approval changes the asset lifecycle status and retains its history."
          busy={busy}
          onClose={() => setApprove(false)}
          onConfirm={async () => {
            setBusy(true);
            try {
              await rpc('approve_disposal', { p_id: row.id });
              void qc.invalidateQueries();
              setApprove(false);
              toast.success('Disposal approved');
            } catch (e) {
              toast.error(friendlyError(e));
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
      {pending && (
        <ConfirmDialog
          title="Confirm workflow action"
          message="This action changes operational records and creates an audit entry."
          busy={busy}
          onClose={() => setPending(null)}
          onConfirm={() => void commit(pending)}
        />
      )}
    </>
  );
}
export type DetailRow = Row;
