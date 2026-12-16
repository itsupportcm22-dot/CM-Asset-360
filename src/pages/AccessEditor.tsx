import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { list, save, saveMany, remove, removeMany } from '../services/data';
import { invalidateModule } from '../services/query-cache';
import { modules } from '../lib/modules';
import { actions, can, friendlyError } from '../lib/permissions';
import { useAuth } from '../app/auth';
import type { Row } from '../types/domain';
import { t } from '../lib/locale';
import { isDemo } from '../lib/supabase';
import { ConfirmDialog, ErrorState, LoadingSkeleton, SearchInput } from '../components/ui';

const extraPermissionModules = [
  { key: 'stocktake_sessions', title: 'รอบตรวจนับทรัพย์สิน' },
  { key: 'stocktake_items', title: 'รายการตรวจนับทรัพย์สิน' },
  { key: 'discovered_devices', title: 'อุปกรณ์ที่ตรวจพบบน LAN' },
];

export default function AccessEditor({ module, record }: { module: string; record: Row }) {
  const { grants, refreshPermissions } = useAuth();
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [confirmRevokeManage, setConfirmRevokeManage] = useState<(() => Promise<void>) | null>(null);
  const table = module === 'roles' ? 'role_permissions' : 'user_roles';
  const fk = module === 'roles' ? 'role_id' : 'user_id';
  const query = useQuery({
    queryKey: ['access', table, record.id],
    queryFn: () => list(table, { filters: { [fk]: record.id }, size: 1000 }),
  });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => list('roles', { size: 100 }) });

  const allModules = useMemo(() => [...modules, ...extraPermissionModules], []);
  const filteredModules = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allModules;
    return allModules.filter(
      (m) => m.title.toLowerCase().includes(q) || m.key.toLowerCase().includes(q),
    );
  }, [allModules, search]);

  async function finalizeSave(message: string) {
    await qc.invalidateQueries({ queryKey: ['access', table, record.id] });
    await invalidateModule(qc, table);
    await refreshPermissions();
    toast.success(isDemo ? 'บันทึกบทบาทสำหรับข้อมูลทดลองแล้ว' : message);
  }

  async function commitToggle(target: string, action?: string) {
    if (saving || !query.data || query.isError) return;
    setSaving(true);
    try {
      const existing = query.data.rows.find((r) =>
        action ? r.module === target && r.action === action : r.role_id === target,
      );
      if (existing) await remove(table, existing.id);
      else
        await save(
          table,
          action
            ? { role_id: record.id, module: target, action }
            : { user_id: record.id, role_id: target },
        );
      await finalizeSave('ปรับปรุงสิทธิ์เรียบร้อยแล้ว');
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setSaving(false);
    }
  }

  function toggle(target: string, action?: string) {
    const existing = query.data?.rows.find((r) =>
      action ? r.module === target && r.action === action : r.role_id === target,
    );
    if (module === 'roles' && target === 'roles' && action === 'manage' && existing) {
      setConfirmRevokeManage(() => () => commitToggle(target, action));
      return;
    }
    void commitToggle(target, action);
  }

  async function commitToggleRowAll(targetModule: string) {
    if (saving || !query.data || query.isError) return;
    setSaving(true);
    try {
      const existing = query.data.rows.filter((r) => r.module === targetModule);
      const hasAll = actions.every((a) => existing.some((r) => r.action === a));
      if (hasAll) {
        await removeMany(table, existing.map((item) => item.id));
      } else {
        const missing = actions.filter((a) => !existing.some((r) => r.action === a));
        if (missing.length) {
          await saveMany(
            table,
            missing.map((a) => ({ role_id: record.id, module: targetModule, action: a })),
          );
        }
      }
      await finalizeSave('ปรับปรุงสิทธิ์ทั้งแถวแล้ว');
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setSaving(false);
    }
  }

  function toggleRowAll(targetModule: string) {
    const existing = (query.data?.rows ?? []).filter((r) => r.module === targetModule);
    const hasAll = actions.every((a) => existing.some((r) => r.action === a));
    if (targetModule === 'roles' && hasAll) {
      setConfirmRevokeManage(() => () => commitToggleRowAll(targetModule));
      return;
    }
    void commitToggleRowAll(targetModule);
  }

  async function commitToggleColumn(action: string) {
    if (saving || !query.data || query.isError) return;
    setSaving(true);
    try {
      const targetKeys = filteredModules.map((m) => m.key);
      const existingRows = query.data.rows.filter(
        (r) => r.action === action && targetKeys.includes(String(r.module)),
      );
      const allChecked = targetKeys.length > 0 && existingRows.length === targetKeys.length;
      if (allChecked) {
        await removeMany(table, existingRows.map((r) => r.id));
      } else {
        const haveSet = new Set(existingRows.map((r) => String(r.module)));
        const missing = targetKeys.filter((k) => !haveSet.has(k));
        if (missing.length) {
          await saveMany(
            table,
            missing.map((k) => ({ role_id: record.id, module: k, action })),
          );
        }
      }
      await finalizeSave(`ปรับปรุงสิทธิ์ "${t(action)}" ทั้งคอลัมน์แล้ว`);
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setSaving(false);
    }
  }

  function toggleColumn(action: string) {
    const targetKeys = filteredModules.map((m) => m.key);
    const existingRows = (query.data?.rows ?? []).filter(
      (r) => r.action === action && targetKeys.includes(String(r.module)),
    );
    const allChecked = targetKeys.length > 0 && existingRows.length === targetKeys.length;
    if (action === 'manage' && allChecked && targetKeys.includes('roles')) {
      setConfirmRevokeManage(() => () => commitToggleColumn(action));
      return;
    }
    void commitToggleColumn(action);
  }

  if (!can(grants, 'roles', 'manage')) return null;

  return (
    <section className="panel padded">
      <h2>{module === 'roles' ? 'ตารางสิทธิ์การใช้งาน' : 'บทบาทของผู้ใช้'}</h2>
      <p className="muted">
        {isDemo
          ? 'บันทึกการเปลี่ยนแปลงทันที โหมดทดลองยังใช้งานด้วยสิทธิ์ผู้ดูแลระบบ'
          : 'ระบบตรวจสอบสิทธิ์ด้วยนโยบายฐานข้อมูล กรุณามอบสิทธิ์ตามความจำเป็น'}
      </p>
      {query.isPending ? (
        <LoadingSkeleton />
      ) : query.isError ? (
        <ErrorState retry={() => void query.refetch()} />
      ) : module === 'roles' ? (
        <>
          <div className="table-toolbar" style={{ padding: '0 0 12px', flexWrap: 'wrap' }}>
            <SearchInput
              ariaLabel="ค้นหาหมวดงานในตารางสิทธิ์"
              placeholder="ค้นหาชื่อหมวดงาน…"
              value={search}
              onChange={setSearch}
            />
            <span className="muted">
              {saving
                ? 'กำลังบันทึกสิทธิ์…'
                : `แสดง ${filteredModules.length} จาก ${allModules.length} หมวดงาน`}
            </span>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>หมวดงาน</th>
                  {actions.map((a) => {
                    const colChecked =
                      filteredModules.length > 0 &&
                      filteredModules.every((m) =>
                        query.data?.rows.some((r) => r.module === m.key && r.action === a),
                      );
                    return (
                      <th key={a}>
                        <div>{t(a)}</div>
                        <button
                          type="button"
                          className="text-button"
                          style={{ fontSize: 11, fontWeight: 500, padding: 0 }}
                          disabled={saving}
                          onClick={() => toggleColumn(a)}
                        >
                          {colChecked ? 'ล้างคอลัมน์' : 'เลือกทั้งหมด'}
                        </button>
                      </th>
                    );
                  })}
                  <th>ทั้งหมด</th>
                </tr>
              </thead>
              <tbody>
                {filteredModules.map((m) => {
                  const rowAllChecked = actions.every((a) =>
                    query.data?.rows.some((r) => r.module === m.key && r.action === a),
                  );
                  return (
                    <tr key={m.key}>
                      <td>{m.title}</td>
                      {actions.map((a) => (
                        <td key={a}>
                          <input
                            type="checkbox"
                            disabled={saving}
                            aria-label={m.title + ' ' + t(a)}
                            checked={
                              query.data?.rows.some((r) => r.module === m.key && r.action === a) ??
                              false
                            }
                            onChange={() => toggle(m.key, a)}
                          />
                        </td>
                      ))}
                      <td>
                        <button
                          type="button"
                          className="text-button"
                          disabled={saving}
                          onClick={() => toggleRowAll(m.key)}
                        >
                          {rowAllChecked ? 'ล้างแถว' : 'เลือกทั้งหมด'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : roles.isLoading ? (
        <LoadingSkeleton />
      ) : roles.isError ? (
        <ErrorState retry={() => void roles.refetch()} />
      ) : (
        roles.data?.rows.map((role) => (
          <label className="check-row" key={role.id}>
            <input
              type="checkbox"
              disabled={saving}
              checked={query.data?.rows.some((r) => r.role_id === role.id) ?? false}
              onChange={() => toggle(role.id)}
            />
            {t(String(role.name))}
          </label>
        ))
      )}
      {confirmRevokeManage && (
        <ConfirmDialog
          title="ยืนยันถอดสิทธิ์จัดการบทบาทและสิทธิ์?"
          message="การถอดสิทธิ์จัดการบทบาท (roles:manage) ออกจากบทบาทนี้อาจทำให้ผู้ดูแลระบบไม่สามารถแก้ไขสิทธิ์เองได้อีก กรุณาตรวจสอบว่ายังมีบทบาทอื่นที่จัดการสิทธิ์ได้"
          confirmLabel="ยืนยันถอดสิทธิ์"
          busy={saving}
          onClose={() => setConfirmRevokeManage(null)}
          onConfirm={() => {
            const action = confirmRevokeManage;
            setConfirmRevokeManage(null);
            void action();
          }}
        />
      )}
    </section>
  );
}
