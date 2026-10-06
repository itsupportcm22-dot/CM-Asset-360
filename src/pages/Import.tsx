import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { PageHeader } from '../components/ui';
import { byKey } from '../lib/modules';
import { schemaFor } from '../lib/validation';
import { save } from '../services/data';
import { friendlyError, can } from '../lib/permissions';
import { useAuth } from '../app/auth';
import type { Value } from '../types/domain';
type ImportRow = { index: number; values: Record<string, Value>; errors: string[] };
export default function Import() {
  const { grants } = useAuth(),
    qc = useQueryClient();
  const [rows, setRows] = useState<Record<string, Value>[]>([]),
    [mapping, setMapping] = useState<Record<string, string>>({}),
    [validated, setValidated] = useState<ImportRow[]>([]),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState(''),
    [previewPage, setPreviewPage] = useState(0);
  const fields = byKey.assets.fields.filter((f) => !f.readonly);
  const headers = Object.keys(rows[0] ?? {});
  async function upload(file: File) {
    if (file.size > 10 * 1024 * 1024) {
      toast.error('File must be smaller than 10 MB');
      return;
    }
    setBusy(true);
    try {
      const XLSX = await import('xlsx');
      const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
      const values = XLSX.utils.sheet_to_json<Record<string, Value>>(
        workbook.Sheets[workbook.SheetNames[0]],
        { defval: '', raw: false },
      );
      if (values.length > 5000) throw new Error('Import at most 5,000 rows per file.');
      setRows(values);
      setMapping(
        Object.fromEntries(
          fields.map((f) => [
            f.key,
            Object.keys(values[0] ?? {}).find(
              (k) => k.toLowerCase() === f.key || k.toLowerCase() === f.label.toLowerCase(),
            ) ?? '',
          ]),
        ),
      );
      setValidated([]);
      setResult('');
      setPreviewPage(0);
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }
  function validate() {
    setPreviewPage(0);
    const seen = new Set<string>();
    setValidated(
      rows.map((row, index) => {
        const values: Record<string, Value> = Object.fromEntries(
          fields.map((f) => [
            f.key,
            mapping[f.key] ? (row[mapping[f.key]] ?? '') : f.key === 'status' ? 'received' : '',
          ]),
        );
        const parsed = schemaFor(byKey.assets).safeParse(values);
        const errors = parsed.success
          ? []
          : parsed.error.issues.map((i) => i.path.join('.') + ': ' + i.message);
        if (values.code && seen.has(String(values.code)))
          errors.push('Duplicate asset code in this file');
        seen.add(String(values.code));
        return {
          index: index + 2,
          values: parsed.success ? (parsed.data as Record<string, Value>) : values,
          errors,
        };
      }),
    );
  }
  async function run() {
    setBusy(true);
    let success = 0,
      failed = 0;
    const next = [...validated];
    for (const row of next.filter((r) => !r.errors.length)) {
      try {
        await save('assets', row.values);
        success++;
        row.errors = ['Imported successfully'];
      } catch (e) {
        failed++;
        row.errors = [friendlyError(e)];
      }
    }
    setValidated(next);
    setResult(
      `${success} imported · ${failed} failed · ${next.length - success - failed} skipped. Review row results below.`,
    );
    void qc.invalidateQueries();
    setBusy(false);
  }
  return (
    <>
      <PageHeader
        title="Import assets"
        description="Upload → Map columns → Validate → Import valid rows"
      >
        <button
          onClick={async () => {
            const XLSX = await import('xlsx');
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(
              wb,
              XLSX.utils.json_to_sheet([
                {
                  code: 'AST-EXAMPLE-001',
                  name: 'Example laptop',
                  status: 'received',
                  serial_number: 'SN-001',
                  purchase_date: '2026-01-01',
                  purchase_price: 35000,
                },
              ]),
              'Assets',
            );
            XLSX.writeFile(wb, 'asset-import-template.xlsx');
          }}
        >
          Download template
        </button>
      </PageHeader>
      <section className="panel padded">
        <label>
          1. Upload workbook or CSV
          <input
            disabled={busy}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(e) => {
              if (e.target.files?.[0]) void upload(e.target.files[0]);
            }}
          />
        </label>
        <p className="muted">
          Dates: YYYY-MM-DD. Relationship fields require existing record UUIDs. The first worksheet
          is imported. Maximum 5,000 rows / 10 MB.
        </p>
        {rows.length > 0 && (
          <>
            <h2>2. Map columns</h2>
            <div className="form-grid">
              {fields.map((f) => (
                <label key={f.key}>
                  {f.label}
                  {f.required ? ' *' : ''}
                  <select
                    value={mapping[f.key] ?? ''}
                    onChange={(e) => {
                      setMapping({ ...mapping, [f.key]: e.target.value });
                      setValidated([]);
                    }}
                  >
                    <option value="">Skip / default</option>
                    {headers.map((h) => (
                      <option key={h}>{h}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <div className="form-actions">
              <button
                disabled={!validated.length || busy}
                onClick={async () => {
                  try {
                    const XLSX = await import('xlsx');
                    const wb = XLSX.utils.book_new();
                    XLSX.utils.book_append_sheet(
                      wb,
                      XLSX.utils.json_to_sheet(
                        validated.map((row) => ({
                          row: row.index,
                          asset_code: row.values.code,
                          asset_name: row.values.name,
                          result: row.errors.join('; ') || 'Valid',
                        })),
                      ),
                      'Validation results',
                    );
                    XLSX.writeFile(wb, 'asset-import-results.xlsx');
                  } catch (e) {
                    toast.error(friendlyError(e));
                  }
                }}
              >
                Download all row results
              </button>
              <button onClick={validate} disabled={busy}>
                Validate {rows.length} rows
              </button>
              <button
                className="primary"
                onClick={() => void run()}
                disabled={
                  busy ||
                  !validated.some((r) => !r.errors.length) ||
                  !can(grants, 'assets', 'create')
                }
              >
                {busy ? 'Importing…' : 'Import valid rows'}
              </button>
            </div>
            <p role="status">{result}</p>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Asset</th>
                    <th>Validation / result</th>
                  </tr>
                </thead>
                <tbody>
                  {(validated.length
                    ? validated
                    : rows.map((values, i) => ({ index: i + 2, values, errors: ['Not validated'] }))
                  )
                    .slice(previewPage * 50, (previewPage + 1) * 50)
                    .map((r) => (
                      <tr key={r.index}>
                        <td>{r.index}</td>
                        <td>{String(r.values.name ?? Object.values(r.values)[0])}</td>
                        <td>{r.errors.join('; ') || 'Valid'}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <div className="pagination">
              <span>
                Page {previewPage + 1} of {Math.ceil(rows.length / 50)}
              </span>
              <div className="actions">
                <button
                  disabled={previewPage === 0}
                  onClick={() => setPreviewPage(previewPage - 1)}
                >
                  Previous rows
                </button>
                <button
                  disabled={(previewPage + 1) * 50 >= rows.length}
                  onClick={() => setPreviewPage(previewPage + 1)}
                >
                  Next rows
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </>
  );
}
