import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Upload, Download, Sparkles, FileSpreadsheet } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader, EmptyState, StatusBadge } from '../components/ui';
import { byKey } from '../lib/modules';
import { schemaFor } from '../lib/validation';
import { all, save } from '../services/data';
import { friendlyError, can } from '../lib/permissions';
import { useAuth } from '../app/auth';
import type { Row, Value } from '../types/domain';
import { fieldLabel, localizeExportRows, storedOption } from '../lib/locale';
import {
  IMPORTABLE_MODULES,
  MODULE_IMPORT_HINTS,
  buildSmartMapping,
  buildTemplateSheets,
  isImportableModule,
  normalizeBooleanInput,
  normalizeDateInput,
  normalizeNumberInput,
  resolveRefId,
  type ImportableModuleKey,
} from '../lib/import-config';

type ImportRow = {
  index: number;
  label: string;
  values: Record<string, Value | undefined>;
  errors: string[];
  note?: string;
  pendingSoftwareName?: string;
  state: 'pending' | 'valid' | 'invalid' | 'imported' | 'failed';
  message?: string;
};

type PreviewFilter = 'all' | 'valid' | 'invalid';

function buildRowLabel(
  moduleKey: ImportableModuleKey,
  rawByField: Record<string, string>,
  fallback: Value,
): string {
  if (rawByField.name) return rawByField.name;
  if (moduleKey === 'software_installations') {
    const parts = [rawByField.software_id, rawByField.asset_id].filter(Boolean);
    if (parts.length) return parts.join(' → ');
  }
  if (moduleKey === 'license_allocations') {
    const target = rawByField.employee_id || rawByField.asset_id;
    const parts = [rawByField.license_id, target].filter(Boolean);
    if (parts.length) return parts.join(' → ');
  }
  if (rawByField.code) return rawByField.code;
  return String(fallback ?? '—') || '—';
}

export default function Import() {
  const { grants } = useAuth();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const allowedModules = useMemo(
    () => IMPORTABLE_MODULES.filter((k) => can(grants, k, 'create')),
    [grants],
  );

  const requestedParam = searchParams.get('module');
  const initialModule: ImportableModuleKey =
    requestedParam &&
    isImportableModule(requestedParam) &&
    allowedModules.includes(requestedParam)
      ? requestedParam
      : (allowedModules[0] ?? 'assets');

  const [moduleKey, setModuleKey] = useState<ImportableModuleKey>(initialModule);
  const [autoCreateSoftware, setAutoCreateSoftware] = useState(true);
  const [rows, setRows] = useState<Record<string, Value>[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [validated, setValidated] = useState<ImportRow[]>([]);
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('all');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [result, setResult] = useState('');
  const [previewPage, setPreviewPage] = useState(0);
  const [dragging, setDragging] = useState(false);

  // Sync if user navigates via query param (e.g. from Software or Licenses page shortcut).
  useEffect(() => {
    if (
      requestedParam &&
      isImportableModule(requestedParam) &&
      allowedModules.includes(requestedParam) &&
      requestedParam !== moduleKey
    ) {
      setModuleKey(requestedParam);
      setRows([]);
      setValidated([]);
      setResult('');
      setProgress({ done: 0, total: 0 });
      setPreviewPage(0);
      setPreviewFilter('all');
    }
  }, [requestedParam, allowedModules, moduleKey]);

  const newSoftwareCount = useMemo(() => {
    const names = new Set<string>();
    for (const r of validated) {
      if (r.state === 'valid' && r.pendingSoftwareName) {
        names.add(r.pendingSoftwareName.trim().toLowerCase());
      }
    }
    return names.size;
  }, [validated]);

  const previewRows: ImportRow[] = useMemo(() => {
    const base: ImportRow[] = validated.length
      ? validated
      : rows.map((values, i) => ({
          index: i + 2,
          label: String(values[mapping.name] ?? Object.values(values)[0] ?? '—'),
          values,
          errors: ['ยังไม่ตรวจสอบ'],
          state: 'pending' as const,
        }));
    if (previewFilter === 'valid') {
      return base.filter((r) => r.state === 'valid' || r.state === 'imported');
    }
    if (previewFilter === 'invalid') {
      return base.filter((r) => r.state === 'invalid' || r.state === 'failed');
    }
    return base;
  }, [validated, rows, mapping.name, previewFilter]);

  if (!allowedModules.length) {
    return <EmptyState text="คุณไม่มีสิทธิ์นำเข้าข้อมูลเข้าสู่ระบบ" />;
  }

  const activeModule = byKey[moduleKey];
  const fields = activeModule.fields.filter((f) => !f.readonly);
  const headers = Object.keys(rows[0] ?? {});
  const supportsAutoSoftware =
    (moduleKey === 'software_licenses' || moduleKey === 'software_installations') &&
    can(grants, 'software', 'create');

  function selectModule(nextKey: ImportableModuleKey) {
    setModuleKey(nextKey);
    setRows([]);
    setValidated([]);
    setResult('');
    setProgress({ done: 0, total: 0 });
    setPreviewPage(0);
    setPreviewFilter('all');
    setSearchParams(nextKey === 'assets' ? {} : { module: nextKey }, { replace: true });
  }

  async function downloadTemplate(targetKey: ImportableModuleKey) {
    try {
      const targetMod = byKey[targetKey];
      const targetFields = targetMod.fields.filter((f) => !f.readonly);
      const XLSX = await import('xlsx');
      const tpl = buildTemplateSheets(targetKey, targetMod.title, targetFields);
      const wb = XLSX.utils.book_new();

      const dataSheet = XLSX.utils.json_to_sheet(tpl.dataRows);
      dataSheet['!cols'] = tpl.dataColWidths;
      XLSX.utils.book_append_sheet(wb, dataSheet, tpl.dataSheetName);

      const guideSheet = XLSX.utils.json_to_sheet(tpl.guideRows);
      guideSheet['!cols'] = tpl.guideColWidths;
      XLSX.utils.book_append_sheet(wb, guideSheet, tpl.guideSheetName);

      XLSX.writeFile(wb, `${targetKey}-import-template.xlsx`);
      toast.success(`ดาวน์โหลดเทมเพลต ${targetMod.title} แล้ว (มีชีตคำแนะนำแนบให้ด้วย)`);
    } catch (e) {
      toast.error(friendlyError(e));
    }
  }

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
        dateNF: 'yyyy-mm-dd',
      });
      const values = XLSX.utils.sheet_to_json<Record<string, Value>>(
        workbook.Sheets[workbook.SheetNames[0]],
        { defval: '', raw: false, dateNF: 'yyyy-mm-dd' },
      );
      if (!values.length) {
        toast.warning('ไฟล์นี้ไม่มีแถวข้อมูลสำหรับนำเข้า');
        setRows([]);
        setValidated([]);
        return;
      }
      if (values.length > 5000) throw new Error('นำเข้าได้สูงสุด 5,000 แถวต่อไฟล์');
      const fileHeaders = Object.keys(values[0] ?? {});
      setRows(values);
      setMapping(buildSmartMapping(fileHeaders, fields));
      setValidated([]);
      setResult('');
      setProgress({ done: 0, total: 0 });
      setPreviewPage(0);
      setPreviewFilter('all');
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  async function validate() {
    setBusy(true);
    setPreviewPage(0);
    setPreviewFilter('all');
    try {
      // Pre-load all master lookup tables so Excel can contain names, codes, hostnames, emails, or UUIDs.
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

      const seenCodes = new Set<string>();
      const schema = schemaFor(activeModule);
      setValidated(
        rows.map((row, index) => {
          const refErrors: string[] = [];
          const values: Record<string, Value> = {};
          const rawByField: Record<string, string> = {};
          let pendingSoftwareName: string | undefined;
          let note: string | undefined;

          for (const f of fields) {
            const rawVal = mapping[f.key]
              ? (row[mapping[f.key]] ?? '')
              : f.key === 'status' && moduleKey === 'assets'
                ? 'received'
                : '';
            const rawStr = String(rawVal ?? '').trim();
            rawByField[f.key] = rawStr;

            if (f.ref) {
              const resolved = resolveRefId(rawVal, lookupByRef[f.ref] ?? []);
              if (resolved === null) {
                if (f.ref === 'software' && supportsAutoSoftware && autoCreateSoftware && rawStr) {
                  pendingSoftwareName = rawStr;
                  values[f.key] = `__auto__:${rawStr}`;
                  note = `จะสร้างซอฟต์แวร์ใหม่ "${rawStr}" อัตโนมัติ`;
                } else {
                  refErrors.push(`ไม่พบ${f.label} "${rawStr}" ในระบบ`);
                  values[f.key] = '';
                }
              } else {
                values[f.key] = resolved;
              }
            } else if (f.type === 'date') {
              values[f.key] = normalizeDateInput(rawVal);
            } else if (f.type === 'number') {
              values[f.key] = normalizeNumberInput(rawVal);
            } else if (f.type === 'boolean') {
              values[f.key] = normalizeBooleanInput(rawVal);
            } else {
              values[f.key] = storedOption(rawStr, f.options);
            }
          }

          const parsed = schema.safeParse(values);
          const schemaErrors = parsed.success
            ? []
            : parsed.error.issues.map(
                (i) => fieldLabel(String(i.path[0]), fields) + ': ' + i.message,
              );
          const errors = [...refErrors, ...schemaErrors];
          if (values.code && seenCodes.has(String(values.code))) errors.push('รหัสซ้ำในไฟล์นี้');
          if (values.code) seenCodes.add(String(values.code));

          return {
            index: index + 2,
            label: buildRowLabel(moduleKey, rawByField, Object.values(row)[0] ?? ''),
            values: parsed.success ? (parsed.data as Record<string, Value>) : values,
            errors,
            note,
            pendingSoftwareName,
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
    let createdSoftwareCount = 0;
    const validTargets = validated.filter((r) => r.state === 'valid');
    setProgress({ done: 0, total: validTargets.length });

    // Cache newly created software rows by lowercase name so duplicate names share one software ID.
    const createdSoftwareIds = new Map<string, string>();
    const next = validated.map((r) => ({ ...r }));
    let processed = 0;

    for (const row of next.filter((r) => r.state === 'valid')) {
      try {
        const payload: Record<string, Value | undefined> = { ...row.values };
        if (row.pendingSoftwareName) {
          const swKey = row.pendingSoftwareName.trim().toLowerCase();
          let swId = createdSoftwareIds.get(swKey);
          if (!swId) {
            const createdSw = await save('software', { name: row.pendingSoftwareName.trim() });
            swId = createdSw.id;
            createdSoftwareIds.set(swKey, swId);
            createdSoftwareCount++;
          }
          payload.software_id = swId;
        }
        await save(moduleKey, payload);
        success++;
        row.state = 'imported';
        row.message = row.pendingSoftwareName
          ? `นำเข้าสำเร็จ (เชื่อมซอฟต์แวร์ "${row.pendingSoftwareName}")`
          : 'นำเข้าสำเร็จ';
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
    const swNote = createdSoftwareCount ? ` · สร้างซอฟต์แวร์ใหม่อัตโนมัติ ${createdSoftwareCount} รายการ` : '';
    setResult(
      `นำเข้าสำเร็จ ${success} แถว · ไม่สำเร็จ ${failed} แถว · ข้าม ${next.length - success - failed} แถว${swNote} — ตรวจสอบผลแต่ละแถวด้านล่าง`,
    );
    void qc.invalidateQueries();
    setBusy(false);
  }

  const validCount = validated.filter((r) => r.state === 'valid').length;
  const invalidCount = validated.filter((r) => r.state === 'invalid' || r.state === 'failed').length;
  const importedCount = validated.filter((r) => r.state === 'imported').length;

  const totalPages = Math.max(1, Math.ceil(previewRows.length / 50));

  return (
    <>
      <PageHeader
        title="นำเข้าข้อมูลจาก Excel / CSV"
        description="ดาวน์โหลดเทมเพลตพร้อมคำแนะนำ → กรอกข้อมูลทีละจำนวนมาก → ตรวจสอบและนำเข้าอัตโนมัติ"
        breadcrumbs={[{ label: 'จัดการข้อมูล' }, { label: 'นำเข้าข้อมูล (Excel)' }]}
      >
        <button type="button" onClick={() => void downloadTemplate(moduleKey)} disabled={busy}>
          <Download size={16} />
          ดาวน์โหลดเทมเพลต ({activeModule.title})
        </button>
      </PageHeader>
      <section className="panel padded">
        <div className="filters import-module-bar">
          <label style={{ maxWidth: 340 }}>
            <span>เลือกประเภทข้อมูลที่จะนำเข้า</span>
            <select
              value={moduleKey}
              disabled={busy}
              onChange={(e) => selectModule(e.target.value as ImportableModuleKey)}
            >
              {allowedModules.map((k) => (
                <option key={k} value={k}>
                  {byKey[k].title}
                </option>
              ))}
            </select>
          </label>
          {(allowedModules.includes('software') || allowedModules.includes('software_licenses')) && (
            <div className="actions" style={{ alignSelf: 'flex-end', flexWrap: 'wrap' }}>
              {allowedModules.includes('software') && (
                <button
                  type="button"
                  disabled={busy}
                  className={moduleKey === 'software' ? 'primary' : undefined}
                  onClick={() => selectModule('software')}
                >
                  <FileSpreadsheet size={15} />
                  ซอฟต์แวร์
                </button>
              )}
              {allowedModules.includes('software_licenses') && (
                <button
                  type="button"
                  disabled={busy}
                  className={moduleKey === 'software_licenses' ? 'primary' : undefined}
                  onClick={() => selectModule('software_licenses')}
                >
                  <FileSpreadsheet size={15} />
                  ไลเซนส์ (สิทธิ์ใช้งาน)
                </button>
              )}
              {allowedModules.includes('software_installations') && (
                <button
                  type="button"
                  disabled={busy}
                  className={moduleKey === 'software_installations' ? 'primary' : undefined}
                  onClick={() => selectModule('software_installations')}
                >
                  การติดตั้งซอฟต์แวร์
                </button>
              )}
              {allowedModules.includes('license_allocations') && (
                <button
                  type="button"
                  disabled={busy}
                  className={moduleKey === 'license_allocations' ? 'primary' : undefined}
                  onClick={() => selectModule('license_allocations')}
                >
                  การจัดสรรสิทธิ์
                </button>
              )}
            </div>
          )}
        </div>

        {MODULE_IMPORT_HINTS[moduleKey] && (
          <p className="muted" style={{ marginTop: 8, marginBottom: 12 }}>
            {MODULE_IMPORT_HINTS[moduleKey]}
          </p>
        )}

        {supportsAutoSoftware && (
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              marginBottom: 14,
              cursor: 'pointer',
              fontSize: '0.9rem',
            }}
          >
            <input
              type="checkbox"
              checked={autoCreateSoftware}
              disabled={busy}
              onChange={(e) => {
                setAutoCreateSoftware(e.target.checked);
                setValidated([]);
              }}
            />
            <Sparkles size={15} />
            <span>สร้างรายการซอฟต์แวร์ให้อัตโนมัติหากชื่อซอฟต์แวร์ในไฟล์ยังไม่มีในระบบ</span>
          </label>
        )}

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
          <span>1. อัปโหลดไฟล์ Excel (.xlsx, .xls) หรือ CSV สำหรับ &ldquo;{activeModule.title}&rdquo;</span>
          <small className="muted">
            รองรับหัวคอลัมน์ภาษาไทย/อังกฤษ และใส่ชื่อหรือรหัสของซอฟต์แวร์ ไลเซนส์ ทรัพย์สิน พนักงาน แผนก ผู้ขายได้โดยตรง (ไม่ต้องใช้ UUID)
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
          รองรับวันที่รูปแบบ YYYY-MM-DD หรือ DD/MM/YYYY (ทั้ง ค.ศ. และ พ.ศ.) · ตัวเลขมีเครื่องหมายจุลภาคได้ · นำเข้าแผ่นงานแรก สูงสุด 5,000 แถว / 10 MB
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
                            code: row.values.code ?? row.values.license_reference ?? '',
                            name: row.label,
                            result:
                              row.message ??
                              (row.errors.join('; ') || row.note || 'ข้อมูลถูกต้อง'),
                          })),
                          [
                            { key: 'row', label: 'แถว' },
                            { key: 'code', label: 'รหัส / อ้างอิง' },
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
              <div
                className="progress-track"
                role="progressbar"
                aria-valuenow={progress.done}
                aria-valuemax={progress.total}
              >
                <div
                  className="progress-fill"
                  style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
                />
              </div>
            )}
            {result && <p role="status">{result}</p>}

            {validated.length > 0 && (
              <div className="actions" style={{ marginTop: 12, marginBottom: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={previewFilter === 'all' ? 'primary' : undefined}
                  onClick={() => {
                    setPreviewFilter('all');
                    setPreviewPage(0);
                  }}
                >
                  ทั้งหมด ({validated.length})
                </button>
                <button
                  type="button"
                  className={previewFilter === 'valid' ? 'primary' : undefined}
                  onClick={() => {
                    setPreviewFilter('valid');
                    setPreviewPage(0);
                  }}
                >
                  พร้อมนำเข้า / สำเร็จ ({validCount + importedCount})
                </button>
                <button
                  type="button"
                  className={previewFilter === 'invalid' ? 'primary' : undefined}
                  onClick={() => {
                    setPreviewFilter('invalid');
                    setPreviewPage(0);
                  }}
                >
                  ต้องแก้ไข / ไม่สำเร็จ ({invalidCount})
                </button>
                {newSoftwareCount > 0 && (
                  <span className="muted" style={{ alignSelf: 'center', fontSize: '0.85rem' }}>
                    จะสร้างซอฟต์แวร์ใหม่อัตโนมัติ {newSoftwareCount} รายการ
                  </span>
                )}
              </div>
            )}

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
                  {previewRows
                    .slice(previewPage * 50, (previewPage + 1) * 50)
                    .map((r) => (
                      <tr key={r.index}>
                        <td>{r.index}</td>
                        <td>{r.label}</td>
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
                        <td>{r.message ?? (r.errors.join('; ') || r.note || 'ข้อมูลถูกต้อง')}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <div className="pagination">
              <span>
                หน้า {previewPage + 1} จาก {totalPages}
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
                  disabled={(previewPage + 1) * 50 >= previewRows.length}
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
