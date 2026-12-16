import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { X, AlertCircle, Inbox, Search } from 'lucide-react';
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
  'Stocktake Completed': 'green',
  Receive: 'green',
  Found: 'green',
  Imported: 'green',
  'Import Ready': 'green',
  // Blue (new / open / neutral active / assigned)
  assigned: 'blue',
  Assigned: 'blue',
  New: 'blue',
  Open: 'blue',
  'Stocktake Open': 'blue',
  Acknowledged: 'blue',
  received: 'blue',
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
  'Discovery Pending': 'gold',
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
  'in stock': 'slate',
  Issue: 'slate',
  retired: 'slate',
  Closed: 'slate',
  Low: 'slate',
  Ignored: 'slate',
  'Audit Pending': 'slate',
  'Import Pending': 'slate',
};

export function StatusBadge({ value, label }: { value: unknown; label?: string }) {
  const text = String(value ?? '—');
  const tone =
    statusTone[text] ??
    (/overdue|breach|expired|critical|reject|lost|disposed|damaged|cancel/i.test(text)
      ? 'red'
      : /expiring|pending|progress|waiting|maintenance|risk|low stock|high/i.test(text)
        ? 'gold'
        : /active|approved|completed|verified|resolved|on track|available/i.test(text)
          ? 'green'
          : /assigned/i.test(text)
            ? 'blue'
            : 'slate');
  return <span className={'badge ' + tone}>{label ?? t(text)}</span>;
}

export function SearchInput({
  value,
  onChange,
  placeholder = 'ค้นหา…',
  ariaLabel = 'ค้นหา',
  className = '',
  onKeyDown,
  inputRef,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  return (
    <label className={'search-input' + (className ? ' ' + className : '')}>
      <Search size={15} aria-hidden="true" />
      <input
        ref={inputRef}
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {value && (
        <button
          type="button"
          className="search-clear"
          aria-label="ล้างคำค้นหา"
          onClick={() => onChange('')}
        >
          <X size={14} />
        </button>
      )}
    </label>
  );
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

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

const openModalStack: string[] = [];

export function Modal({
  title,
  onClose,
  busy = false,
  size = 'md',
  children,
}: {
  title: string;
  onClose: () => void;
  busy?: boolean;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingId = useId();
  const modalId = useId();
  const onCloseRef = useRef(onClose);
  const busyRef = useRef(busy);
  const mouseDownBackdropRef = useRef(false);

  useEffect(() => {
    onCloseRef.current = onClose;
    busyRef.current = busy;
  }, [onClose, busy]);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    openModalStack.push(modalId);
    const prevOverflow = document.body.style.overflow;
    if (openModalStack.length === 1) {
      document.body.style.overflow = 'hidden';
    }

    const dialogEl = dialogRef.current;
    if (dialogEl) {
      const firstFocusable = dialogEl.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (firstFocusable ?? dialogEl).focus({ preventScroll: true });
    }

    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (openModalStack[openModalStack.length - 1] !== modalId) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!busyRef.current) onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const nodes = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => el.offsetParent !== null || el.getClientRects().length > 0);
        if (!nodes.length) {
          e.preventDefault();
          dialogRef.current.focus();
          return;
        }
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !dialogRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !dialogRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      const idx = openModalStack.lastIndexOf(modalId);
      if (idx >= 0) openModalStack.splice(idx, 1);
      if (openModalStack.length === 0) {
        document.body.style.overflow = prevOverflow;
      }
      if (previousFocus && typeof previousFocus.focus === 'function' && document.contains(previousFocus)) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [modalId]);

  return createPortal(
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        mouseDownBackdropRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const shouldClose = mouseDownBackdropRef.current && e.target === e.currentTarget;
        mouseDownBackdropRef.current = false;
        if (!busy && shouldClose) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className={'modal-dialog modal-' + size}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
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
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  title,
  message,
  onConfirm,
  onClose,
  busy = false,
  tone = 'danger',
  confirmLabel = 'ยืนยัน',
  children,
}: {
  title: string;
  message: string;
  onConfirm: () => void;
  onClose: () => void;
  busy?: boolean;
  tone?: 'danger' | 'primary';
  confirmLabel?: string;
  children?: ReactNode;
}) {
  return (
    <Modal title={title} onClose={onClose} busy={busy} size="sm">
      <p style={{ marginTop: 0 }}>{message}</p>
      {children}
      <div className="form-actions">
        <button type="button" onClick={onClose} disabled={busy}>
          ยกเลิก
        </button>
        <button type="button" className={tone} onClick={onConfirm} disabled={busy}>
          {busy ? 'กำลังดำเนินการ…' : confirmLabel}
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
