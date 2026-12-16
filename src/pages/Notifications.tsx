import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { CheckCheck } from 'lucide-react';
import {
  PageHeader,
  StatusBadge,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  SearchInput,
} from '../components/ui';
import { t } from '../lib/locale';
import { useAlerts, readAlert, readAllAlerts } from '../services/alerts';

type AlertCategory = 'all' | 'pm' | 'sla' | 'expiring' | 'stock' | 'assigned';

const categoryTabs: { id: AlertCategory; label: string; match: (kind: string) => boolean }[] = [
  { id: 'all', label: 'ทั้งหมด', match: () => true },
  { id: 'sla', label: 'SLA ใบงาน', match: (k) => k.startsWith('SLA') },
  { id: 'pm', label: 'บำรุงรักษา (PM)', match: (k) => k.startsWith('PM') },
  { id: 'stock', label: 'สต็อกอะไหล่', match: (k) => k === 'Low stock' },
  { id: 'assigned', label: 'งานที่ได้รับมอบหมาย', match: (k) => k === 'Work Order assigned' },
  {
    id: 'expiring',
    label: 'ประกัน / สิทธิ์ / สัญญา',
    match: (k) => k.includes('expiring'),
  },
];

const PAGE_SIZE = 50;

export default function Notifications() {
  const query = useAlerts();
  const qc = useQueryClient();
  const [unread, setUnread] = useState(false);
  const [category, setCategory] = useState<AlertCategory>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [busyAll, setBusyAll] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const allAlerts = useMemo(() => query.data ?? [], [query.data]);

  const tabCounts = useMemo(() => {
    const counts: Record<AlertCategory, number> = {
      all: 0,
      pm: 0,
      sla: 0,
      expiring: 0,
      stock: 0,
      assigned: 0,
    };
    for (const r of allAlerts) {
      if (unread && r.is_read) continue;
      const kind = String(r.kind ?? '');
      for (const tab of categoryTabs) {
        if (tab.match(kind)) counts[tab.id]++;
      }
    }
    return counts;
  }, [allAlerts, unread]);

  const items = useMemo(() => {
    const activeMatcher = categoryTabs.find((c) => c.id === category)?.match ?? (() => true);
    const q = search.trim().toLowerCase();
    return allAlerts.filter((r) => {
      if (unread && r.is_read) return false;
      if (!activeMatcher(String(r.kind ?? ''))) return false;
      if (q) {
        const hay = `${String(r.name ?? '')} ${t(String(r.kind ?? ''))} ${String(r.kind ?? '')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allAlerts, unread, category, search]);

  const scopedUnreadIds = useMemo(
    () => items.filter((r) => !r.is_read).map((r) => r.id),
    [items],
  );

  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageItems = items.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  async function markSingleRead(id: string) {
    setBusyId(id);
    try {
      await readAlert(id);
      await qc.invalidateQueries({ queryKey: ['alerts'] });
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
        description="เรียงลำดับตามความเร่งด่วน (SLA → PM เกินกำหนด → สต็อกต่ำ → งานมอบหมาย → ใกล้หมดอายุ)"
        breadcrumbs={[{ label: 'รายงานและแจ้งเตือน' }, { label: 'การแจ้งเตือน' }]}
      >
        {scopedUnreadIds.length > 0 && (
          <button
            type="button"
            disabled={busyAll}
            onClick={async () => {
              setBusyAll(true);
              try {
                await readAllAlerts(scopedUnreadIds);
                await qc.invalidateQueries({ queryKey: ['alerts'] });
                toast.success(
                  `ทำเครื่องหมายว่าอ่านแล้ว ${scopedUnreadIds.length.toLocaleString('th-TH')} รายการ`,
                );
              } catch {
                toast.error('บันทึกว่าอ่านแล้วไม่สำเร็จ');
              } finally {
                setBusyAll(false);
              }
            }}
          >
            <CheckCheck size={16} />
            {busyAll
              ? 'กำลังบันทึก…'
              : category === 'all' && !search.trim()
                ? `อ่านทั้งหมด (${scopedUnreadIds.length})`
                : `อ่านทั้งหมดในหมวดนี้ (${scopedUnreadIds.length})`}
          </button>
        )}
      </PageHeader>
      <div className="tabs" role="tablist" aria-label="หมวดการแจ้งเตือน">
        {categoryTabs.map((tabItem) => (
          <button
            type="button"
            role="tab"
            key={tabItem.id}
            aria-selected={category === tabItem.id}
            className={category === tabItem.id ? 'selected' : ''}
            onClick={() => {
              setCategory(tabItem.id);
              setPage(0);
            }}
          >
            {tabItem.label} ({tabCounts[tabItem.id]})
          </button>
        ))}
      </div>
      <section className="panel padded">
        {allAlerts.length > 0 && (
          <div className="table-toolbar" style={{ padding: '0 0 12px', flexWrap: 'wrap' }}>
            <SearchInput
              ariaLabel="ค้นหาการแจ้งเตือน"
              placeholder="ค้นหารหัสทรัพย์สิน ใบงาน ประเภทแจ้งเตือน หรืออะไหล่…"
              value={search}
              onChange={(val) => {
                setSearch(val);
                setPage(0);
              }}
            />
            <label className="check-row" style={{ margin: 0 }}>
              <input
                type="checkbox"
                checked={unread}
                onChange={(e) => {
                  setUnread(e.target.checked);
                  setPage(0);
                }}
              />
              เฉพาะที่ยังไม่อ่าน
            </label>
          </div>
        )}
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState retry={() => void query.refetch()} />
        ) : !allAlerts.length ? (
          <EmptyState text="ไม่มีการแจ้งเตือนในขณะนี้" />
        ) : !items.length ? (
          <EmptyState text="ไม่มีการแจ้งเตือนในหมวดหรือคำค้นนี้">
            {(search.trim() || unread || category !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setUnread(false);
                  setCategory('all');
                  setPage(0);
                }}
              >
                ล้างตัวกรองทั้งหมด
              </button>
            )}
          </EmptyState>
        ) : (
          <>
            {pageItems.map((r) => (
              <article className={'activity-row' + (r.is_read ? ' is-read' : '')} key={r.id}>
                <div>
                  <StatusBadge value={r.kind} />
                  <Link
                    to={String(r.link)}
                    onClick={() => {
                      if (!r.is_read) {
                        void readAlert(r.id)
                          .then(() => qc.invalidateQueries({ queryKey: ['alerts'] }))
                          .catch(() => {});
                      }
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
                  {r.is_read
                    ? 'อ่านแล้ว'
                    : busyId === r.id
                      ? 'กำลังบันทึก…'
                      : 'ทำเครื่องหมายว่าอ่านแล้ว'}
                </button>
              </article>
            ))}
            {items.length > PAGE_SIZE && (
              <footer className="pagination" style={{ paddingTop: 14 }}>
                <span>
                  หน้า {safePage + 1} จาก {totalPages} · ทั้งหมด {items.length.toLocaleString('th-TH')}{' '}
                  รายการ
                </span>
                <div className="actions">
                  <button
                    type="button"
                    disabled={safePage === 0}
                    onClick={() => setPage(Math.max(0, safePage - 1))}
                  >
                    ก่อนหน้า
                  </button>
                  <button
                    type="button"
                    disabled={safePage + 1 >= totalPages}
                    onClick={() => setPage(Math.min(totalPages - 1, safePage + 1))}
                  >
                    ถัดไป
                  </button>
                </div>
              </footer>
            )}
          </>
        )}
      </section>
    </>
  );
}
