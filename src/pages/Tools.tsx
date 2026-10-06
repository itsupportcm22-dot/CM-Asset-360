import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { modules, byKey, masterKeys } from '../lib/modules';
import { list } from '../services/data';
import { PageHeader, ErrorState, LoadingSkeleton } from '../components/ui';
import { QRLabel } from '../components/QRLabel';
import { exportRows } from './Records';
import { can, friendlyError } from '../lib/permissions';
import { useAuth } from '../app/auth';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
export function Reports() {
  const { grants } = useAuth();
  const available = modules.filter(
    (m) =>
      can(grants, m.key, 'export') && !masterKeys.includes(m.key) && m.group !== 'Administration',
  );
  const [key, setKey] = useState(available[0]?.key ?? ''),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [search, setSearch] = useState(''),
    [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ['report', key, from, to, search],
    enabled: !!key,
    queryFn: () => list(key, { from, to, search, size: 100 }),
  });
  return (
    <>
      <PageHeader
        title="Report center"
        description="Filter, review, and export your operational records."
      />
      <section className="panel padded">
        <div className="filters">
          <label>
            Report
            <select value={key} onChange={(e) => setKey(e.target.value)}>
              {available.map((m) => (
                <option value={m.key} key={m.key}>
                  {m.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Created from
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            Created through
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label>
            Search
            <input value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <button
            className="primary"
            disabled={!key || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await exportRows(byKey[key], { from, to, search });
              } catch (e) {
                toast.error(friendlyError(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Export filtered Excel
          </button>
        </div>
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState />
        ) : (
          <>
            <p>{query.data?.count ?? 0} matching records · Preview limited to 100 rows</p>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    {byKey[key]?.columns.map((c) => (
                      <th key={c}>{c.replaceAll('_', ' ')}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {query.data?.rows.map((r) => (
                    <tr key={r.id}>
                      {byKey[key].columns.map((c) => (
                        <td key={c}>{String(r[c] ?? '—')}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </>
  );
}
export function Labels() {
  const [search, setSearch] = useState(''),
    [selected, setSelected] = useState<string[]>([]);
  const query = useQuery({
    queryKey: ['qr', search],
    queryFn: () => list('assets', { search, size: 100 }),
  });
  return (
    <>
      <PageHeader
        title="Asset labels"
        description="Select assets to print labels. Each QR opens the protected asset record."
      >
        <button onClick={() => window.print()}>Print selected labels</button>
      </PageHeader>
      <section className="panel padded no-print">
        <label>
          Find assets
          <input value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <p>Showing up to 100 matching assets. Narrow your search for additional records.</p>
        <button onClick={() => setSelected(query.data?.rows.map((r) => r.id) ?? [])}>
          Select visible
        </button>
        <button onClick={() => setSelected([])}>Clear selection</button>
        {query.isError && <ErrorState />}
        {query.data?.rows.map((r) => (
          <label className="check-row" key={r.id}>
            <input
              type="checkbox"
              checked={selected.includes(r.id)}
              onChange={() =>
                setSelected(
                  selected.includes(r.id)
                    ? selected.filter((id) => id !== r.id)
                    : [...selected, r.id],
                )
              }
            />
            {r.code} · {r.name}
          </label>
        ))}
      </section>
      <div className="label-grid">
        {query.data?.rows
          .filter((r) => selected.includes(r.id))
          .map((r) => (
            <QRLabel key={r.id} asset={r} />
          ))}
      </div>
    </>
  );
}
export function MasterData() {
  const { grants } = useAuth();
  return (
    <>
      <PageHeader
        title="Master data"
        description="Maintain the shared vocabulary and structure of your organization."
      />
      <div className="module-grid">
        {masterKeys
          .filter((k) => can(grants, k, 'view'))
          .map((k) => (
            <Link className="panel padded" to={byKey[k].path} key={k}>
              <h2>{byKey[k].title}</h2>
              <p className="muted">Manage records →</p>
            </Link>
          ))}
      </div>
    </>
  );
}
