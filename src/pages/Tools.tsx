import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, FolderTree, Wrench, Database, ArrowRight } from 'lucide-react';
import { modules, byKey, masterKeys } from '../lib/modules';
import { masterDataSections, reportGroupOrder } from '../lib/navigation';
import { getMany, list } from '../services/data';
import { useLabels } from '../services/labels';
import { PageHeader, ErrorState, LoadingSkeleton, EmptyState, StatusBadge } from '../components/ui';
import { QRLabel, type LabelSize } from '../components/QRLabel';
import { useSystemSettings } from '../services/settings';
import { exportRows } from './Records';
import { can, friendlyError } from '../lib/permissions';
import { useAuth } from '../app/auth';
import { toast } from 'sonner';
import { Link, useSearchParams } from 'react-router-dom';
import { displayValue, fieldLabel } from '../lib/locale';
import type { Row } from '../types/domain';

export function Reports() {
  const { grants } = useAuth();
  const available = modules.filter(
    (m) =>
      can(grants, m.key, 'export') && !masterKeys.includes(m.key) && m.group !== 'Administration',
  );
  const availableMap = Object.fromEntries(available.map((m) => [m.key, m]));
  const groupedReports = reportGroupOrder
    .map((g) => ({
      label: g.label,
      items: g.keys.map((k) => availableMap[k]).filter(Boolean),
    }))
    .filter((g) => g.items.length > 0);
  const coveredKeys = new Set(reportGroupOrder.flatMap((g) => g.keys));
  const extraReports = available.filter((m) => !coveredKeys.has(m.key));
  const firstReportKey = groupedReports[0]?.items[0]?.key ?? extraReports[0]?.key ?? '';
  const [key, setKey] = useState(firstReportKey);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 220);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!key && firstReportKey) setKey(firstReportKey);
  }, [firstReportKey, key]);

  const activeModule = byKey[key];
  const query = useQuery({
    queryKey: ['report', key, from, to, debouncedSearch],
    enabled: Boolean(activeModule),
    queryFn: () => list(key, { from, to, search: debouncedSearch, size: 100 }),
  });

  const labels = useLabels(
    activeModule
      ? {
          ...activeModule,
          fields: activeModule.fields.filter((f) => activeModule.columns.includes(f.key)),
        }
      : { key: '', title: '', singular: '', group: '', path: '', fields: [], columns: [], search: [] },
    query.data?.rows ?? [],
    false,
  );

  if (!available.length) {
    return (
      <>
        <PageHeader
          title="ศูนย์รายงาน"
          description="กรอง ตรวจสอบ และส่งออกข้อมูลการปฏิบัติงาน"
          breadcrumbs={[{ label: 'ข้อมูลและรายงาน' }, { label: 'รายงาน' }]}
        />
        <EmptyState text="คุณยังไม่มีสิทธิ์ส่งออกรายงานในหมวดงานใด" />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="ศูนย์รายงาน"
        description="กรอง ตรวจสอบ และส่งออกข้อมูลการปฏิบัติงาน"
        breadcrumbs={[{ label: 'ข้อมูลและรายงาน' }, { label: 'รายงาน' }]}
      />
      <section className="panel padded">
        <div className="filters">
          <label>
            รายงาน
            <select value={key} onChange={(e) => setKey(e.target.value)}>
              {groupedReports.map((group) => (
                <optgroup label={group.label} key={group.label}>
                  {group.items.map((m) => (
                    <option value={m.key} key={m.key}>
                      {m.title}
                    </option>
                  ))}
                </optgroup>
              ))}
              {extraReports.length > 0 && (
                <optgroup label="อื่นๆ">
                  {extraReports.map((m) => (
                    <option value={m.key} key={m.key}>
                      {m.title}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          <label>
            สร้างตั้งแต่วันที่
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            สร้างถึงวันที่
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label>
            ค้นหา
            <input value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          {(from || to || search) && (
            <button
              type="button"
              onClick={() => {
                setFrom('');
                setTo('');
                setSearch('');
                setDebouncedSearch('');
              }}
            >
              ล้างตัวกรอง
            </button>
          )}
          <button
            type="button"
            className="primary"
            disabled={!activeModule || busy}
            onClick={async () => {
              if (!activeModule) return;
              setBusy(true);
              try {
                await exportRows(activeModule, { from, to, search });
                toast.success('ดาวน์โหลดไฟล์ส่งออกแล้ว');
              } catch (e) {
                toast.error(friendlyError(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'กำลังส่งออก…' : 'ส่งออก Excel ตามตัวกรอง'}
          </button>
        </div>
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState retry={() => void query.refetch()} />
        ) : !query.data?.rows.length ? (
          <EmptyState />
        ) : (
          <>
            <p className="muted" style={{ marginTop: 14 }}>
              {query.data?.count ?? 0} รายการที่ตรงเงื่อนไข · แสดงตัวอย่างสูงสุด 100 แถว
            </p>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    {activeModule?.columns.map((c) => (
                      <th key={c}>{fieldLabel(c, activeModule.fields)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {query.data?.rows.map((r) => (
                    <tr key={r.id}>
                      {activeModule.columns.map((c) => (
                        <td key={c}>
                          {['status', 'priority'].includes(c) ? (
                            <StatusBadge value={r[c]} />
                          ) : (
                            (labels[c]?.[String(r[c])] ?? displayValue(c, r[c], key))
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </>
  );
}

export function Labels() {
  const { grants } = useAuth();
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedMap, setSelectedMap] = useState<Record<string, Row>>({});
  const [labelSize, setLabelSize] = useState<LabelSize>('a4');
  const [showBarcode, setShowBarcode] = useState(true);
  const settings = useSystemSettings();
  const canView = can(grants, 'assets', 'view');

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 220);
    return () => clearTimeout(timer);
  }, [search]);

  const query = useQuery({
    queryKey: ['qr', debouncedSearch],
    enabled: canView,
    queryFn: () => list('assets', { search: debouncedSearch, size: 100 }),
  });

  useEffect(() => {
    if (!canView) return;
    const raw = searchParams.get('ids');
    if (!raw) return;
    const ids = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (!ids.length) return;
    void getMany('assets', ids).then((rows) => {
      setSelectedMap(Object.fromEntries(rows.map((r) => [r.id, r])));
    });
  }, [canView, searchParams]);

  useEffect(() => {
    const cleanup = () => {
      delete document.body.dataset.printMode;
    };
    window.addEventListener('afterprint', cleanup);
    return () => {
      cleanup();
      window.removeEventListener('afterprint', cleanup);
    };
  }, []);

  if (!canView) return <EmptyState text="คุณไม่มีสิทธิ์เข้าถึงหน้าพิมพ์ป้ายทรัพย์สิน" />;

  const selectedList = Object.values(selectedMap);

  function printSelectedLabels() {
    document.body.dataset.printMode = 'qr';
    window.print();
  }

  return (
    <>
      <PageHeader
        title="ป้ายทรัพย์สิน"
        description="เลือกทรัพย์สินและขนาดสติกเกอร์เพื่อพิมพ์ป้าย QR และบาร์โค้ด 1D"
        breadcrumbs={[{ label: 'ข้อมูลและรายงาน' }, { label: 'คิวอาร์โค้ด / บาร์โค้ด' }]}
      >
        <button
          type="button"
          className="primary"
          disabled={selectedList.length === 0}
          onClick={printSelectedLabels}
        >
          พิมพ์ป้ายที่เลือก ({selectedList.length})
        </button>
      </PageHeader>
      <section className="panel padded no-print">
        <div className="filters import-module-bar">
          <label>
            <span>ค้นหาทรัพย์สิน</span>
            <input value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <label>
            <span>ขนาดป้ายสติกเกอร์</span>
            <select value={labelSize} onChange={(e) => setLabelSize(e.target.value as LabelSize)}>
              <option value="a4">มาตรฐาน A4 (3 คอลัมน์)</option>
              <option value="thermal-70x40">สติกเกอร์ความร้อน 70×40 mm</option>
              <option value="thermal-50x30">สติกเกอร์ความร้อน 50×30 mm</option>
            </select>
          </label>
          <label className="check-row" style={{ margin: '0 0 6px' }}>
            <input
              type="checkbox"
              checked={showBarcode}
              onChange={(e) => setShowBarcode(e.target.checked)}
            />
            แสดงบาร์โค้ด 1D (Code 128)
          </label>
        </div>
        <p className="muted" style={{ marginTop: 8 }}>
          แสดงทรัพย์สินที่ตรงเงื่อนไขสูงสุด 100 รายการ · เลือกไว้แล้ว {selectedList.length} รายการ
          (รายการที่เลือกจะยังคงอยู่เมื่อเปลี่ยนคำค้น)
        </p>
        <div className="actions" style={{ marginBottom: 12 }}>
          <button
            type="button"
            disabled={!query.data?.rows.length}
            onClick={() =>
              setSelectedMap((prev) => {
                const next = { ...prev };
                for (const row of query.data?.rows ?? []) next[row.id] = row;
                return next;
              })
            }
          >
            เลือกทั้งหมดที่แสดง
          </button>
          <button type="button" disabled={selectedList.length === 0} onClick={() => setSelectedMap({})}>
            ยกเลิกการเลือกทั้งหมด
          </button>
        </div>
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState retry={() => void query.refetch()} />
        ) : !query.data?.rows.length ? (
          <EmptyState text="ไม่พบทรัพย์สินที่ตรงกับคำค้นหา" />
        ) : (
          query.data.rows.map((r) => (
            <label className="check-row" key={r.id}>
              <input
                type="checkbox"
                checked={Boolean(selectedMap[r.id])}
                onChange={() =>
                  setSelectedMap((prev) => {
                    const next = { ...prev };
                    if (next[r.id]) delete next[r.id];
                    else next[r.id] = r;
                    return next;
                  })
                }
              />
              {r.code} · {r.name}
            </label>
          ))
        )}
      </section>
      <div className={'label-grid label-grid-' + labelSize}>
        {selectedList.map((r) => (
          <QRLabel
            key={r.id}
            asset={r}
            size={labelSize}
            showBarcode={showBarcode}
            companyName={settings.data?.companyName}
          />
        ))}
      </div>
    </>
  );
}

const masterSectionIcon: Record<string, typeof Building2> = {
  organization: Building2,
  classification: FolderTree,
  operations: Wrench,
};

export function MasterData() {
  const { grants } = useAuth();
  const sections = masterDataSections
    .map((section) => ({
      ...section,
      items: section.keys
        .filter((k) => byKey[k] && can(grants, k, 'view'))
        .map((k) => byKey[k]),
    }))
    .filter((section) => section.items.length > 0);

  return (
    <>
      <PageHeader
        title="ข้อมูลหลัก"
        description="จัดการข้อมูลอ้างอิงและโครงสร้างองค์กร จัดหมวดหมู่ตามลักษณะการใช้งาน"
        breadcrumbs={[{ label: 'ตั้งค่าและผู้ดูแลระบบ' }, { label: 'ข้อมูลหลัก' }]}
      />
      {sections.length === 0 ? (
        <EmptyState text="คุณยังไม่มีสิทธิ์เข้าถึงข้อมูลหลักในหมวดใด" />
      ) : (
        sections.map((section) => {
          const Icon = masterSectionIcon[section.id] ?? Database;
          return (
            <section key={section.id} className="master-section">
              <div className="master-section-head">
                <div className="master-section-title">
                  <span className="master-section-icon">
                    <Icon size={17} />
                  </span>
                  <div>
                    <h2>{section.title}</h2>
                    <p>{section.description}</p>
                  </div>
                </div>
              </div>
              <div className="module-grid">
                {section.items.map((m) => (
                  <Link className="panel padded master-card" to={m.path} key={m.key}>
                    <div className="master-card-top">
                      <h3>{m.title}</h3>
                      <ArrowRight size={15} className="muted" />
                    </div>
                    <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>
                      จัดการข้อมูล{m.title}
                    </p>
                  </Link>
                ))}
              </div>
            </section>
          );
        })
      )}
    </>
  );
}
