import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Upload,
  Download,
  Sparkles,
  FileSpreadsheet,
  Square,
  ChevronDown,
  ArrowRight,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader, EmptyState, StatusBadge, ConfirmDialog } from '../components/ui';
import { byKey } from '../lib/modules';
import { schemaFor } from '../lib/validation';
import { all, save, saveMany } from '../services/data';
import { invalidateModule } from '../services/query-cache';
import { friendlyError, can } from '../lib/permissions';
import { useAuth } from '../app/auth';
import type { Row, Value } from '../types/domain';
import { fieldLabel, localizeExportRows, storedOption } from '../lib/locale';
import {
  IMPORTABLE_MODULES,
  MODULE_IMPORT_HINTS,
  buildRefIndex,
  buildSmartMapping,
  buildTemplateSheets,
  isImportableModule,
  normalizeBooleanInput,
  normalizeDateInput,
  normalizeNumberInput,
  resolveRefIdFromIndex,
  type ImportableModuleKey,
} from '../lib/import-config';

type ImportRow = {
  index: number;
  label: string;
  values: Record<string, Value | undefined>;
  errors: string[];
  note?: string;
  pendingSoftwareName?: string;
  existingId?: string;
  existingRow?: Row;
  updateKeys?: string[];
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
  const [updateExistingByCode, setUpdateExistingByCode] = useState(false);
  const [rows, setRows] = useState<Record<string, Value>[]>([]);
  const [fileName, setFileName] = useState('');
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [activeSheet, setActiveSheet] = useState('');
  const workbookRef = useRef<import('xlsx').WorkBook | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [showAllFields, setShowAllFields] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<ImportableModuleKey | null>(null);
  const [validated, setValidated] = useState<ImportRow[]>([]);
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('all');
  const [parsing, setParsing] = useState(false);
  const [validating, setValidating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const cancelRef = useRef(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [result, setResult] = useState('');
  const [importedDone, setImportedDone] = useState(false);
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
  const supportsUpdateByCode =
    fields.some((f) => f.key === 'code') && can(grants, moduleKey, 'update');

  function clearUploadedFile() {
    setRows([]);
    setFileName('');
    setSheetNames([]);
    setActiveSheet('');
    workbookRef.current = null;
    setMapping({});
    setValidated([]);
    setResult('');
    setImportedDone(false);
    setProgress({ done: 0, total: 0 });
    setPreviewPage(0);
    setPreviewFilter('all');
  }

  function applyModuleSwitch(nextKey: ImportableModuleKey) {
    setModuleKey(nextKey);
    clearUploadedFile();
    setShowAllFields(false);
    setSearchParams(nextKey === 'assets' ? {} : { module: nextKey }, { replace: true });
  }

  function selectModule(nextKey: ImportableModuleKey) {
    if (nextKey === moduleKey) return;
    if (rows.length > 0 && !importedDone) {
      setPendingSwitch(nextKey);
      return;
    }
    applyModuleSwitch(nextKey);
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

  async function loadSheet(wb: import('xlsx').WorkBook, sheetName: string) {
    const XLSX = await import('xlsx');
    const values = XLSX.utils.sheet_to_json<Record<string, Value>>(wb.Sheets[sheetName], {
      defval: '',
      raw: false,
      dateNF: 'yyyy-mm-dd',
    });
    if (!values.length) {
      toast.warning(`ชีต "${sheetName}" ไม่มีแถวข้อมูลสำหรับนำเข้า`);
      setRows([]);
      setValidated([]);
      setActiveSheet(sheetName);
      return;
    }
    if (values.length > 5000) throw new Error('นำเข้าได้สูงสุด 5,000 แถวต่อไฟล์');
    const fileHeaders = Object.keys(values[0] ?? {});
    const smartMap = buildSmartMapping(fileHeaders, fields);
    setActiveSheet(sheetName);
    setRows(values);
    setMapping(smartMap);
    setValidated([]);
    setResult('');
    setImportedDone(false);
    setProgress({ done: 0, total: 0 });
    setPreviewPage(0);
    setPreviewFilter('all');
    await validate(values, smartMap);
  }

  async function upload(file: File) {
    if (file.size > 10 * 1024 * 1024) {
      toast.error('ไฟล์ต้องมีขนาดไม่เกิน 10 MB');
      return;
    }
    setBusy(true);
    setParsing(true);
    try {
      const XLSX = await import('xlsx');
      const csv = file.name.toLowerCase().endsWith('.csv');
      const workbook = XLSX.read(csv ? await file.text() : await file.arrayBuffer(), {
        type: csv ? 'string' : 'array',
        cellDates: false,
        dateNF: 'yyyy-mm-dd',
      });
      workbookRef.current = workbook;
      setFileName(file.name);
      setSheetNames(workbook.SheetNames);
      setParsing(false);
      await loadSheet(workbook, workbook.SheetNames[0]);
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setParsing(false);
      setBusy(false);
    }
  }

  async function validate(
    sourceRows: Record<string, Value>[] = rows,
    sourceMapping: Record<string, string> = mapping,
  ) {
    setBusy(true);
    setValidating(true);
    setPreviewPage(0);
    setPreviewFilter('all');
    try {
      // Pre-load ONLY mapped master lookup tables (plus sites if assets department_id is mapped for site/company derivation).
      const mappedRefFields = fields.filter((f) => f.ref && Boolean(sourceMapping[f.key]));
      const uniqueRefs = new Set<string>(mappedRefFields.map((f) => f.ref!));
      if (moduleKey === 'assets' && (sourceMapping.department_id || sourceMapping.site_id)) {
        uniqueRefs.add('sites');
      }
      const lookupByRef: Record<string, Row[]> = {};
      const indexByRef: Record<string, Map<string, string>> = {};
      await Promise.all(
        [...uniqueRefs].map(async (ref) => {
          try {
            const select =
              ref === 'assets'
                ? 'id,code,name,serial_number,hostname'
                : ref === 'departments'
                  ? 'id,code,name,site_id'
                  : ref === 'sites'
                    ? 'id,code,name,company_id'
                    : ref === 'employees'
                      ? 'id,code,name,email'
                      : ref === 'software_licenses'
                        ? 'id,name,license_reference'
                        : 'id,code,name';
            const rowsFetched = await all(ref, { select });
            lookupByRef[ref] = rowsFetched;
            indexByRef[ref] = buildRefIndex(rowsFetched);
          } catch {
            lookupByRef[ref] = [];
            indexByRef[ref] = new Map();
          }
        }),
      );

      // Build per-site department indexes for fast disambiguation on asset imports.
      const deptIndexBySite = new Map<string, Map<string, string>>();
      if (moduleKey === 'assets' && lookupByRef.departments?.length) {
        const grouped = new Map<string, Row[]>();
        for (const d of lookupByRef.departments) {
          if (!d.site_id) continue;
          const sid = String(d.site_id);
          const listForSite = grouped.get(sid) ?? [];
          listForSite.push(d);
          grouped.set(sid, listForSite);
        }
        for (const [sid, listForSite] of grouped.entries()) {
          deptIndexBySite.set(sid, buildRefIndex(listForSite));
        }
      }
      const deptById = new Map((lookupByRef.departments ?? []).map((d) => [d.id, d]));
      const siteById = new Map((lookupByRef.sites ?? []).map((s) => [s.id, s]));

      const existingByCode = new Map<string, Row>();
      if (supportsUpdateByCode && updateExistingByCode) {
        try {
          const select =
            moduleKey === 'assets'
              ? 'id,code,name,status,site_id,category_id,brand_id'
              : 'id,code,name';
          const existingRows = await all(moduleKey, { select });
          for (const item of existingRows) {
            const c = String(item.code ?? '').trim().toLowerCase();
            if (c) existingByCode.set(c, item);
          }
        } catch {
          // Ignore lookup failure; rows will validate as inserts.
        }
      }

      const seenCodes = new Set<string>();
      const schema = schemaFor(activeModule);
      setValidated(
        sourceRows.map((row, index) => {
          const refErrors: string[] = [];
          const values: Record<string, Value> = {};
          const rawByField: Record<string, string> = {};
          const providedKeys = new Set<string>();
          let pendingSoftwareName: string | undefined;
          let existingId: string | undefined;
          let note: string | undefined;

          // Peek code first so update-existing mode knows whether this row targets an existing record.
          const rawCode = sourceMapping.code ? String(row[sourceMapping.code] ?? '').trim() : '';
          const matchedExisting =
            supportsUpdateByCode && updateExistingByCode && rawCode
              ? existingByCode.get(rawCode.toLowerCase())
              : undefined;

          for (const f of fields) {
            const isMapped = Boolean(sourceMapping[f.key]);
            const rawVal = isMapped
              ? (row[sourceMapping[f.key]] ?? '')
              : f.key === 'status' && moduleKey === 'assets' && !matchedExisting
                ? 'received'
                : '';
            const rawStr = String(rawVal ?? '').trim();
            rawByField[f.key] = rawStr;
            if (isMapped && rawStr !== '') providedKeys.add(f.key);

            if (f.ref) {
              if (!isMapped || !rawStr) {
                values[f.key] = '';
                continue;
              }
              let resolved: string | null = null;
              if (moduleKey === 'assets' && f.key === 'department_id' && values.site_id) {
                const siteIdx = deptIndexBySite.get(String(values.site_id));
                if (siteIdx) resolved = resolveRefIdFromIndex(rawVal, siteIdx);
              }
              if (resolved === null) {
                resolved = resolveRefIdFromIndex(rawVal, indexByRef[f.ref] ?? new Map());
              }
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

          // Auto-derive site_id and company_id on assets when department_id or site_id is provided.
          if (moduleKey === 'assets') {
            if (!values.site_id && values.department_id) {
              const dept = deptById.get(String(values.department_id));
              if (dept?.site_id) {
                values.site_id = String(dept.site_id);
                if (providedKeys.has('department_id')) providedKeys.add('site_id');
              }
            }
            if (!values.company_id && values.site_id) {
              const site = siteById.get(String(values.site_id));
              if (site?.company_id) {
                values.company_id = String(site.company_id);
                if (providedKeys.has('site_id')) providedKeys.add('company_id');
              }
            }
          }

          if (matchedExisting) {
            existingId = matchedExisting.id;
            if (moduleKey === 'assets') {
              if (matchedExisting.status === 'disposed') {
                refErrors.push('ไม่สามารถอัปเดตทรัพย์สินที่จำหน่ายแล้ว');
              } else {
                // Preserve existing required name/status if omitted in a partial update spreadsheet.
                if (!values.name && matchedExisting.name) values.name = matchedExisting.name;
                if (!values.status && matchedExisting.status) values.status = matchedExisting.status;
                if (
                  providedKeys.has('status') &&
                  values.status !== matchedExisting.status &&
                  ['retired', 'disposed', 'assigned', 'loaned'].includes(String(values.status))
                ) {
                  refErrors.push(
                    'ไม่สามารถเปลี่ยนสถานะเป็นจำหน่าย/เลิกใช้/มอบหมาย/ให้ยืม ผ่านการนำเข้าโดยตรง',
                  );
                }
                note = `จะอัปเดตทรัพย์สินเดิม (${String(matchedExisting.code ?? rawCode)})`;
              }
            } else {
              if (!values.name && matchedExisting.name) values.name = matchedExisting.name;
              note = `จะอัปเดต${activeModule.singular}เดิม (${String(matchedExisting.code ?? rawCode)})`;
            }
          }

          const parsed = schema.safeParse(values);
          const schemaErrors = parsed.success
            ? []
            : parsed.error.issues.map(
                (i) => fieldLabel(String(i.path[0]), fields) + ': ' + i.message,
              );
          const errors = [...refErrors, ...schemaErrors];
          if (values.code && seenCodes.has(String(values.code).toLowerCase())) {
            errors.push('รหัสซ้ำในไฟล์นี้');
          }
          if (values.code) seenCodes.add(String(values.code).toLowerCase());

          return {
            index: index + 2,
            label: buildRowLabel(
              moduleKey,
              {
                ...rawByField,
                name: rawByField.name || String(matchedExisting?.name ?? ''),
              },
              Object.values(row)[0] ?? '',
            ),
            values: parsed.success ? (parsed.data as Record<string, Value>) : values,
            errors,
            note,
            pendingSoftwareName,
            existingId,
            existingRow: matchedExisting,
            updateKeys: existingId ? [...providedKeys] : undefined,
            state: errors.length ? 'invalid' : 'valid',
          };
        }),
      );
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setValidating(false);
      setBusy(false);
    }
  }

  async function run() {
    setBusy(true);
    setRunning(true);
    cancelRef.current = false;
    let success = 0;
    let updated = 0;
    let failed = 0;
    let createdSoftwareCount = 0;
    const next = validated.map((r) => ({ ...r }));
    const validTargets = next.filter((r) => r.state === 'valid');
    setProgress({ done: 0, total: validTargets.length });

    // Cache newly created software rows by lowercase name so duplicate names share one software ID.
    const createdSoftwareIds = new Map<string, string>();
    let processed = 0;

    // Split into pure inserts (batchable via saveMany!) vs updates / auto-software rows.
    const updateRows = validTargets.filter((r) => Boolean(r.existingId && r.updateKeys));
    const autoSwRows = validTargets.filter((r) => !r.existingId && Boolean(r.pendingSoftwareName));
    const pureInsertRows = validTargets.filter((r) => !r.existingId && !r.pendingSoftwareName);

    // 1. Fast batched inserts (100 rows per request; falls back to per-row only if a batch fails)
    const INSERT_CHUNK = 100;
    for (let i = 0; i < pureInsertRows.length; i += INSERT_CHUNK) {
      if (cancelRef.current) break;
      const chunk = pureInsertRows.slice(i, i + INSERT_CHUNK);
      try {
        await saveMany(
          moduleKey,
          chunk.map((r) => ({ ...r.values })),
        );
        for (const r of chunk) {
          success++;
          r.state = 'imported';
          r.message = 'นำเข้าสำเร็จ';
        }
        processed += chunk.length;
        setProgress({ done: processed, total: validTargets.length });
      } catch {
        for (const r of chunk) {
          if (cancelRef.current) break;
          try {
            await save(moduleKey, { ...r.values });
            success++;
            r.state = 'imported';
            r.message = 'นำเข้าสำเร็จ';
          } catch (e) {
            failed++;
            r.state = 'failed';
            r.message = friendlyError(e);
          }
          processed++;
          if (processed % 5 === 0 || processed === validTargets.length) {
            setProgress({ done: processed, total: validTargets.length });
          }
        }
      }
    }

    // 2. Rows that auto-create software records (sequential to deduplicate software names cleanly)
    for (const row of autoSwRows) {
      if (cancelRef.current) break;
      try {
        const payload: Record<string, Value | undefined> = { ...row.values };
        const swKey = row.pendingSoftwareName!.trim().toLowerCase();
        let swId = createdSoftwareIds.get(swKey);
        if (!swId) {
          const createdSw = await save('software', { name: row.pendingSoftwareName!.trim() });
          swId = createdSw.id;
          createdSoftwareIds.set(swKey, swId);
          createdSoftwareCount++;
        }
        payload.software_id = swId;
        await save(moduleKey, payload);
        success++;
        row.state = 'imported';
        row.message = `นำเข้าสำเร็จ (เชื่อมซอฟต์แวร์ "${row.pendingSoftwareName}")`;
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

    // 3. Updates by code — bounded concurrency (6 at a time) + clear stale hierarchy child links safely
    const UPDATE_CONCURRENCY = 6;
    for (let i = 0; i < updateRows.length; i += UPDATE_CONCURRENCY) {
      if (cancelRef.current) break;
      const batch = updateRows.slice(i, i + UPDATE_CONCURRENCY);
      await Promise.all(
        batch.map(async (row) => {
          try {
            const patch: Record<string, Value | undefined> = {};
            for (const key of row.updateKeys!) {
              if (key === 'code') continue;
              patch[key] = row.values[key];
            }
            if (moduleKey === 'assets') {
              // Only clear building/location if site_id actually changed and no new building_id was mapped.
              const siteChanged =
                Boolean(patch.site_id) &&
                String(patch.site_id) !== String(row.existingRow?.site_id ?? '');
              if (siteChanged && !patch.building_id) {
                patch.building_id = null;
                patch.location_id = null;
              }
              // Clear mismatched subcategory/model when category/brand changes without specifying child.
              const catChanged =
                Boolean(patch.category_id) &&
                String(patch.category_id) !== String(row.existingRow?.category_id ?? '');
              if (catChanged && !patch.subcategory_id) {
                patch.subcategory_id = null;
              }
              const brandChanged =
                Boolean(patch.brand_id) &&
                String(patch.brand_id) !== String(row.existingRow?.brand_id ?? '');
              if (brandChanged && !patch.model_id) {
                patch.model_id = null;
              }
            }
            if (Object.keys(patch).length === 0) {
              success++;
              row.state = 'imported';
              row.message = 'ไม่มีข้อมูลเปลี่ยนแปลง';
            } else {
              await save(moduleKey, patch, row.existingId);
              success++;
              updated++;
              row.state = 'imported';
              row.message = 'อัปเดตข้อมูลเดิมสำเร็จ';
            }
          } catch (e) {
            failed++;
            row.state = 'failed';
            row.message = friendlyError(e);
          } finally {
            processed++;
          }
        }),
      );
      setProgress({ done: processed, total: validTargets.length });
    }

    setValidated(next);
    setImportedDone(success > 0);
    const updateNote = updated ? ` (อัปเดตเดิม ${updated} แถว)` : '';
    const swNote = createdSoftwareCount ? ` · สร้างซอฟต์แวร์ใหม่อัตโนมัติ ${createdSoftwareCount} รายการ` : '';
    const cancelNote = cancelRef.current ? ' (หยุดกลางคันโดยผู้ใช้)' : '';
    setResult(
      `นำเข้าสำเร็จ ${success} แถว${updateNote} · ไม่สำเร็จ ${failed} แถว · ข้าม ${next.length - success - failed} แถว${swNote}${cancelNote} — ตรวจสอบผลแต่ละแถวด้านล่าง`,
    );
    await invalidateModule(qc, moduleKey);
    if (createdSoftwareCount > 0) await invalidateModule(qc, 'software');
    setRunning(false);
    setBusy(false);
  }

  const validCount = validated.filter((r) => r.state === 'valid').length;
  const invalidCount = validated.filter((r) => r.state === 'invalid' || r.state === 'failed').length;
  const importedCount = validated.filter((r) => r.state === 'imported').length;

  const primaryFields = fields.filter((f) => f.required || Boolean(mapping[f.key]));
  const unmappedOptionalFields = fields.filter((f) => !f.required && !mapping[f.key]);
  const displayedFields =
    showAllFields || fields.length <= 10 ? fields : primaryFields.length ? primaryFields : fields;

  const totalPages = Math.max(1, Math.ceil(previewRows.length / 50));

  return (
    <>
      <PageHeader
        title="นำเข้าข้อมูลจาก Excel / CSV"
        description="ดาวน์โหลดเทมเพลตพร้อมคำแนะนำ → กรอกข้อมูลทีละจำนวนมาก → ตรวจสอบและนำเข้าอัตโนมัติ"
        breadcrumbs={[{ label: 'จัดการทรัพย์สิน' }, { label: 'นำเข้าข้อมูล (Excel)' }]}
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
          <div className="actions" style={{ alignSelf: 'flex-end', flexWrap: 'wrap' }}>
            {allowedModules.includes('assets') && (
              <button
                type="button"
                disabled={busy}
                className={moduleKey === 'assets' ? 'primary' : undefined}
                onClick={() => selectModule('assets')}
              >
                <FileSpreadsheet size={15} />
                ทรัพย์สิน
              </button>
            )}
            {allowedModules.includes('departments') && (
              <button
                type="button"
                disabled={busy}
                className={moduleKey === 'departments' ? 'primary' : undefined}
                onClick={() => selectModule('departments')}
              >
                <FileSpreadsheet size={15} />
                แผนก
              </button>
            )}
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
                สิทธิ์ใช้งานซอฟต์แวร์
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
        </div>

        {MODULE_IMPORT_HINTS[moduleKey] && (
          <p className="muted" style={{ marginTop: 8, marginBottom: 12 }}>
            {MODULE_IMPORT_HINTS[moduleKey]}
          </p>
        )}

        {supportsUpdateByCode && (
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
              checked={updateExistingByCode}
              disabled={busy}
              onChange={(e) => {
                setUpdateExistingByCode(e.target.checked);
                setValidated([]);
              }}
            />
            <Sparkles size={15} />
            <span>
              {moduleKey === 'assets'
                ? 'อัปเดตข้อมูลทรัพย์สินเดิมหากพบรหัสทรัพย์สินซ้ำในระบบ (เติมหมวดหมู่ / สาขา / แผนก ทีละหลายรายการจาก Excel ได้โดยไม่ทับช่องที่เว้นว่าง)'
                : `อัปเดตข้อมูล${activeModule.singular}เดิมหากพบรหัสซ้ำในระบบ (หากไม่พบจะเพิ่มรายการใหม่ให้อัตโนมัติ)`}
            </span>
          </label>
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
          <span>
            {parsing
              ? 'กำลังอ่านไฟล์…'
              : fileName
                ? `ไฟล์ที่เลือก: ${fileName} (คลิกหรือวางไฟล์ใหม่เพื่อเปลี่ยน)`
                : `1. อัปโหลดไฟล์ Excel (.xlsx, .xls) หรือ CSV สำหรับ “${activeModule.title}”`}
          </span>
          <small className="muted">
            รองรับหัวคอลัมน์ภาษาไทย/อังกฤษ และใส่ชื่อหรือรหัสของซอฟต์แวร์ สิทธิ์ใช้งาน ทรัพย์สิน พนักงาน แผนก ผู้ขายได้โดยตรง (ไม่ต้องใช้ UUID)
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
        {fileName && (
          <div className="actions" style={{ marginBottom: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="badge blue">
              <FileSpreadsheet size={13} style={{ marginRight: 4 }} />
              {fileName} · {rows.length.toLocaleString('th-TH')} แถว
            </span>
            {sheetNames.length > 1 && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, margin: 0 }}>
                <span className="muted">เลือกชีต:</span>
                <select
                  aria-label="เลือกชีตในไฟล์ Excel"
                  value={activeSheet}
                  disabled={busy}
                  style={{ width: 'auto', marginTop: 0 }}
                  onChange={async (e) => {
                    if (!workbookRef.current) return;
                    setBusy(true);
                    try {
                      await loadSheet(workbookRef.current, e.target.value);
                    } catch (err) {
                      toast.error(friendlyError(err));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {sheetNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button type="button" disabled={busy} onClick={clearUploadedFile}>
              <X size={14} />
              ล้างไฟล์
            </button>
          </div>
        )}
        <p className="muted">
          รองรับวันที่รูปแบบ YYYY-MM-DD หรือ DD/MM/YYYY (ทั้ง ค.ศ. และ พ.ศ.) · ตัวเลขมีเครื่องหมายจุลภาคได้ · สูงสุด 5,000 แถว / 10 MB
        </p>

        {rows.length > 0 && (
          <>
            <div className="section-heading" style={{ marginTop: 20 }}>
              <h2>2. จับคู่คอลัมน์ ({rows.length.toLocaleString('th-TH')} แถว)</h2>
              {fields.length > 10 && unmappedOptionalFields.length > 0 && (
                <button
                  type="button"
                  aria-expanded={showAllFields}
                  onClick={() => setShowAllFields((v) => !v)}
                >
                  <ChevronDown
                    size={15}
                    style={{
                      transform: showAllFields ? 'rotate(180deg)' : 'none',
                      transition: 'transform 0.15s',
                    }}
                  />
                  {showAllFields
                    ? 'ซ่อนฟิลด์เสริมที่ไม่ได้จับคู่'
                    : `แสดงฟิลด์เพิ่มเติมที่ยังไม่จับคู่ (+${unmappedOptionalFields.length})`}
                </button>
              )}
            </div>
            <div className="form-grid">
              {displayedFields.map((f) => (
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
            <div className="form-actions" style={{ flexWrap: 'wrap' }}>
              {!validated.length && !validating && (
                <span className="muted" style={{ marginRight: 'auto', alignSelf: 'center' }}>
                  มีการเปลี่ยนการจับคู่ — กรุณากด “ตรวจสอบ” ก่อนนำเข้า
                </span>
              )}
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
                {validating ? 'กำลังตรวจสอบ…' : `ตรวจสอบ ${rows.length.toLocaleString('th-TH')} แถว`}
              </button>
              {running && (
                <button
                  type="button"
                  onClick={() => {
                    cancelRef.current = true;
                    toast.info('กำลังหยุดการนำเข้าหลังจบชุดปัจจุบัน…');
                  }}
                >
                  <Square size={14} />
                  หยุดนำเข้า
                </button>
              )}
              <button
                type="button"
                className="primary"
                onClick={() => void run()}
                disabled={busy || validCount === 0 || !can(grants, moduleKey, 'create')}
                title={!validated.length ? 'กรุณาตรวจสอบข้อมูลก่อนนำเข้า' : undefined}
              >
                {running
                  ? `กำลังนำเข้า (${progress.done}/${progress.total})…`
                  : `นำเข้าแถวที่ถูกต้อง${validCount > 0 ? ` (${validCount.toLocaleString('th-TH')})` : ''}`}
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
            {result && (
              <div className="notice" role="status" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <span>{result}</span>
                {importedDone && (
                  <Link className="button primary" to={activeModule.path}>
                    ดูรายการใน{activeModule.title}
                    <ArrowRight size={15} />
                  </Link>
                )}
              </div>
            )}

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

            {previewRows.length === 0 ? (
              <EmptyState text="ไม่มีแถวข้อมูลในสถานะที่เลือก" />
            ) : (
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
            )}
            {totalPages > 1 && (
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
                    ก่อนหน้า
                  </button>
                  <button
                    type="button"
                    disabled={(previewPage + 1) * 50 >= previewRows.length}
                    onClick={() => setPreviewPage(previewPage + 1)}
                  >
                    ถัดไป
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>
      {pendingSwitch && (
        <ConfirmDialog
          title="เปลี่ยนประเภทข้อมูลที่จะนำเข้า?"
          message={`ไฟล์ "${fileName}" ที่อัปโหลดไว้จะถูกล้างออกหากเปลี่ยนไปนำเข้า "${byKey[pendingSwitch].title}"`}
          confirmLabel="เปลี่ยนประเภท"
          onClose={() => setPendingSwitch(null)}
          onConfirm={() => {
            const target = pendingSwitch;
            setPendingSwitch(null);
            applyModuleSwitch(target);
          }}
        />
      )}
    </>
  );
}
