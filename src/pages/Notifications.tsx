import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { useState } from 'react';
import { CheckCheck } from 'lucide-react';
import { PageHeader, StatusBadge, EmptyState, ErrorState, LoadingSkeleton } from '../components/ui';
import { useAlerts, readAlert, readAllAlerts } from '../services/alerts';

type AlertCategory = 'all' | 'pm' | 'sla' | 'expiring' | 'stock' | 'assigned';

const categoryTabs: { id: AlertCategory; label: string; match: (kind: string) => boolean }[] = [
  { id: 'all', label: 'ทั้งหมด', match: () => true },
  { id: 'pm', label: 'บำรุงรักษา (PM)', match: (k) => k.startsWith('PM') },
  { id: 'sla', label: 'SLA ใบงาน', match: (k) => k.startsWith('SLA') },
  {
    id: 'expiring',
    label: 'ประกัน / สิทธิ์ / สัญญา',
    match: (k) => k.includes('expiring'),
  },
  { id: 'stock', label: 'สต็อกอะไหล่', match: (k) => k === 'Low stock' },
  { id: 'assigned', label: 'งานที่ได้รับมอบหมาย', match: (k) => k === 'Work Order assigned' },
];

export default function Notifications() {
  const query = useAlerts();
  const qc = useQueryClient();
  const [unread, setUnread] = useState(false);
  const [category, setCategory] = useState<AlertCategory>('all');
  const [busyAll, setBusyAll] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const allAlerts = query.data ?? [];
  const activeMatcher = categoryTabs.find((c) => c.id === category)?.match ?? (() => true);
  const items = allAlerts.filter((r) => (!unread || !r.is_read) && activeMatcher(String(r.kind)));
  const unreadIds = allAlerts.filter((r) => !r.is_read).map((r) => r.id);

  async function markSingleRead(id: string) {
    setBusyId(id);
    try {
      await readAlert(id);
      void qc.invalidateQueries({ queryKey: ['alerts'] });
    } catch {
      toast.error('บันทึกว่าอ่านแล้วไม่สำเร็จ');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <PageHeader
        title="ศูนย์แจ้งเตือน"
        description="ติดตามสิ่งที่ต้องดำเนินการจากข้อมูลการปฏิบัติงาน"
        breadcrumbs={[{ label: 'ข้อมูลและรายงาน' }, { label: 'การแจ้งเตือน' }]}
      >
        <label className="check-row" style={{ margin: 0 }}>
          <input type="checkbox" checked={unread} onChange={(e) => setUnread(e.target.checked)} />
          เฉพาะที่ยังไม่อ่าน
        </label>
        {unreadIds.length > 0 && (
          <button
            type="button"
            disabled={busyAll}
            onClick={async () => {
              setBusyAll(true);
              try {
                await readAllAlerts(unreadIds);
                await qc.invalidateQueries({ queryKey: ['alerts'] });
                toast.success('ทำเครื่องหมายว่าอ่านแล้วทั้งหมด');
              } catch {
                toast.error('บันทึกว่าอ่านแล้วไม่สำเร็จ');
              } finally {
                setBusyAll(false);
              }
            }}
          >
            <CheckCheck size={16} />
            {busyAll ? 'กำลังบันทึก…' : `อ่านทั้งหมด (${unreadIds.length})`}
          </button>
        )}
      </PageHeader>
      <div className="tabs" role="tablist" aria-label="หมวดการแจ้งเตือน">
        {categoryTabs.map((tabItem) => {
          const count = allAlerts.filter(
            (r) => (!unread || !r.is_read) && tabItem.match(String(r.kind)),
          ).length;
          return (
            <button
              type="button"
              role="tab"
              key={tabItem.id}
              aria-selected={category === tabItem.id}
              className={category === tabItem.id ? 'selected' : ''}
              onClick={() => setCategory(tabItem.id)}
            >
              {tabItem.label} ({count})
            </button>
          );
        })}
      </div>
      <section className="panel padded">
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState retry={() => void query.refetch()} />
        ) : !allAlerts.length ? (
          <EmptyState text="ไม่มีการแจ้งเตือนในขณะนี้" />
        ) : !items.length ? (
          <EmptyState text="ไม่มีการแจ้งเตือนในหมวดนี้" />
        ) : (
          items.map((r) => (
            <article className={'activity-row' + (r.is_read ? ' is-read' : '')} key={r.id}>
              <div>
                <StatusBadge value={r.kind} />
                <Link
                  to={String(r.link)}
                  onClick={() => {
                    if (!r.is_read) void readAlert(r.id).then(() => qc.invalidateQueries({ queryKey: ['alerts'] }));
                  }}
                >
                  <strong>{r.name}</strong>
                </Link>
              </div>
              <button
                type="button"
                disabled={Boolean(r.is_read) || busyAll || busyId === r.id}
                onClick={() => void markSingleRead(r.id)}
              >
                {r.is_read ? 'อ่านแล้ว' : busyId === r.id ? 'กำลังบันทึก…' : 'ทำเครื่องหมายว่าอ่านแล้ว'}
              </button>
            </article>
          ))
        )}
      </section>
    </>
  );
}
