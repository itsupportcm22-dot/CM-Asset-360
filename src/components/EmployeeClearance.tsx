import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ShieldCheck, AlertTriangle, RotateCcw, KeyRound } from 'lucide-react';
import { toast } from 'sonner';
import { remove, rpc, save } from '../services/data';
import { invalidateModule } from '../services/query-cache';
import { useAuth } from '../app/auth';
import { can, friendlyError } from '../lib/permissions';
import { t } from '../lib/locale';
import { ConfirmDialog, ErrorState, LoadingSkeleton, StatusBadge } from './ui';
import type { Row } from '../types/domain';

type ClearanceResult = {
  assets: { id: string; code: string; name: string; status: string; serial_number?: string }[];
  licenses: { allocation_id: string; license_id: string; name: string; license_type: string }[];
};

export function EmployeeClearance({ employee }: { employee: Row }) {
  const { grants } = useAuth();
  const qc = useQueryClient();
  const [returningAsset, setReturningAsset] = useState<{ id: string; code: string; name: string } | null>(
    null,
  );
  const [revokingLicense, setRevokingLicense] = useState<{
    allocation_id: string;
    name: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const query = useQuery({
    queryKey: ['employee-clearance', employee.id],
    queryFn: () => rpc('employee_clearance', { p_employee_id: employee.id }) as Promise<ClearanceResult>,
  });

  if (query.isLoading) return <LoadingSkeleton />;
  if (query.isError || !query.data) return <ErrorState retry={() => void query.refetch()} />;

  const { assets, licenses } = query.data;
  const totalOutstanding = assets.length + licenses.length;

  return (
    <section className="panel padded" style={{ marginTop: 18 }}>
      <div className="section-heading">
        <div className="actions">
          {totalOutstanding === 0 ? <ShieldCheck size={19} /> : <AlertTriangle size={19} />}
          <h2>ตรวจสอบทรัพย์สินและสิทธิ์ค้างคืน (Offboarding Clearance)</h2>
        </div>
        <span className={'badge ' + (totalOutstanding === 0 ? 'green' : 'gold')}>
          {totalOutstanding === 0
            ? 'ปลอดภาระทรัพย์สิน · พร้อมดำเนินการลาออก'
            : `ค้างคืน ${totalOutstanding} รายการ`}
        </span>
      </div>

      {totalOutstanding === 0 ? (
        <p className="muted">
          พนักงานคนนี้ไม่มีทรัพย์สินหรือสิทธิ์ซอฟต์แวร์ค้างครอบครองในระบบ
        </p>
      ) : (
        <div className="clearance-grid">
          <div>
            <h3>ทรัพย์สินที่ถือครอง ({assets.length})</h3>
            {assets.length === 0 ? (
              <p className="muted">ไม่มีทรัพย์สินค้างคืน</p>
            ) : (
              assets.map((a) => (
                <div className="activity-row" key={a.id}>
                  <div>
                    <Link to={'/assets/' + a.id}>
                      <strong>
                        {a.code} · {a.name}
                      </strong>
                    </Link>
                    <small>
                      <StatusBadge value={a.status} />
                      {a.serial_number ? ` · S/N: ${a.serial_number}` : ''}
                    </small>
                  </div>
                  {can(grants, 'asset_assignments', 'create') && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setReturningAsset(a)}
                    >
                      <RotateCcw size={14} />
                      รับคืนเข้าคลัง
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
          <div>
            <h3>สิทธิ์ซอฟต์แวร์ที่จัดสรร ({licenses.length})</h3>
            {licenses.length === 0 ? (
              <p className="muted">ไม่มีสิทธิ์ซอฟต์แวร์ค้างอยู่</p>
            ) : (
              licenses.map((l) => (
                <div className="activity-row" key={l.allocation_id}>
                  <div>
                    <Link to={'/licenses/' + l.license_id}>
                      <strong>{l.name}</strong>
                    </Link>
                    <small>{l.license_type ? t(l.license_type) : '—'}</small>
                  </div>
                  {can(grants, 'license_allocations', 'delete') && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setRevokingLicense(l)}
                    >
                      <KeyRound size={14} />
                      เพิกถอนสิทธิ์
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {returningAsset && (
        <ConfirmDialog
          title="ยืนยันรับคืนทรัพย์สินเข้าคลัง?"
          message={`รับคืน ${returningAsset.code} · ${returningAsset.name} จาก ${employee.name} สถานะจะเปลี่ยนเป็น "อยู่ในคลัง"`}
          tone="primary"
          confirmLabel="รับคืนเข้าคลัง"
          busy={busy}
          onClose={() => setReturningAsset(null)}
          onConfirm={async () => {
            setBusy(true);
            try {
              await save('asset_assignments', {
                asset_id: returningAsset.id,
                kind: 'return',
                notes: `รับคืนจาก ${employee.name} (Offboarding Clearance)`,
              });
              setReturningAsset(null);
              await invalidateModule(qc, 'asset_assignments');
              toast.success('รับคืนทรัพย์สินเข้าคลังแล้ว');
            } catch (e) {
              toast.error(friendlyError(e));
            } finally {
              setBusy(false);
            }
          }}
        />
      )}

      {revokingLicense && (
        <ConfirmDialog
          title="ยืนยันเพิกถอนสิทธิ์ซอฟต์แวร์?"
          message={`เพิกถอนสิทธิ์ ${revokingLicense.name} จาก ${employee.name} เพื่อคืนโควตาให้ระบบ`}
          busy={busy}
          onClose={() => setRevokingLicense(null)}
          onConfirm={async () => {
            setBusy(true);
            try {
              await remove('license_allocations', revokingLicense.allocation_id);
              setRevokingLicense(null);
              await invalidateModule(qc, 'license_allocations');
              toast.success('เพิกถอนสิทธิ์ซอฟต์แวร์แล้ว');
            } catch (e) {
              toast.error(friendlyError(e));
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </section>
  );
}
