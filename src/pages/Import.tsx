import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Upload, Download } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader, EmptyState, StatusBadge } from '../components/ui';
import { byKey } from '../lib/modules';
import { schemaFor } from '../lib/validation';
import { all, save } from '../services/data';
import { friendlyError, can } from '../lib/permissions';
import { useAuth } from '../app/auth';
import type { Row, Value } from '../types/domain';
import { fieldLabel, localizeExportRows, storedOption } from '../lib/locale';

type ImportRow = {
  index: number;
  values: Record<string, Value>;
  errors: string[];
  state: 'pending' | 'valid' | 'invalid' | 'imported' | 'failed';
  message?: string;
};

const importableModules = [
  'assets',
  'spare_parts',
  'employees',
  'vendors',
  'locations',
  'pm_plans',
] as const;

const templateExamples: Record<string, Record<string, Value>> = {
  assets: {
    code: 'AST-EXAMPLE-001',
    name: 'โน้ตบุ๊กตัวอย่าง',
    status: 'received',
    serial_number: 'SN-001',
    purchase_date: '2026-01-01',
    purchase_price: 35000,
    category_id: 'คอมพิวเตอร์',
    department_id: 'เทคโนโลยีสารสนเทศ',
  },
  spare_parts: {
    code: 'SP-EXAMPLE-001',
    name: 'สายพานสำรองตัวอย่าง',
    minimum_quantity: 5,
    reorder_quantity: 10,
    average_cost: 450,
  },
  employees: {
    code: 'EMP-100',
    name: 'สมชาย ตัวอย่าง',
    email: 'somchai@example.com',
    department_id: 'ผลิต',
  },
  vendors: {
    code: 'VEN-100',
    name: 'บริษัท ตัวอย่าง ซัพพลาย จำกัด',
    contact_person: 'คุณมานะ',
    phone: '02-555-0199',
    email: 'sales@example.com',
  },
  locations: {
    code: 'LOC-100',
    name: 'ห้องเย็น 2',
    floor: '1',
    kind: 'Room',
  },
  pm_plans: {
    name: 'ตรวจเช็กระบบปรับอากาศห้องเซิร์ฟเวอร์',
    asset_id: 'AST-000001',
    maintenance_type: 'Preventive',
    checklist: 'ตรวจความสะอาดฟิลเตอร์\nเช็กอุณหภูมิและความชื้น',
    recurrence: 'monthly',
    next_maintenance: '2026-12-15',
    active: true,
  },
};

function resolveRefId(raw: Value, candidates: Row[]): string | null {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const lower = text.toLowerCase();
  // Match exact UUID/ID, exact code, exact name, or "CODE · NAME" format from our Excel exports.
  const exact = candidates.find(
    (c) =>
      c.id.toLowerCase() === lower ||
      (c.code && String(c.code).trim().toLowerCase() === lower) ||
      (c.name && String(c.name).trim().toLowerCase() === lower) ||
      (c.code && c.name && `${c.code} · ${c.name}`.toLowerCase() === lower),
  );
  return exact ? exact.id : null;
}

export default function Import() {
  const { grants } = useAuth();
  const qc = useQueryClient();
  const allowedModules = importableModules.filter((k) => can(grants, k, 'create'));
  const [moduleKey, setModuleKey] = useState<(typeof importableModules)[number]>(
    () => allowedModules[0] ?? 'assets',
  );
  const [rows, setRows] = useState<Record<string, Value>[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [validated, setValidated] = useState<ImportRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [result, setResult] = useState('');
  const [previewPage, setPreviewPage] = useState(0);
  const [dragging, setDragging] = useState(false);

  if (!allowedModules.length) {
    return <EmptyState text="คุณไม่มีสิทธิ์นำเข้าข้อมูลเข้าสู่ระบบ" />;
  }

  const activeModule = byKey[moduleKey];
  const fields = activeModule.fields.filter((f) => !f.readonly);
  const headers = Object.keys(rows[0] ?? {});

  async function upload(file: File) {
    if (file.size > 10 * 1024 * 1024) {
      toast.error('ไฟล์ต้องมีขนาดไม่เกิน 10 MB');
      return;
    }
    setBusy(true);
    try {
      const XLSX = await import('xlsx');
      const csv = file.name.toLowerCase().endsWith('.csv');
      const workbook = XLSX.read(csv ? await file.text() : await file.arrayBuffer(), {
        type: csv ? 'string' : 'array',
        cellDates: false,
      });
      const values = XLSX.utils.sheet_to_json<Record<string, Value>>(
        workbook.Sheets[workbook.SheetNames[0]],
        { defval: '', raw: false },
      );
      if (!values.length) {
        toast.warning('ไฟล์นี้ไม่มีแถวข้อมูลสำหรับนำเข้า');
        setRows([]);
        setValidated([]);
        return;
      }
      if (values.length > 5000) throw new Error('นำเข้าได้สูงสุด 5,000 แถวต่อไฟล์');
      setRows(values);
      setMapping(
        Object.fromEntries(
          fields.map((f) => [
            f.key,
            Object.keys(values[0] ?? {}).find(
              (k) =>
                k.trim().toLowerCase() === f.key ||
                k.trim().toLowerCase() === f.label.toLowerCase(),
            ) ?? '',
          ]),
        ),
      );
      setValidated([]);
      setResult('');
      setProgress({ done: 0, total: 0 });
      setPreviewPage(0);
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  async function validate() {
    setBusy(true);
    setPreviewPage(0);
    try {
      // Pre-load all master lookup tables so Excel can contain human-readable Thai/English names OR codes OR UUIDs!
      const refFields = fields.filter((f) => f.ref);
      const uniqueRefs = [...new Set(refFields.map((f) => f.ref!))];
      const lookupByRef: Record<string, Row[]> = {};
      await Promise.all(
        uniqueRefs.map(async (ref) => {
          try {
            lookupByRef[ref] = await all(ref);
          } catch {
            lookupByRef[ref] = [];
          }
        }),
      );

      const seen = new Set<string>();
      const schema = schemaFor(activeModule);
      setValidated(
        rows.map((row, index) => {
          const refErrors: string[] = [];
          const values: Record<string, Value> = {};
          for (const f of fields) {
            const rawVal = mapping[f.key]
              ? (row[mapping[f.key]] ?? '')
              : f.key === 'status' && moduleKey === 'assets'
                ? 'received'
                : '';
            if (f.ref) {
              const resolved = resolveRefId(rawVal, lookupByRef[f.ref] ?? []);
              if (resolved === null) {
                refErrors.push(`ไม่พบ${f.label} "${String(rawVal)}" ในระบบ`);
                values[f.key] = '';
              } else {
                values[f.key] = resolved;
              }
            } else {
              values[f.key] = storedOption(rawVal, f.options);
            }
          }

          const parsed = schema.safeParse(values);
          const schemaErrors = parsed.success
            ? []
            : parsed.error.issues.map(
                (i) => fieldLabel(String(i.path[0]), fields) + ': ' + i.message,
              );
          const errors = [...refErrors, ...schemaErrors];
          if (values.code && seen.has(String(values.code))) errors.push('รหัสซ้ำในไฟล์นี้');
          if (values.code) seen.add(String(values.code));

          return {
            index: index + 2,
            values: parsed.success ? (parsed.data as Record<string, Value>) : values,
            errors,
            state: errors.length ? 'invalid' : 'valid',
          };
        }),
      );
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  async function run() {
    setBusy(true);
    let success = 0;
    let failed = 0;
    const validTargets = validated.filter((r) => r.state === 'valid');
    setProgress({ done: 0, total: validTargets.length });

    const next = validated.map((r) => ({ ...r }));
    let processed = 0;
    for (const row of next.filter((r) => r.state === 'valid')) {
      try {
        await save(moduleKey, row.values);
        success++;
        row.state = 'imported';
        row.message = 'นำเข้าสำเร็จ';
      } catch (e) {
        failed++;
        row.state = 'failed';
        row.message = friendlyError(e);
      }
      processed++;
      if (processed % 5 === 0 || processed === validTargets.length) {
        setProgress({ done: processed, total: validTargets.length });
      }
    }
    setValidated(next);
    setResult(
      `นำเข้าสำเร็จ ${success} แถว · ไม่สำเร็จ ${failed} แถว · ข้าม ${next.length - success - failed} แถว ตรวจสอบผลแต่ละแถวด้านล่าง`,
    );
    void qc.invalidateQueries();
    setBusy(false);
  }

  const validCount = validated.filter((r) => r.state === 'valid').length;

  return (
    <>
      <PageHeader
        title="นำเข้าข้อมูลจาก Excel / CSV"
        description="อัปโหลด → จับคู่คอลัมน์ → ระบบจับคู่ชื่อหมวดหมู่/แผนก/สถานที่ให้อัตโนมัติ → นำเข้า"
        breadcrumbs={[{ label: 'จัดการทรัพย์สิน' }, { label: 'นำเข้าข้อมูล' }]}
      >
        <button
          type="button"
          onClick={async () => {
            const XLSX = await import('xlsx');
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(
              wb,
              XLSX.utils.json_to_sheet(
                localizeExportRows([templateExamples[moduleKey] ?? {}], fields, moduleKey),
              ),
              activeModule.title,
            );
            XLSX.writeFile(wb, `${moduleKey}-import-template.xlsx`);
          }}
        >
          <Download size={16} />
          ดาวน์โหลดไฟล์ตัวอย่าง ({activeModule.title})
        </button>
      </PageHeader>
      <section className="panel padded">
        <div className="filters import-module-bar">
          <label style={{ maxWidth: 320 }}>
            <span>เลือกประเภทข้อมูลที่จะนำเข้า</span>
            <select
              value={moduleKey}
              disabled={busy}
              onChange={(e) => {
                setModuleKey(e.target.value as (typeof importableModules)[number]);
                setRows([]);
                setValidated([]);
                setResult('');
                setProgress({ done: 0, total: 0 });
              }}
            >
              {allowedModules.map((k) => (
                <option key={k} value={k}>
                  {byKey[k].title}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label
          className={'dropzone' + (dragging ? ' dragging' : '')}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (!busy && e.dataTransfer.files[0]) void upload(e.dataTransfer.files[0]);
          }}
        >
          <Upload size={20} />
          <span>1. อัปโหลดไฟล์ Excel (.xlsx, .xls) หรือ CSV</span>
          <small className="muted">
            รองรับหัวคอลัมน์ภาษาไทย/อังกฤษ และใส่ชื่อหรือรหัสของแผนก หมวดหมู่ สถานที่ ผู้ขายได้โดยตรง (ไม่ต้องใช้ UUID)
          </small>
          <input
            disabled={busy}
            type="file"
            aria-label="อัปโหลดไฟล์นำเข้า"
            className="sr-only"
            accept=".xlsx,.xls,.csv"
            onChange={(e) => {
              if (e.target.files?.[0]) void upload(e.target.files[0]);
              e.target.value = '';
            }}
          />
        </label>
        <p className="muted">
          วันที่ใช้รูปแบบ YYYY-MM-DD · นำเข้าแผ่นงานแรก สูงสุด 5,000 แถว / 10 MB
        </p>

        {rows.length > 0 && (
          <>
            <h2 style={{ marginTop: 20 }}>2. จับคู่คอลัมน์ ({rows.length} แถว)</h2>
            <div className="form-grid">
              {fields.map((f) => (
                <label key={f.key}>
                  {f.label}
                  {f.required ? <span className="required"> *</span> : ''}
                  <select
                    value={mapping[f.key] ?? ''}
                    onChange={(e) => {
                      setMapping({ ...mapping, [f.key]: e.target.value });
                      setValidated([]);
                    }}
                  >
                    <option value="">ข้าม / ใช้ค่าเริ่มต้น</option>
                    {headers.map((h) => (
                      <option key={h}>{h}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <div className="form-actions">
              <button
                type="button"
                disabled={!validated.length || busy}
                onClick={async () => {
                  try {
                    const XLSX = await import('xlsx');
                    const wb = XLSX.utils.book_new();
                    XLSX.utils.book_append_sheet(
                      wb,
                      XLSX.utils.json_to_sheet(
                        localizeExportRows(
                          validated.map((row) => ({
                            row: row.index,
                            code: row.values.code ?? '',
                            name: row.values.name ?? '',
                            result:
                              row.message ?? (row.errors.join('; ') || 'ข้อมูลถูกต้อง'),
                          })),
                          [
                            { key: 'row', label: 'แถว' },
                            { key: 'code', label: 'รหัส' },
                            { key: 'name', label: 'ชื่อรายการ' },
                            { key: 'result', label: 'ผลตรวจสอบ' },
                          ],
                        ),
                      ),
                      'ผลตรวจสอบ',
                    );
                    XLSX.writeFile(wb, `${moduleKey}-import-results.xlsx`);
                  } catch (e) {
                    toast.error(friendlyError(e));
                  }
                }}
              >
                ดาวน์โหลดผลทุกแถว
              </button>
              <button type="button" onClick={() => void validate()} disabled={busy}>
                ตรวจสอบ {rows.length} แถว
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => void run()}
                disabled={busy || validCount === 0 || !can(grants, moduleKey, 'create')}
              >
                {busy
                  ? progress.total
                    ? `กำลังนำเข้า (${progress.done}/${progress.total})…`
                    : 'กำลังตรวจสอบ…'
                  : 'นำเข้าแถวที่ถูกต้อง'}
              </button>
            </div>
            {progress.total > 0 && (
              <div className="progress-track" role="progressbar" aria-valuenow={progress.done} aria-valuemax={progress.total}>
                <div
                  className="progress-fill"
                  style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
                />
              </div>
            )}
            <p role="status">{result}</p>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>แถว</th>
                    <th>รายการ</th>
                    <th>สถานะ</th>
                    <th>รายละเอียด</th>
                  </tr>
                </thead>
                <tbody>
                  {(validated.length
                    ? validated
                    : rows.map((values, i) => ({
                        index: i + 2,
                        values,
                        errors: ['ยังไม่ตรวจสอบ'],
                        state: 'pending' as const,
                        message: undefined,
                      }))
                  )
                    .slice(previewPage * 50, (previewPage + 1) * 50)
                    .map((r) => (
                      <tr key={r.index}>
                        <td>{r.index}</td>
                        <td>{String(r.values.name ?? Object.values(r.values)[0] ?? '—')}</td>
                        <td>
                          <StatusBadge
                            value={
                              r.state === 'imported'
                                ? 'Import Done'
                                : r.state === 'valid'
                                  ? 'Import Ready'
                                  : r.state === 'invalid' || r.state === 'failed'
                                    ? 'Import Invalid'
                                    : 'Import Pending'
                            }
                          />
                        </td>
                        <td>{r.message ?? (r.errors.join('; ') || 'ข้อมูลถูกต้อง')}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <div className="pagination">
              <span>
                หน้า {previewPage + 1} จาก {Math.ceil(rows.length / 50)}
              </span>
              <div className="actions">
                <button
                  type="button"
                  disabled={previewPage === 0}
                  onClick={() => setPreviewPage(previewPage - 1)}
                >
                  แถวก่อนหน้า
                </button>
                <button
                  type="button"
                  disabled={(previewPage + 1) * 50 >= rows.length}
                  onClick={() => setPreviewPage(previewPage + 1)}
                >
                  แถวถัดไป
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </>
  );
}
