import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCheck, CheckSquare, Save } from 'lucide-react';
import { toast } from 'sonner';
import { save } from '../services/data';
import { invalidateModule } from '../services/query-cache';
import { friendlyError } from '../lib/permissions';
import type { Row } from '../types/domain';

export type ChecklistEntry = {
  item: string;
  status: 'pending' | 'pass' | 'fail' | 'na';
  reading: string;
  note: string;
};

export function parseChecklistEntries(
  checklistText: unknown,
  checklistResults: unknown,
): ChecklistEntry[] {
  let saved: ChecklistEntry[] = [];
  if (Array.isArray(checklistResults)) {
    saved = checklistResults as ChecklistEntry[];
  } else if (typeof checklistResults === 'string' && checklistResults.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(checklistResults);
      if (Array.isArray(parsed)) saved = parsed as ChecklistEntry[];
    } catch {
      saved = [];
    }
  }
  const lines = String(checklistText ?? '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (!lines.length && saved.length) return saved;
  return lines.map((item) => {
    const existing = saved.find((s) => s.item === item);
    return (
      existing ?? {
        item,
        status: 'pending',
        reading: '',
        note: '',
      }
    );
  });
}

export function PMChecklist({
  order,
  canEdit,
  onDirtyChange,
}: {
  order: Row;
  canEdit: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const qc = useQueryClient();
  const initialEntries = useMemo(
    () => parseChecklistEntries(order.checklist_text, order.checklist_results),
    [order.checklist_text, order.checklist_results],
  );
  const [entries, setEntries] = useState<ChecklistEntry[]>(initialEntries);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setEntries(initialEntries);
  }, [order.id, initialEntries]);

  const isDirty = useMemo(
    () => JSON.stringify(entries) !== JSON.stringify(initialEntries),
    [entries, initialEntries],
  );

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  if (!entries.length) return null;

  const doneCount = entries.filter((e) => e.status !== 'pending').length;
  const failCount = entries.filter((e) => e.status === 'fail').length;
  const pct = Math.round((doneCount / entries.length) * 100);
  const locked =
    !canEdit || ['Closed', 'Cancelled', 'Verified'].includes(String(order.status ?? ''));

  function updateEntry(index: number, patch: Partial<ChecklistEntry>) {
    setEntries((prev) => prev.map((e, i) => (i === index ? { ...e, ...patch } : e)));
  }

  function markAllPass() {
    setEntries((prev) => prev.map((e) => (e.status === 'pending' ? { ...e, status: 'pass' } : e)));
  }

  async function saveChecklist() {
    setSaving(true);
    try {
      await save(
        'work_orders',
        { checklist_results: JSON.stringify(entries) },
        order.id,
      );
      await invalidateModule(qc, 'work_orders', order.id);
      toast.success('บันทึกผลการตรวจเช็ก PM แล้ว');
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel padded" style={{ marginTop: 18 }}>
      <div className="section-heading">
        <div className="actions">
          <CheckSquare size={18} />
          <h2>รายการตรวจเช็กบำรุงรักษาเชิงป้องกัน (PM Checklist)</h2>
        </div>
        <div className="actions">
          <span className="muted">
            ตรวจแล้ว {doneCount}/{entries.length} ข้อ
            {failCount > 0 ? ` · ไม่ผ่าน ${failCount} ข้อ` : ''}
          </span>
          {isDirty && !locked && <span className="badge gold">ยังไม่บันทึก</span>}
        </div>
      </div>
      <div
        className="progress-track"
        role="progressbar"
        aria-label="ความคืบหน้าการตรวจเช็ก PM"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="table-scroll" style={{ marginTop: 12 }}>
        <table className="pm-checklist-table">
          <thead>
            <tr>
              <th>#</th>
              <th>รายการตรวจเช็ก</th>
              <th>ผลการตรวจ</th>
              <th>ค่าที่วัดได้ (เช่น °C / Bar)</th>
              <th>หมายเหตุ</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry, idx) => (
              <tr key={entry.item + idx}>
                <td>{idx + 1}</td>
                <td style={{ whiteSpace: 'normal', minWidth: 180 }}>{entry.item}</td>
                <td>
                  <select
                    aria-label={`ผลการตรวจ ${entry.item}`}
                    disabled={locked || saving}
                    value={entry.status}
                    onChange={(e) =>
                      updateEntry(idx, {
                        status: e.target.value as ChecklistEntry['status'],
                      })
                    }
                  >
                    <option value="pending">รอตรวจ</option>
                    <option value="pass">ผ่าน</option>
                    <option value="fail">ไม่ผ่าน / พบปัญหา</option>
                    <option value="na">ไม่เกี่ยวข้อง (N/A)</option>
                  </select>
                </td>
                <td>
                  <input
                    aria-label={`ค่าที่วัดได้ ${entry.item}`}
                    disabled={locked || saving}
                    placeholder="เช่น -18.5 °C"
                    value={entry.reading}
                    onChange={(e) => updateEntry(idx, { reading: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`หมายเหตุ ${entry.item}`}
                    disabled={locked || saving}
                    placeholder="หมายเหตุเพิ่มเติม"
                    value={entry.note}
                    onChange={(e) => updateEntry(idx, { note: e.target.value })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!locked && (
        <div className="form-actions">
          {doneCount < entries.length && (
            <button type="button" disabled={saving} onClick={markAllPass}>
              <CheckCheck size={15} />
              ผ่านทั้งหมดที่เหลือ
            </button>
          )}
          <button
            type="button"
            className="primary"
            disabled={saving}
            onClick={() => void saveChecklist()}
          >
            <Save size={15} />
            {saving ? 'กำลังบันทึก…' : 'บันทึกผลการตรวจเช็ก'}
          </button>
        </div>
      )}
    </section>
  );
}
