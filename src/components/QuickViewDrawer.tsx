import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Check, Copy, Download, ExternalLink, Monitor, Pencil, Wrench, X } from 'lucide-react';
import { toast } from 'sonner';
import type { Module, Row } from '../types/domain';
import { displayValue } from '../lib/locale';
import { copyText } from '../lib/clipboard';
import { subnetPrefixOf } from '../lib/monitor';
import { downloadRdpFile } from './ItQuickTools';
import { StatusBadge } from './ui';
import { useLabels } from '../services/labels';

export function QuickViewDrawer({
  module,
  row,
  labels,
  canEdit,
  onClose,
  onEdit,
  onQuickRepair,
}: {
  module: Module;
  row: Row | null;
  labels: Record<string, Record<string, string>>;
  canEdit: boolean;
  onClose: () => void;
  onEdit?: (row: Row) => void;
  onQuickRepair?: (row: Row) => void;
}) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const fullLabels = useLabels(module, row ? [row] : [], false);
  const drawerRef = useRef<HTMLElement>(null);
  const titleId = useId();
  const location = useLocation();
  const returnTo = location.pathname + location.search;

  useEffect(() => {
    if (!row) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const el = drawerRef.current;
    if (el) {
      const first = el.querySelector<HTMLElement>('button:not([disabled]), a[href]');
      (first ?? el).focus({ preventScroll: true });
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'Tab' && drawerRef.current) {
        const nodes = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (!nodes.length) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (event.shiftKey) {
          if (!active || active === first || !drawerRef.current.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !drawerRef.current.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      if (prevFocus && typeof prevFocus.focus === 'function' && document.contains(prevFocus)) {
        prevFocus.focus({ preventScroll: true });
      }
    };
  }, [row, onClose]);

  useEffect(() => {
    if (!copiedKey) return;
    const timer = setTimeout(() => setCopiedKey(null), 1600);
    return () => clearTimeout(timer);
  }, [copiedKey]);

  if (!row) return null;

  const title = displayValue('name', row.name ?? row.code ?? module.singular, module.key);
  const ip = String(row.ip_address ?? '').trim();
  const serial = String(row.serial_number ?? '').trim();
  const hostname = String(row.hostname ?? '').trim();
  const subnet = ip ? subnetPrefixOf(ip) : null;

  const populatedFields = module.fields.filter((f) => {
    const val = row[f.key];
    return val !== null && val !== undefined && val !== '';
  });

  async function copyQuick(key: string, value: string, label: string) {
    try {
      await copyText(value);
      setCopiedKey(key);
      toast.success(`คัดลอก ${label}: ${value}`);
    } catch {
      toast.error('ไม่สามารถคัดลอกได้');
    }
  }

  return (
    <div
      className="drawer-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        ref={drawerRef}
        className="quick-drawer panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="drawer-head">
          <div className="drawer-head-main">
            <span className="eyebrow">
              {module.title}
              {row.code ? ` · ${String(row.code)}` : ''}
            </span>
            <h2 id={titleId}>{title}</h2>
            <div className="drawer-badges">
              {row.status !== undefined && row.status !== null && row.status !== '' && (
                <StatusBadge value={row.status} />
              )}
              {row.priority !== undefined && row.priority !== null && row.priority !== '' && (
                <StatusBadge value={row.priority} />
              )}
              {row.approval_status !== undefined &&
                row.approval_status !== null &&
                row.approval_status !== '' && <StatusBadge value={row.approval_status} />}
            </div>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="ปิดแผงดูข้อมูลด่วน"
            onClick={onClose}
          >
            <X size={17} />
          </button>
        </header>

        {module.key === 'assets' && (ip || serial || hostname) && (
          <div className="drawer-it-strip">
            <div className="it-copy-chips">
              {ip && (
                <button
                  type="button"
                  className={'copy-chip' + (copiedKey === 'ip' ? ' copied' : '')}
                  onClick={() => void copyQuick('ip', ip, 'ที่อยู่ IP')}
                >
                  IP: {ip}
                  {copiedKey === 'ip' ? <Check size={12} /> : <Copy size={12} />}
                </button>
              )}
              {serial && (
                <button
                  type="button"
                  className={'copy-chip' + (copiedKey === 'sn' ? ' copied' : '')}
                  onClick={() => void copyQuick('sn', serial, 'หมายเลขเครื่อง')}
                >
                  S/N: {serial}
                  {copiedKey === 'sn' ? <Check size={12} /> : <Copy size={12} />}
                </button>
              )}
              {hostname && (
                <button
                  type="button"
                  className={'copy-chip' + (copiedKey === 'host' ? ' copied' : '')}
                  onClick={() => void copyQuick('host', hostname, 'ชื่อเครื่อง')}
                >
                  {hostname}
                  {copiedKey === 'host' ? <Check size={12} /> : <Copy size={12} />}
                </button>
              )}
            </div>
            {ip && (
              <div className="actions" style={{ marginTop: 8 }}>
                <button
                  type="button"
                  onClick={() => {
                    downloadRdpFile(ip, hostname || String(row.code ?? ip));
                    toast.success(`ดาวน์โหลดไฟล์รีโมต ${ip}.rdp แล้ว`);
                  }}
                >
                  <Download size={13} />
                  รีโมต (.rdp)
                </button>
                {subnet && (
                  <Link
                    className="button"
                    to={`/monitor?subnet=${encodeURIComponent(subnet)}`}
                    onClick={onClose}
                  >
                    <Monitor size={13} />
                    มอนิเตอร์วง {subnet}.x
                  </Link>
                )}
              </div>
            )}
          </div>
        )}

        <div className="drawer-body">
          <dl className="drawer-dl">
            {populatedFields.map((f) => (
              <div key={f.key} className="drawer-field">
                <dt>{f.label}</dt>
                <dd>
                  {fullLabels[f.key]?.[String(row[f.key])] ??
                    labels[f.key]?.[String(row[f.key])] ??
                    displayValue(f.key, row[f.key], module.key)}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <footer className="drawer-foot">
          {module.key === 'assets' && onQuickRepair && row.status !== 'disposed' && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onQuickRepair(row);
              }}
            >
              <Wrench size={14} />
              แจ้งซ่อมด่วน
            </button>
          )}
          {canEdit && onEdit && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onEdit(row);
              }}
            >
              <Pencil size={14} />
              แก้ไขรายการ
            </button>
          )}
          <Link
            className="button primary"
            to={module.path + '/' + row.id}
            state={{ returnTo }}
            onClick={onClose}
          >
            เปิดหน้าเต็ม
            <ExternalLink size={14} />
          </Link>
        </footer>
      </aside>
    </div>
  );
}
