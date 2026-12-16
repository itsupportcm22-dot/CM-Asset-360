import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { toast } from 'sonner';
import {
  PageHeader,
  ConfirmDialog,
  ErrorState,
  LoadingSkeleton,
  EmptyState,
} from '../components/ui';
import { isDemo } from '../lib/supabase';
import { formatDate } from '../lib/locale';
import { friendlyError } from '../lib/permissions';
import {
  downloadBackup,
  getLastBackupAt,
  isBackupOverdue,
  loadLocal,
  resetLocal,
  restoreLocal,
  validateBackup,
  type LocalSnapshot,
} from '../services/local-store';

export default function LocalData() {
  const qc = useQueryClient();
  const [busyAction, setBusyAction] = useState<'backup' | 'persist' | 'restore' | 'reset' | null>(null);
  const busy = busyAction !== null;
  const [dragging, setDragging] = useState(false);
  const [restoring, setRestoring] = useState<LocalSnapshot | null>(null);
  const [reset, setReset] = useState(false);

  const query = useQuery({
    queryKey: ['local-storage-status'],
    queryFn: async () => ({
      snapshot: await loadLocal(),
      estimate: await navigator.storage?.estimate(),
    }),
    enabled: isDemo,
  });

  if (!isDemo) return <EmptyState text="หน้านี้ใช้สำหรับโหมดทดลองบนเครื่อง" />;

  async function run(
    kind: 'backup' | 'persist' | 'restore' | 'reset',
    action: () => Promise<void>,
    message: string,
  ) {
    setBusyAction(kind);
    try {
      await action();
      setRestoring(null);
      setReset(false);
      await qc.invalidateQueries();
      toast.success(message);
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleBackupFile(file: File) {
    try {
      if (file.size > 100 * 1048576) throw new Error('ไฟล์สำรองต้องไม่เกิน 100 MB');
      setRestoring(validateBackup(JSON.parse(await file.text())));
    } catch (error) {
      toast.error(error instanceof SyntaxError ? 'ไฟล์ JSON ไม่ถูกต้อง' : friendlyError(error));
    }
  }

  return (
    <>
      <PageHeader
        title="ข้อมูลบนเครื่องและการสำรอง"
        description="เก็บข้อมูลต่อเนื่องสำหรับทดลองใช้งานก่อนนำขึ้นระบบจริง"
        breadcrumbs={[
          { label: 'ตั้งค่าและผู้ดูแลระบบ' },
          { label: 'ข้อมูลบนเครื่อง / สำรองข้อมูล' },
        ]}
      >
        <button
          type="button"
          className="primary"
          disabled={busy || !query.data}
          onClick={() => void run('backup', downloadBackup, 'ดาวน์โหลดไฟล์สำรองแล้ว')}
        >
          {busyAction === 'backup' ? 'กำลังสำรองข้อมูล…' : 'สำรองข้อมูลทั้งหมด'}
        </button>
      </PageHeader>
      {query.isLoading ? (
        <LoadingSkeleton />
      ) : query.isError ? (
        <ErrorState retry={() => void query.refetch()} />
      ) : (
        query.data && (
          <section className="panel padded" style={{ marginBottom: 18 }}>
            <h2>ข้อมูลที่บันทึกไว้</h2>
            <dl className="definition-grid">
              <div>
                <dt>ทรัพย์สิน</dt>
                <dd>{(query.data.snapshot.tables.assets?.length ?? 0).toLocaleString('th-TH')} รายการ</dd>
              </div>
              <div>
                <dt>รายการแจ้งซ่อม / ใบงานซ่อม</dt>
                <dd>
                  {(query.data.snapshot.tables.maintenance_requests?.length ?? 0).toLocaleString('th-TH')} /{' '}
                  {(query.data.snapshot.tables.work_orders?.length ?? 0).toLocaleString('th-TH')} รายการ
                </dd>
              </div>
              <div>
                <dt>พนักงาน / อะไหล่</dt>
                <dd>
                  {(query.data.snapshot.tables.employees?.length ?? 0).toLocaleString('th-TH')} คน /{' '}
                  {(query.data.snapshot.tables.spare_parts?.length ?? 0).toLocaleString('th-TH')} รายการ
                </dd>
              </div>
              <div>
                <dt>ไฟล์แนบ</dt>
                <dd>{(query.data.snapshot.tables.attachments?.length ?? 0).toLocaleString('th-TH')} ไฟล์</dd>
              </div>
              <div>
                <dt>บันทึกล่าสุด</dt>
                <dd>{formatDate(query.data.snapshot.updatedAt, true)}</dd>
              </div>
              <div>
                <dt>สำรองข้อมูลล่าสุด</dt>
                <dd>
                  {getLastBackupAt() ? formatDate(getLastBackupAt(), true) : 'ยังไม่เคยสำรองข้อมูล'}
                  {isBackupOverdue(query.data.snapshot) && (
                    <span className="badge gold" style={{ marginLeft: 8 }}>
                      แนะนำสำรองข้อมูล
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt>พื้นที่ที่ใช้ในเบราว์เซอร์</dt>
                <dd>
                  {query.data.estimate?.usage == null
                    ? 'ไม่สามารถระบุได้'
                    : (query.data.estimate.usage / 1048576).toFixed(1) + ' MB'}
                </dd>
              </div>
            </dl>
            <p className="notice" style={{ marginTop: 18 }}>
              ข้อมูลอยู่ในเบราว์เซอร์นี้ที่ {window.location.origin} กรุณาใช้ URL
              เดิมและสำรองไฟล์ก่อนล้างข้อมูลเบราว์เซอร์หรือย้ายเครื่อง ไฟล์สำรองรวมทรัพย์สิน ประวัติ
              และไฟล์แนบทั้งหมด
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(
                  'persist',
                  async () => {
                    const granted = await navigator.storage?.persist();
                    if (!granted)
                      throw new Error(
                        'เบราว์เซอร์ยังไม่อนุญาตให้สงวนพื้นที่ กรุณาสำรองข้อมูลเป็นระยะ',
                      );
                  },
                  'เบราว์เซอร์อนุญาตให้สงวนพื้นที่ข้อมูลแล้ว',
                )
              }
            >
              {busyAction === 'persist' ? 'กำลังขอสิทธิ์…' : 'ขอสงวนพื้นที่เก็บข้อมูล'}
            </button>
          </section>
        )
      )}
      <section className="panel padded" style={{ marginBottom: 18 }}>
        <h2>กู้คืนจากไฟล์สำรอง</h2>
        <p>เลือกไฟล์ JSON ที่สร้างจากปุ่มสำรองข้อมูล ระบบจะตรวจสอบไฟล์ก่อนให้ยืนยันแทนที่ข้อมูล</p>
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
            if (!busy && e.dataTransfer.files[0]) void handleBackupFile(e.dataTransfer.files[0]);
          }}
        >
          <Upload size={20} />
          <span>เลือกไฟล์สำรองข้อมูล (.json)</span>
          <small className="muted">ลากไฟล์ JSON มาวางที่นี่ หรือคลิกเพื่อเลือกไฟล์</small>
          <input
            type="file"
            aria-label="ไฟล์สำรองข้อมูล"
            className="sr-only"
            accept=".json,application/json"
            disabled={busy}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) await handleBackupFile(file);
            }}
          />
        </label>
      </section>
      <section className="panel padded">
        <h2>เริ่มทดลองใหม่</h2>
        <p>ล้างข้อมูลทดลองในเบราว์เซอร์นี้และกลับไปใช้ข้อมูลตัวอย่าง</p>
        <button type="button" className="danger" disabled={busy} onClick={() => setReset(true)}>
          รีเซ็ตข้อมูลทดลอง
        </button>
      </section>
      {restoring && (
        <ConfirmDialog
          title="ยืนยันกู้คืนข้อมูล?"
          message={`ไฟล์นี้มีทรัพย์สิน ${restoring.tables.assets.length} รายการ และไฟล์แนบ ${restoring.tables.attachments.length} ไฟล์ ระบบจะดาวน์โหลดสำรองข้อมูลปัจจุบันก่อนแทนที่ทั้งหมด`}
          busy={busy}
          onClose={() => setRestoring(null)}
          onConfirm={() =>
            void run(
              'restore',
              async () => {
                await downloadBackup();
                await restoreLocal(restoring);
              },
              'กู้คืนข้อมูลแล้ว',
            )
          }
        />
      )}
      {reset && (
        <ConfirmDialog
          title="ยืนยันรีเซ็ตข้อมูลทดลอง?"
          message="ระบบจะดาวน์โหลดสำรองข้อมูลปัจจุบัน แล้วแทนที่ด้วยข้อมูลตัวอย่าง กรุณาเก็บไฟล์สำรองไว้"
          busy={busy}
          onClose={() => setReset(false)}
          onConfirm={() =>
            void run(
              'reset',
              async () => {
                await downloadBackup();
                await resetLocal();
              },
              'รีเซ็ตข้อมูลทดลองแล้ว',
            )
          }
        />
      )}
    </>
  );
}
