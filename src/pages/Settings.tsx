import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Database, Plus, Save, Settings as SettingsIcon } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../app/auth';
import { can, friendlyError } from '../lib/permissions';
import { theme } from '../lib/theme';
import { list, save } from '../services/data';
import { exportFullDatabaseSnapshot } from '../services/backup';
import { invalidateModule } from '../services/query-cache';
import { ErrorState, LoadingSkeleton, PageHeader } from '../components/ui';
import { RecordForm } from '../components/RecordForm';
import { byKey } from '../lib/modules';
import type { Row, Value } from '../types/domain';

const KNOWN_KEYS = new Set(['company_name', 'warranty_warning_days', 'license_warning_days']);

export default function Settings() {
  const { grants } = useAuth();
  const qc = useQueryClient();
  const canView = can(grants, 'system_settings', 'view');
  const canUpdate = can(grants, 'system_settings', 'update');
  const canCreate = can(grants, 'system_settings', 'create');
  const manageRoles = can(grants, 'roles', 'manage');

  const query = useQuery({
    queryKey: ['system-settings-page'],
    enabled: canView,
    queryFn: () => list('system_settings', { size: 100, sort: 'name', ascending: true }),
  });

  const rowsByName = useMemo(() => {
    const map: Record<string, Row> = {};
    for (const row of query.data?.rows ?? []) {
      if (row.name) map[String(row.name)] = row;
    }
    return map;
  }, [query.data]);

  const [companyName, setCompanyName] = useState(theme.name);
  const [warrantyDays, setWarrantyDays] = useState('30');
  const [licenseDays, setLicenseDays] = useState('30');
  const [saving, setSaving] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const [savingRow, setSavingRow] = useState(false);

  useEffect(() => {
    if (!query.data) return;
    setCompanyName(String(rowsByName.company_name?.value || theme.name));
    setWarrantyDays(String(rowsByName.warranty_warning_days?.value || '30'));
    setLicenseDays(String(rowsByName.license_warning_days?.value || '30'));
  }, [query.data, rowsByName]);

  const customRows = useMemo(
    () => (query.data?.rows ?? []).filter((r) => !KNOWN_KEYS.has(String(r.name ?? ''))),
    [query.data],
  );

  if (!canView) {
    return (
      <div className="panel padded">
        <p>คุณไม่มีสิทธิ์เข้าถึงหน้าตั้งค่าระบบ</p>
      </div>
    );
  }

  async function saveCoreSettings(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = companyName.trim();
    const wDays = Number(warrantyDays);
    const lDays = Number(licenseDays);
    if (!trimmedName) {
      toast.error('กรุณาระบุชื่อบริษัท / องค์กร');
      return;
    }
    if (!Number.isInteger(wDays) || wDays < 1 || wDays > 365) {
      toast.error('จำนวนวันแจ้งเตือนรับประกันต้องเป็นตัวเลขจำนวนเต็ม 1–365 วัน');
      return;
    }
    if (!Number.isInteger(lDays) || lDays < 1 || lDays > 365) {
      toast.error('จำนวนวันแจ้งเตือนสิทธิ์ซอฟต์แวร์ต้องเป็นตัวเลขจำนวนเต็ม 1–365 วัน');
      return;
    }
    setSaving(true);
    try {
      const pairs: [string, string][] = [
        ['company_name', trimmedName],
        ['warranty_warning_days', String(wDays)],
        ['license_warning_days', String(lDays)],
      ];
      for (const [key, val] of pairs) {
        const existing = rowsByName[key];
        await save('system_settings', { name: key, value: val }, existing?.id);
      }
      invalidateModule(qc, 'system_settings');
      qc.invalidateQueries({ queryKey: ['system-settings-page'] });
      toast.success('บันทึกการตั้งค่าระบบเรียบร้อยแล้ว');
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  async function saveAdvancedRow(values: Record<string, Value | undefined>) {
    setSavingRow(true);
    try {
      await save(
        'system_settings',
        values,
        editing && editing !== 'new' ? editing.id : undefined,
      );
      invalidateModule(qc, 'system_settings');
      qc.invalidateQueries({ queryKey: ['system-settings-page'] });
      toast.success('บันทึกพารามิเตอร์เรียบร้อยแล้ว');
      setEditing(null);
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setSavingRow(false);
    }
  }

  return (
    <div className="stack">
      <PageHeader
        title="ตั้งค่าระบบ"
        description="กำหนดชื่อองค์กรบนเอกสาร/ป้าย QR ระยะเวลาแจ้งเตือนล่วงหน้า และสำรองฐานข้อมูล"
        breadcrumbs={[{ label: 'ตั้งค่าและผู้ดูแลระบบ' }, { label: 'ตั้งค่าระบบ' }]}
      >
        {manageRoles && (
          <button
            type="button"
            disabled={backingUp}
            onClick={async () => {
              setBackingUp(true);
              try {
                const res = await exportFullDatabaseSnapshot();
                toast.success(
                  `สำรองข้อมูลแล้ว ${res.totalRows.toLocaleString('th-TH')} รายการ (${res.tableCount} ตาราง) → ${res.filename}`,
                );
              } catch (err) {
                toast.error(friendlyError(err));
              } finally {
                setBackingUp(false);
              }
            }}
          >
            <Database size={16} />
            {backingUp ? 'กำลังสำรองข้อมูล…' : 'สำรองฐานข้อมูล (JSON)'}
          </button>
        )}
      </PageHeader>

      {query.isPending ? (
        <LoadingSkeleton />
      ) : query.isError ? (
        <ErrorState retry={() => void query.refetch()} />
      ) : (
        <>
          <form className="panel padded stack" onSubmit={(e) => void saveCoreSettings(e)}>
            <div className="section-heading">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <SettingsIcon size={16} />
                ค่าตั้งหลักของระบบ
              </h2>
            </div>

            <div className="form-grid">
              <label className="full">
                ชื่อบริษัท / องค์กร (แสดงบนหัวเอกสาร PDF และป้าย QR)
                <input
                  type="text"
                  value={companyName}
                  disabled={!canUpdate || saving}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="เช่น CM Asset 360"
                  required
                />
                <small className="muted">
                  ใช้เป็นชื่อองค์กรบนใบส่งมอบทรัพย์สิน ใบงานซ่อม รายงานค่าเสื่อม และสติกเกอร์ QR
                </small>
              </label>

              <label>
                แจ้งเตือนรับประกันใกล้หมดอายุล่วงหน้า (วัน)
                <input
                  type="number"
                  min={1}
                  max={365}
                  step={1}
                  value={warrantyDays}
                  disabled={!canUpdate || saving}
                  onChange={(e) => setWarrantyDays(e.target.value)}
                  required
                />
                <small className="muted">
                  ช่วงวันที่ระบบจะแจ้งเตือนประกันใกล้หมดบนแดชบอร์ดและศูนย์แจ้งเตือน (1–365 วัน)
                </small>
              </label>

              <label>
                แจ้งเตือนสิทธิ์ใช้งานซอฟต์แวร์ใกล้หมดอายุล่วงหน้า (วัน)
                <input
                  type="number"
                  min={1}
                  max={365}
                  step={1}
                  value={licenseDays}
                  disabled={!canUpdate || saving}
                  onChange={(e) => setLicenseDays(e.target.value)}
                  required
                />
                <small className="muted">
                  ช่วงวันที่ระบบจะแจ้งเตือนใบอนุญาตซอฟต์แวร์ก่อนวันหมดอายุ (1–365 วัน)
                </small>
              </label>
            </div>

            {canUpdate && (
              <div className="form-actions" style={{ marginTop: 4 }}>
                <button type="submit" className="primary" disabled={saving}>
                  <Save size={15} />
                  {saving ? 'กำลังบันทึก…' : 'บันทึกการตั้งค่า'}
                </button>
              </div>
            )}
          </form>

          <section className="panel padded">
            <button
              type="button"
              className="section-toggle"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((v) => !v)}
            >
              <span>
                พารามิเตอร์ขั้นสูง ({(query.data?.rows ?? []).length} รายการ)
              </span>
              <ChevronDown
                size={16}
                style={{
                  transform: showAdvanced ? 'rotate(180deg)' : 'none',
                  transition: 'transform 0.15s',
                }}
              />
            </button>
            {showAdvanced && (
              <div className="stack" style={{ marginTop: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <p className="muted" style={{ margin: 0 }}>
                    รายการคีย์-ค่าทั้งหมดในตาราง <code>system_settings</code> สำหรับผู้ดูแลระบบที่ต้องการเพิ่มค่าตั้งเพิ่มเติม
                  </p>
                  {canCreate && (
                    <button type="button" onClick={() => setEditing('new')}>
                      <Plus size={15} />
                      เพิ่มพารามิเตอร์
                    </button>
                  )}
                </div>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>ชื่อคีย์</th>
                        <th>ค่า</th>
                        {canUpdate && <th style={{ width: 90 }}>จัดการ</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {(query.data?.rows ?? []).map((row) => (
                        <tr key={row.id}>
                          <td>
                            <code>{String(row.name ?? '—')}</code>
                            {!KNOWN_KEYS.has(String(row.name ?? '')) && (
                              <span className="badge slate" style={{ marginLeft: 8 }}>
                                กำหนดเอง
                              </span>
                            )}
                          </td>
                          <td>{String(row.value ?? '—')}</td>
                          {canUpdate && (
                            <td>
                              <button type="button" onClick={() => setEditing(row)}>
                                แก้ไข
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                      {customRows.length === 0 && (query.data?.rows ?? []).length === 0 && (
                        <tr>
                          <td colSpan={canUpdate ? 3 : 2} className="muted">
                            ยังไม่มีข้อมูลการตั้งค่า
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      {editing && (
        <RecordForm
          module={byKey.system_settings}
          record={editing === 'new' ? undefined : editing}
          busy={savingRow}
          onClose={() => setEditing(null)}
          onSubmit={saveAdvancedRow}
        />
      )}
    </div>
  );
}
