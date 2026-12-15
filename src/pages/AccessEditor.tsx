import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { list, save, remove } from '../services/data';
import { invalidateModule } from '../services/query-cache';
import { modules } from '../lib/modules';
import { actions, can, friendlyError } from '../lib/permissions';
import { useAuth } from '../app/auth';
import type { Row } from '../types/domain';
import { t } from '../lib/locale';
import { useState } from 'react';
import { isDemo } from '../lib/supabase';
import { ErrorState, LoadingSkeleton } from '../components/ui';

const extraPermissionModules = [
  { key: 'stocktake_sessions', title: 'รอบตรวจนับทรัพย์สิน' },
  { key: 'stocktake_items', title: 'รายการตรวจนับทรัพย์สิน' },
  { key: 'discovered_devices', title: 'อุปกรณ์ที่ตรวจพบบน LAN' },
];

export default function AccessEditor({ module, record }: { module: string; record: Row }) {
  const { grants, refreshPermissions } = useAuth();
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  const table = module === 'roles' ? 'role_permissions' : 'user_roles';
  const fk = module === 'roles' ? 'role_id' : 'user_id';
  const query = useQuery({
    queryKey: ['access', table, record.id],
    queryFn: () => list(table, { filters: { [fk]: record.id }, size: 1000 }),
  });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => list('roles', { size: 100 }) });

  async function toggle(target: string, action?: string) {
    if (saving || !query.data || query.isError) return;
    setSaving(true);
    try {
      const existing = query.data?.rows.find((r) =>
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
      await qc.invalidateQueries({ queryKey: ['access', table, record.id] });
      await invalidateModule(qc, table);
      await refreshPermissions();
      toast.success(
        isDemo
          ? 'บันทึกบทบาทสำหรับข้อมูลทดลองแล้ว'
          : 'ปรับปรุงสิทธิ์เรียบร้อยแล้ว',
      );
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setSaving(false);
    }
  }

  async function toggleRowAll(targetModule: string) {
    if (saving || !query.data || query.isError) return;
    setSaving(true);
    try {
      const existing = query.data.rows.filter((r) => r.module === targetModule);
      const hasAll = actions.every((a) => existing.some((r) => r.action === a));
      if (hasAll) {
        for (const item of existing) await remove(table, item.id);
      } else {
        for (const a of actions) {
          if (!existing.some((r) => r.action === a)) {
            await save(table, { role_id: record.id, module: targetModule, action: a });
          }
        }
      }
      await qc.invalidateQueries({ queryKey: ['access', table, record.id] });
      await invalidateModule(qc, table);
      await refreshPermissions();
      toast.success('ปรับปรุงสิทธิ์ทั้งแถวแล้ว');
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setSaving(false);
    }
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
      {query.isError && <p role="alert">โหลดการตั้งค่าสิทธิ์ไม่สำเร็จ</p>}
      {module === 'roles' ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>หมวดงาน</th>
                {actions.map((a) => (
                  <th key={a}>{t(a)}</th>
                ))}
                <th>ทั้งหมด</th>
              </tr>
            </thead>
            <tbody>
              {[...modules, ...extraPermissionModules].map((m) => {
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
                          disabled={saving || query.isPending || query.isError}
                          aria-label={m.title + ' ' + t(a)}
                          checked={
                            query.data?.rows.some((r) => r.module === m.key && r.action === a) ??
                            false
                          }
                          onChange={() => void toggle(m.key, a)}
                        />
                      </td>
                    ))}
                    <td>
                      <button
                        type="button"
                        className="text-button"
                        disabled={saving || query.isPending || query.isError}
                        onClick={() => void toggleRowAll(m.key)}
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
      ) : roles.isLoading ? (
        <LoadingSkeleton />
      ) : roles.isError ? (
        <ErrorState retry={() => void roles.refetch()} />
      ) : (
        roles.data?.rows.map((role) => (
          <label className="check-row" key={role.id}>
            <input
              type="checkbox"
              disabled={saving || query.isPending || query.isError}
              checked={query.data?.rows.some((r) => r.role_id === role.id) ?? false}
              onChange={() => void toggle(role.id)}
            />
            {t(String(role.name))}
          </label>
        ))
      )}
    </section>
  );
}
