import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { Modal, ErrorState, LoadingSkeleton } from './ui';
import { parseChecklistEntries } from './PMChecklist';
import { all, getMany, list } from '../services/data';
import { useSystemSettings } from '../services/settings';
import { displayValue, fieldLabel, formatDate, t } from '../lib/locale';
import { money, theme } from '../lib/theme';
import type { Module, Row } from '../types/domain';

export function PrintDocumentModal({
  kind,
  row,
  labels,
  onClose,
}: {
  kind: 'handover' | 'work_order';
  row: Row;
  labels: Record<string, Record<string, string>>;
  onClose: () => void;
}) {
  const settings = useSystemSettings();
  const company = settings.data?.companyName ?? 'CM Asset 360';

  const partsQuery = useQuery({
    queryKey: ['print-wo-parts', row.id],
    enabled: kind === 'work_order',
    queryFn: async () => {
      const tx = await list('inventory_transactions', {
        filters: { work_order_id: row.id },
        size: 100,
      });
      const partIds = tx.rows.map((r) => String(r.part_id ?? '')).filter(Boolean);
      const parts = partIds.length ? await getMany('spare_parts', partIds) : [];
      const partMap = Object.fromEntries(parts.map((p) => [p.id, p]));
      return tx.rows.map(
        (r): Row => ({
          ...r,
          part_name: partMap[String(r.part_id)]?.name ?? r.part_id,
          part_code: partMap[String(r.part_id)]?.code ?? '',
        }),
      );
    },
  });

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

  function triggerPrint() {
    document.body.dataset.printMode = 'doc';
    window.print();
  }

  const labelVal = (key: string) => {
    const raw = row[key];
    if (!raw) return '—';
    return labels[key]?.[String(raw)] ?? String(raw);
  };

  return (
    <Modal
      title={kind === 'handover' ? 'ตัวอย่างเอกสาร · ใบส่งมอบ / รับคืนทรัพย์สิน' : 'ตัวอย่างเอกสาร · ใบงานซ่อมบำรุง'}
      onClose={onClose}
    >
      <div className="print-doc-sheet">
        <header className="print-doc-header">
          <div className="print-doc-brand">
            <img src={theme.logo} alt={company} className="print-doc-logo" />
            <div>
              <strong>{company}</strong>
              <p className="muted">ระบบจัดการทรัพย์สินและซ่อมบำรุงองค์กร</p>
            </div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <h3>{kind === 'handover' ? 'ใบส่งมอบ / รับคืนทรัพย์สิน' : 'ใบงานซ่อมบำรุง (Work Order)'}</h3>
            <p>เลขที่เอกสาร: {String(row.code ?? row.id.slice(0, 8).toUpperCase())}</p>
            <p>วันที่พิมพ์: {formatDate(new Date().toISOString())}</p>
          </div>
        </header>

        {kind === 'handover' ? (
          <>
            <table className="print-doc-table">
              <tbody>
                <tr>
                  <th>รหัสทรัพย์สิน</th>
                  <td>{String(row.code ?? '—')}</td>
                  <th>หมายเลขเครื่อง (S/N)</th>
                  <td>{String(row.serial_number ?? '—')}</td>
                </tr>
                <tr>
                  <th>ชื่อทรัพย์สิน</th>
                  <td colSpan={3}>{String(row.name ?? '—')}</td>
                </tr>
                <tr>
                  <th>หมวดหมู่</th>
                  <td>{labelVal('category_id')}</td>
                  <th>ยี่ห้อ / รุ่น</th>
                  <td>
                    {labelVal('brand_id')} / {labelVal('model_id')}
                  </td>
                </tr>
                <tr>
                  <th>ผู้รับมอบหมาย</th>
                  <td>{labelVal('employee_id')}</td>
                  <th>ผู้ดูแลทรัพย์สิน</th>
                  <td>{labelVal('custodian_id')}</td>
                </tr>
                <tr>
                  <th>แผนก</th>
                  <td>{labelVal('department_id')}</td>
                  <th>สถานที่ติดตั้ง</th>
                  <td>{labelVal('location_id')}</td>
                </tr>
                <tr>
                  <th>สถานะปัจจุบัน</th>
                  <td>{t(String(row.status ?? '—'))}</td>
                  <th>วันที่ซื้อ / ราคา</th>
                  <td>
                    {formatDate(row.purchase_date)} ·{' '}
                    {row.purchase_price != null ? money(Number(row.purchase_price)) : '—'}
                  </td>
                </tr>
              </tbody>
            </table>
            <div className="print-doc-terms">
              <strong>เงื่อนไขการรับมอบทรัพย์สิน:</strong>
              <p>
                ข้าพเจ้าได้รับมอบทรัพย์สินตามรายการข้างต้นในสภาพเรียบร้อย
                และตกลงจะดูแลรักษาใช้งานตามวัตถุประสงค์ของบริษัท
                หากเกิดความชำรุด สูญหาย หรือเมื่อสิ้นสุดการใช้งาน จะแจ้งหน่วยงานที่รับผิดชอบและส่งคืนทันที
              </p>
            </div>
            <div className="print-doc-signatures">
              <div>
                <div className="sig-line" />
                <p>ผู้ส่งมอบทรัพย์สิน</p>
                <small>วันที่ ____ / ____ / ________</small>
              </div>
              <div>
                <div className="sig-line" />
                <p>ผู้รับมอบทรัพย์สิน ({labelVal('employee_id')})</p>
                <small>วันที่ ____ / ____ / ________</small>
              </div>
              <div>
                <div className="sig-line" />
                <p>ผู้อนุมัติ / หัวหน้างาน</p>
                <small>วันที่ ____ / ____ / ________</small>
              </div>
            </div>
          </>
        ) : (
          <>
            <table className="print-doc-table">
              <tbody>
                <tr>
                  <th>เลขที่ใบงาน</th>
                  <td>{String(row.code ?? '—')}</td>
                  <th>สถานะ / ความเร่งด่วน</th>
                  <td>
                    {t(String(row.status ?? '—'))} / {t(String(row.priority ?? '—'))}
                  </td>
                </tr>
                <tr>
                  <th>ทรัพย์สิน</th>
                  <td>{labelVal('asset_id')}</td>
                  <th>ช่างผู้รับผิดชอบ</th>
                  <td>{labelVal('technician_id')}</td>
                </tr>
                <tr>
                  <th>วันที่นัดหมาย</th>
                  <td>{formatDate(row.scheduled_date)}</td>
                  <th>ผู้ให้บริการภายนอก</th>
                  <td>{labelVal('vendor_id')}</td>
                </tr>
                <tr>
                  <th>เวลาเริ่มงาน</th>
                  <td>{formatDate(row.started_at, true)}</td>
                  <th>เวลาสิ้นสุดงาน</th>
                  <td>{formatDate(row.finished_at, true)}</td>
                </tr>
                <tr>
                  <th>ชั่วโมงทำงาน / หยุดเครื่อง</th>
                  <td colSpan={3}>
                    ทำงาน {Number(row.labor_hours ?? 0)} ชม. · หยุดใช้งาน{' '}
                    {Number(row.downtime_hours ?? 0)} ชม.
                  </td>
                </tr>
              </tbody>
            </table>

            {(() => {
              const entries = parseChecklistEntries(row.checklist_text, row.checklist_results);
              if (!entries.length) return null;
              const statusLabel: Record<string, string> = {
                pass: 'ผ่าน',
                fail: 'ไม่ผ่าน / พบปัญหา',
                na: 'ไม่เกี่ยวข้อง',
                pending: 'รอตรวจ',
              };
              return (
                <div className="print-doc-box">
                  <strong>รายการตรวจสอบ (PM Checklist)</strong>
                  <table className="print-doc-table" style={{ marginTop: 6, marginBottom: 0 }}>
                    <thead>
                      <tr>
                        <th style={{ width: 32 }}>#</th>
                        <th>รายการตรวจสอบ</th>
                        <th style={{ width: 110 }}>ผลตรวจ</th>
                        <th style={{ width: 110 }}>ค่าที่วัดได้</th>
                        <th>หมายเหตุ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {entries.map((entry, idx) => (
                        <tr key={entry.item + idx}>
                          <td>{idx + 1}</td>
                          <td>{entry.item}</td>
                          <td>{statusLabel[entry.status] ?? entry.status}</td>
                          <td>{entry.reading || '—'}</td>
                          <td>{entry.note || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })()}
            <div className="print-doc-box">
              <strong>รายละเอียดการซ่อม / สาเหตุหลัก / การแก้ไข</strong>
              <p>รายละเอียดการซ่อม: {String(row.repair_details ?? '—')}</p>
              {row.root_cause && <p>สาเหตุหลัก: {String(row.root_cause)}</p>}
              {row.corrective_action && <p>การแก้ไข: {String(row.corrective_action)}</p>}
              {row.preventive_action && <p>การป้องกัน: {String(row.preventive_action)}</p>}
            </div>

            {partsQuery.data && partsQuery.data.length > 0 && (
              <div className="print-doc-box">
                <strong>รายการอะไหล่ที่เบิกใช้</strong>
                <table className="print-doc-table">
                  <thead>
                    <tr>
                      <th>รหัส</th>
                      <th>ชื่ออะไหล่</th>
                      <th>ประเภท</th>
                      <th>จำนวน</th>
                      <th>ต้นทุนต่อหน่วย</th>
                      <th>รวม</th>
                    </tr>
                  </thead>
                  <tbody>
                    {partsQuery.data.map((p) => (
                      <tr key={p.id}>
                        <td>{String(p.part_code)}</td>
                        <td>{String(p.part_name)}</td>
                        <td>{t(String(p.kind))}</td>
                        <td>{String(p.quantity)}</td>
                        <td>{money(Number(p.unit_cost ?? 0), 2)}</td>
                        <td>{money(Number(p.quantity) * Number(p.unit_cost ?? 0), 2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <table className="print-doc-table">
              <tbody>
                <tr>
                  <th>ค่าอะไหล่</th>
                  <td>{money(Number(row.parts_cost ?? 0), 2)}</td>
                  <th>ค่าซ่อม / ค่าแรง</th>
                  <td>
                    {money(Number(row.repair_cost ?? 0), 2)} /{' '}
                    {money(Number(row.labor_cost ?? 0), 2)}
                  </td>
                  <th>ค่าใช้จ่ายรวม</th>
                  <td>
                    <strong>
                      {money(
                        Number(
                          row.total_cost ??
                            Number(row.parts_cost ?? 0) +
                              Number(row.repair_cost ?? 0) +
                              Number(row.labor_cost ?? 0),
                        ),
                        2,
                      )}
                    </strong>
                  </td>
                </tr>
              </tbody>
            </table>

            <div className="print-doc-signatures">
              <div>
                <div className="sig-line" />
                <p>ช่างผู้ปฏิบัติงาน ({labelVal('technician_id')})</p>
                <small>วันที่ ____ / ____ / ________</small>
              </div>
              <div>
                <div className="sig-line" />
                <p>ผู้ตรวจรับงาน / หัวหน้างาน</p>
                <small>วันที่ ____ / ____ / ________</small>
              </div>
            </div>
          </>
        )}
      </div>

      <div className="form-actions no-print">
        <button type="button" onClick={onClose}>
          ปิด
        </button>
        <button type="button" className="primary" onClick={triggerPrint}>
          <Printer size={16} />
          พิมพ์ / บันทึกเป็น PDF
        </button>
      </div>
    </Modal>
  );
}

export function PrintListModal({
  module,
  columns,
  options,
  filterSummary,
  onClose,
}: {
  module: Module;
  columns: string[];
  options: Parameters<typeof list>[1];
  filterSummary: string[];
  onClose: () => void;
}) {
  const settings = useSystemSettings();
  const company = settings.data?.companyName ?? 'CM Asset 360';

  const visibleFields = columns
    .map((key) => module.fields.find((f) => f.key === key))
    .filter((f): f is NonNullable<typeof f> => Boolean(f));

  const dataQuery = useQuery({
    queryKey: ['print-list', module.key, columns.join(','), options],
    queryFn: async () => {
      const rows = await all(module.key, options);
      const refFields = visibleFields.filter((f) => f.ref);
      const uniqueRefs = [...new Set(refFields.map((f) => f.ref!))];
      const labelMaps: Record<string, Record<string, string>> = {};

      await Promise.all(
        uniqueRefs.map(async (ref) => {
          const ids = new Set<string>();
          for (const field of refFields.filter((f) => f.ref === ref)) {
            for (const row of rows) {
              const val = row[field.key];
              if (val && typeof val === 'string') ids.add(val);
            }
          }
          if (!ids.size) return;
          const fetched = await getMany(ref, [...ids]);
          labelMaps[ref] = Object.fromEntries(
            fetched.map((item) => [
              item.id,
              String(item.name ?? item.code ?? item.description ?? item.id),
            ]),
          );
        }),
      );

      return { rows, labelMaps };
    },
  });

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

  function triggerPrint() {
    document.body.dataset.printMode = 'doc';
    window.print();
  }

  const rows = dataQuery.data?.rows ?? [];
  const labelMaps = dataQuery.data?.labelMaps ?? {};

  return (
    <Modal title={`ตัวอย่างก่อนพิมพ์ · ${module.title}`} onClose={onClose}>
      {dataQuery.isPending ? (
        <LoadingSkeleton />
      ) : dataQuery.isError ? (
        <ErrorState retry={() => void dataQuery.refetch()} />
      ) : (
        <div className="print-doc-sheet print-list-sheet">
          <header className="print-doc-header">
            <div className="print-doc-brand">
              <img src={theme.logo} alt={company} className="print-doc-logo" />
              <div>
                <strong>{company}</strong>
                <p className="muted">ระบบจัดการทรัพย์สินและซ่อมบำรุงองค์กร</p>
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <h3>รายงาน{module.title}</h3>
              <p>วันที่พิมพ์: {formatDate(new Date().toISOString())}</p>
              <p>จำนวนทั้งหมด: {rows.length.toLocaleString('th-TH')} รายการ</p>
            </div>
          </header>

          <div className="print-list-filters">
            <strong>เงื่อนไขการกรอง: </strong>
            {filterSummary.length > 0 ? filterSummary.join(' · ') : 'ทั้งหมด (ไม่ระบุตัวกรอง)'}
          </div>

          {rows.length === 0 ? (
            <p className="muted" style={{ textAlign: 'center', padding: '24px 0' }}>
              ไม่พบรายการที่ตรงกับเงื่อนไขการกรอง
            </p>
          ) : (
            <div className="print-list-table-wrap">
              <table className="print-doc-table print-list-table">
                <thead>
                  <tr>
                    <th style={{ width: 46, textAlign: 'center' }}>ลำดับ</th>
                    {columns.map((key) => (
                      <th key={key}>{fieldLabel(key, module.fields)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, idx) => (
                    <tr key={row.id}>
                      <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                      {columns.map((key) => {
                        const field = module.fields.find((f) => f.key === key);
                        const raw = row[key];
                        const text =
                          field?.ref && raw && typeof raw === 'string'
                            ? (labelMaps[field.ref]?.[raw] ?? raw)
                            : displayValue(key, raw, module.key);
                        return <td key={key}>{text}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="form-actions no-print">
        <button type="button" onClick={onClose}>
          ปิด
        </button>
        <button
          type="button"
          className="primary"
          disabled={dataQuery.isPending || dataQuery.isError || rows.length === 0}
          onClick={triggerPrint}
        >
          <Printer size={16} />
          พิมพ์ / บันทึกเป็น PDF ({rows.length.toLocaleString('th-TH')} รายการ)
        </button>
      </div>
    </Modal>
  );
}
