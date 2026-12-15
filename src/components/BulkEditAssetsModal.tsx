import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Modal } from './ui';
import { all, save, updateMany } from '../services/data';
import { friendlyError } from '../lib/permissions';
import type { Row, Value } from '../types/domain';

export function BulkEditAssetsModal({
  selectedIds,
  onDone,
  onClose,
}: {
  selectedIds: string[];
  onDone: () => void;
  onClose: () => void;
}) {
  const [categoryId, setCategoryId] = useState('');
  const [siteId, setSiteId] = useState('');
  const [buildingId, setBuildingId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });

  const lookups = useQuery({
    queryKey: ['bulk-edit-asset-lookups'],
    staleTime: 300000,
    queryFn: async () => {
      const [categories, sites, buildings, departments] = await Promise.all([
        all('asset_categories', { select: 'id,code,name', sort: 'name', ascending: true }).catch(() => [] as Row[]),
        all('sites', { select: 'id,code,name,company_id', sort: 'name', ascending: true }).catch(() => [] as Row[]),
        all('buildings', { select: 'id,code,name,site_id', sort: 'name', ascending: true }).catch(() => [] as Row[]),
        all('departments', { select: 'id,code,name,site_id', sort: 'name', ascending: true }).catch(() => [] as Row[]),
      ]);
      return { categories, sites, buildings, departments };
    },
  });

  const filteredBuildings = useMemo(() => {
    const list = lookups.data?.buildings ?? [];
    return siteId ? list.filter((b) => String(b.site_id ?? '') === siteId) : list;
  }, [lookups.data?.buildings, siteId]);

  const filteredDepartments = useMemo(() => {
    const list = lookups.data?.departments ?? [];
    return siteId ? list.filter((d) => !d.site_id || String(d.site_id) === siteId) : list;
  }, [lookups.data?.departments, siteId]);

  const hasAnyChange = Boolean(categoryId || siteId || buildingId || departmentId);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!hasAnyChange) {
      toast.error('กรุณาเลือกข้อมูลอย่างน้อย 1 ช่องที่ต้องการอัปเดต');
      return;
    }

    const patch: Record<string, Value | undefined> = {};
    if (categoryId) {
      patch.category_id = categoryId;
      // Clear stale subcategory so protect_asset_history trigger never rejects mismatched category/subcategory.
      patch.subcategory_id = null;
    }

    // Derive site & company cleanly so hierarchy trigger always succeeds.
    let resolvedSiteId = siteId;
    if (!resolvedSiteId && buildingId) {
      const b = (lookups.data?.buildings ?? []).find((x) => x.id === buildingId);
      if (b?.site_id) resolvedSiteId = String(b.site_id);
    }
    if (!resolvedSiteId && departmentId) {
      const d = (lookups.data?.departments ?? []).find((x) => x.id === departmentId);
      if (d?.site_id) resolvedSiteId = String(d.site_id);
    }

    if (resolvedSiteId) {
      patch.site_id = resolvedSiteId;
      const site = (lookups.data?.sites ?? []).find((s) => s.id === resolvedSiteId);
      if (site?.company_id) patch.company_id = String(site.company_id);
      // Clear stale building/location if site is being changed without selecting a new building.
      if (!buildingId) {
        patch.building_id = null;
        patch.location_id = null;
      }
    }
    if (buildingId) {
      patch.building_id = buildingId;
      patch.location_id = null;
    }
    if (departmentId) {
      patch.department_id = departmentId;
    }

    setBusy(true);
    setProgress({ done: 0, total: selectedIds.length });
    let success = 0;
    let failed = 0;
    let lastError = '';

    // Fast batch update (chunks of 100); falls back to per-row save only if a chunk hits a row-specific error (e.g. disposed asset).
    const CHUNK = 100;
    for (let start = 0; start < selectedIds.length; start += CHUNK) {
      const slice = selectedIds.slice(start, start + CHUNK);
      try {
        await updateMany('assets', slice, patch);
        success += slice.length;
        setProgress({ done: Math.min(start + slice.length, selectedIds.length), total: selectedIds.length });
      } catch {
        for (let j = 0; j < slice.length; j++) {
          try {
            await save('assets', patch, slice[j]);
            success++;
          } catch (err) {
            failed++;
            lastError = friendlyError(err);
          }
          setProgress({ done: start + j + 1, total: selectedIds.length });
        }
      }
    }

    setBusy(false);
    if (failed === 0) {
      toast.success(`อัปเดตทรัพย์สิน ${success} รายการเรียบร้อยแล้ว`);
      onDone();
    } else {
      toast.warning(
        `อัปเดตสำเร็จ ${success} รายการ · ไม่สำเร็จ ${failed} รายการ${lastError ? ` (${lastError})` : ''}`,
      );
      if (success > 0) onDone();
    }
  }

  return (
    <Modal
      title={`แก้ไขทรัพย์สินพร้อมกัน (${selectedIds.length} รายการ)`}
      onClose={busy ? () => {} : onClose}
      busy={busy}
    >
      <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'grid', gap: 14 }}>
        <p className="muted" style={{ margin: 0 }}>
          เลือกเฉพาะช่องที่ต้องการเปลี่ยน ช่องที่เลือก &ldquo;ไม่เปลี่ยนแปลง&rdquo; จะคงค่าเดิมของแต่ละรายการไว้
        </p>

        <div className="form-grid">
          <label>
            <span>หมวดหมู่</span>
            <select
              value={categoryId}
              disabled={busy || lookups.isPending}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              <option value="">— ไม่เปลี่ยนแปลง —</option>
              {(lookups.data?.categories ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {String(c.name ?? c.id)}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span>สาขา</span>
            <select
              value={siteId}
              disabled={busy || lookups.isPending}
              onChange={(e) => {
                const nextSite = e.target.value;
                setSiteId(nextSite);
                setBuildingId('');
                if (nextSite && departmentId) {
                  const dept = (lookups.data?.departments ?? []).find((d) => d.id === departmentId);
                  if (dept?.site_id && String(dept.site_id) !== nextSite) setDepartmentId('');
                }
              }}
            >
              <option value="">— ไม่เปลี่ยนแปลง —</option>
              {(lookups.data?.sites ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {String(s.name ?? s.id)}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span>อาคาร</span>
            <select
              value={buildingId}
              disabled={busy || lookups.isPending}
              onChange={(e) => setBuildingId(e.target.value)}
            >
              <option value="">— ไม่เปลี่ยนแปลง —</option>
              {filteredBuildings.map((b) => (
                <option key={b.id} value={b.id}>
                  {String(b.name ?? b.id)}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span>แผนก</span>
            <select
              value={departmentId}
              disabled={busy || lookups.isPending}
              onChange={(e) => setDepartmentId(e.target.value)}
            >
              <option value="">— ไม่เปลี่ยนแปลง —</option>
              {filteredDepartments.map((d) => (
                <option key={d.id} value={d.id}>
                  {String(d.name ?? d.id)}
                </option>
              ))}
            </select>
          </label>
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

        <div className="form-actions">
          <button type="button" disabled={busy} onClick={onClose}>
            ยกเลิก
          </button>
          <button type="submit" className="primary" disabled={busy || !hasAnyChange}>
            {busy
              ? `กำลังอัปเดต (${progress.done}/${progress.total})…`
              : `บันทึก ${selectedIds.length} รายการ`}
          </button>
        </div>
      </form>
    </Modal>
  );
}
