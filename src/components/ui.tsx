import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { X, AlertCircle, Inbox } from 'lucide-react';
import { t } from '../lib/locale';

export type Crumb = { label: string; to?: string };

export function PageHeader({
  title,
  description,
  breadcrumbs,
  children,
}: {
  title: string;
  description?: string;
  breadcrumbs?: Crumb[];
  children?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        {breadcrumbs?.length ? (
          <nav className="eyebrow breadcrumb" aria-label="ตำแหน่งหน้า">
            {breadcrumbs.map((crumb, idx) => (
              <span key={crumb.label + idx}>
                {idx > 0 && ' / '}
                {crumb.to ? <Link to={crumb.to}>{crumb.label}</Link> : crumb.label}
              </span>
            ))}
          </nav>
        ) : (
          <p className="eyebrow">การดำเนินงาน / พื้นที่ทำงาน</p>
        )}
        <h1>{title}</h1>
        {description && <p className="muted">{description}</p>}
      </div>
      <div className="actions">{children}</div>
    </header>
  );
}

const statusTone: Record<string, 'green' | 'blue' | 'gold' | 'red' | 'slate'> = {
  // Green (healthy / done / approved)
  active: 'green',
  Active: 'green',
  Available: 'green',
  Approved: 'green',
  APPROVE: 'green',
  Completed: 'green',
  Verified: 'green',
  Resolved: 'green',
  'On Track': 'green',
  Finished: 'green',
  assigned: 'green',
  Assigned: 'green',
  Receive: 'green',
  Found: 'green',
  Imported: 'green',
  'Import Ready': 'green',
  // Blue (new / open / neutral active)
  New: 'blue',
  Open: 'blue',
  Acknowledged: 'blue',
  received: 'blue',
  'in stock': 'blue',
  Medium: 'blue',
  Return: 'blue',
  Updated: 'blue',
  'Import Done': 'blue',
  'Work Order assigned': 'blue',
  // Gold / Amber (warning / in progress / attention needed)
  Misplaced: 'gold',
  'under maintenance': 'gold',
  'In Progress': 'gold',
  'Waiting Parts': 'gold',
  'Waiting Vendor': 'gold',
  Pending: 'gold',
  loaned: 'gold',
  High: 'gold',
  'At Risk': 'gold',
  'SLA near breach': 'gold',
  'SLA near breach / breached': 'gold',
  'Low stock': 'gold',
  'Low Stock': 'gold',
  'Expiring soon': 'gold',
  'Warranty expiring': 'gold',
  'License expiring': 'gold',
  'Contract expiring': 'gold',
  'PM due': 'gold',
  Adjust: 'gold',
  // Red (critical / expired / overdue / failure)
  Critical: 'red',
  Breached: 'red',
  'SLA breached': 'red',
  'PM overdue': 'red',
  Expired: 'red',
  Rejected: 'red',
  REJECT: 'red',
  Missing: 'red',
  lost: 'red',
  damaged: 'red',
  disposed: 'red',
  Cancelled: 'red',
  DELETE: 'red',
  'Import Invalid': 'red',
  Issue: 'slate',
  retired: 'slate',
  Closed: 'slate',
  Low: 'slate',
  Ignored: 'slate',
  'Audit Pending': 'slate',
  'Import Pending': 'slate',
};

export function StatusBadge({ value }: { value: unknown }) {
  const text = String(value ?? '—');
  const tone =
    statusTone[text] ??
    (/overdue|breach|expired|critical|reject|lost|disposed|damaged|cancel/i.test(text)
      ? 'red'
      : /expiring|pending|progress|waiting|maintenance|risk|low stock|high/i.test(text)
        ? 'gold'
        : /active|approved|completed|verified|resolved|on track|available|assigned/i.test(text)
          ? 'green'
          : 'slate');
  return <span className={'badge ' + tone}>{t(text)}</span>;
}

export function EmptyState({
  text = 'ไม่พบรายการ กรุณาเพิ่มรายการหรือปรับตัวกรอง',
  children,
}: {
  text?: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <Inbox size={28} />
      <p>{text}</p>
      {children}
    </div>
  );
}

export function ErrorState({ retry }: { retry?: () => void }) {
  return (
    <div className="empty" role="alert">
      <AlertCircle />
      <p>โหลดข้อมูลไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อและสิทธิ์การใช้งาน</p>
      {retry && (
        <button type="button" onClick={retry}>
          ลองอีกครั้ง
        </button>
      )}
    </div>
  );
}

export function LoadingSkeleton() {
  return (
    <div className="skeleton" role="status" aria-label="กำลังโหลด">
      <div />
      <div />
      <div />
    </div>
  );
}

export function Modal({
  title,
  onClose,
  busy = false,
  children,
}: {
  title: string;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={headingId}
      onClick={(e) => {
        if (!busy && e.target === e.currentTarget) onClose();
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="modal-head">
        <h2 id={headingId}>{title}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label="ปิดหน้าต่าง"
          disabled={busy}
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>,
    document.body,
  );
}

export function ConfirmDialog({
  title,
  message,
  onConfirm,
  onClose,
  busy = false,
  children,
}: {
  title: string;
  message: string;
  onConfirm: () => void;
  onClose: () => void;
  busy?: boolean;
  children?: ReactNode;
}) {
  return (
    <Modal title={title} onClose={onClose} busy={busy}>
      <p>{message}</p>
      {children}
      <div className="form-actions">
        <button type="button" onClick={onClose} disabled={busy}>
          ยกเลิก
        </button>
        <button type="button" className="danger" onClick={onConfirm} disabled={busy}>
          {busy ? 'กำลังดำเนินการ…' : 'ยืนยัน'}
        </button>
      </div>
    </Modal>
  );
}

export function MetricCard({
  label,
  value,
  hint,
  icon,
  tone,
  progress,
  to,
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon?: ReactNode;
  tone?: 'default' | 'warn' | 'danger' | 'ok';
  progress?: number;
  to?: string;
}) {
  const showDot = tone === 'warn' || tone === 'danger' || tone === 'ok';
  const content = (
    <article className={'metric' + (tone && tone !== 'default' ? ' metric-' + tone : '')}>
      <div className="metric-top">
        <span className="metric-label">
          {showDot && <i className={'metric-dot dot-' + tone} aria-hidden="true" />}
          {t(label)}
        </span>
        {icon && <span className="metric-icon">{icon}</span>}
      </div>
      <strong>{value}</strong>
      {typeof progress === 'number' && (
        <div className="metric-bar" aria-hidden="true">
          <span style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} />
        </div>
      )}
      {hint && <small>{hint}</small>}
    </article>
  );
  return to ? (
    <Link className="metric-link" to={to}>
      {content}
    </Link>
  ) : (
    content
  );
}
