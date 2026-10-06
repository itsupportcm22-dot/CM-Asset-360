import { useEffect, useRef, type ReactNode } from 'react';
import { X, AlertCircle, Inbox } from 'lucide-react';
export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        <p className="eyebrow">OPERATIONS / WORKSPACE</p>
        <h1>{title}</h1>
        {description && <p className="muted">{description}</p>}
      </div>
      <div className="actions">{children}</div>
    </header>
  );
}
export function StatusBadge({ value }: { value: unknown }) {
  const text = String(value ?? '—');
  return (
    <span
      className={
        'badge ' +
        (/active|completed|verified|resolved|on track|assigned/i.test(text)
          ? 'green'
          : /critical|breach|overdue|lost|disposed|cancel/i.test(text)
            ? 'red'
            : /progress|waiting|high|maintenance|risk|low stock/i.test(text)
              ? 'gold'
              : 'slate')
      }
    >
      {text}
    </span>
  );
}
export function EmptyState({
  text = 'No records found. Add a record or adjust your filters.',
}: {
  text?: string;
}) {
  return (
    <div className="empty">
      <Inbox size={28} />
      <p>{text}</p>
    </div>
  );
}
export function ErrorState({ retry }: { retry?: () => void }) {
  return (
    <div className="empty" role="alert">
      <AlertCircle />
      <p>Unable to load this data. Check your connection and permissions.</p>
      {retry && <button onClick={retry}>Try again</button>}
    </div>
  );
}
export function LoadingSkeleton() {
  return (
    <div className="skeleton" role="status" aria-label="Loading">
      <div />
      <div />
      <div />
    </div>
  );
}
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={onClose}>
      <div className="modal-head">
        <h2>{title}</h2>
        <button type="button" className="icon-button" aria-label="Close dialog" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function ConfirmDialog({
  title,
  message,
  onConfirm,
  onClose,
  busy = false,
}: {
  title: string;
  message: string;
  onConfirm: () => void;
  onClose: () => void;
  busy?: boolean;
}) {
  return (
    <Modal title={title} onClose={onClose}>
      <p>{message}</p>
      <div className="form-actions">
        <button onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button className="danger" onClick={onConfirm} disabled={busy}>
          {busy ? 'Working…' : 'Confirm'}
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
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon?: ReactNode;
}) {
  return (
    <article className="metric">
      <div className="metric-top">
        <span>{label}</span>
        {icon}
      </div>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </article>
  );
}
