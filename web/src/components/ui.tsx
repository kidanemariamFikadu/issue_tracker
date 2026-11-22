import clsx from 'clsx';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { IssueStatus, Priority } from '../lib/types';
import { PRIORITY_LABELS, STATUS_LABELS } from '../lib/types';

/* ---------------------------------------------------------------------------
 * Buttons, cards, fields - the small set every screen draws from.
 * ------------------------------------------------------------------------- */

type ButtonProps = {
  children: ReactNode;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md';
} & React.ButtonHTMLAttributes<HTMLButtonElement>;

export function Button({
  children,
  variant = 'secondary',
  size = 'md',
  className,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      className={clsx(
        'inline-flex items-center justify-center gap-2 rounded-full font-medium transition',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1',
        'disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-sm',
        // Near-black at the shared 50% disabled opacity lands on a solid mid-grey
        // that reads as a filled button; 35% makes it plainly inert.
        variant === 'primary' &&
          'bg-primary text-primary-fg hover:bg-primary-hover disabled:opacity-[0.35] disabled:hover:bg-primary',
        variant === 'secondary' &&
          'border border-[#E3E8EB] bg-white text-slate-700 hover:border-slate-300 hover:text-slate-900',
        variant === 'danger' && 'bg-[#e11d48] text-white hover:bg-[#be123c]',
        variant === 'ghost' && 'text-slate-600 hover:bg-slate-100',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Card({
  title,
  action,
  children,
  className,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={clsx('rounded-[18px] border border-[#E3E8EB] bg-white', className)}
    >
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 px-5 pt-5">
          {typeof title === 'string' ? (
            <h2 className="text-base font-bold tracking-tight text-[#171717]">{title}</h2>
          ) : (
            title
          )}
          {action}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function Field({
  label,
  hint,
  error,
  required,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-baseline gap-1 text-sm font-semibold text-[#171717]">
        {label}
        {required && <span className="text-red-600">*</span>}
      </span>
      {children}
      {hint && !error && <span className="mt-1.5 block text-xs text-slate-500">{hint}</span>}
      {error && <span className="mt-1.5 block text-xs font-medium text-[#e11d48]">{error}</span>}
    </label>
  );
}

export const inputClass =
  'block w-full rounded-xl border border-[#E3E8EB] bg-white px-3.5 py-2.5 text-sm text-[#171717] ' +
  'placeholder:text-slate-400 transition focus:border-slate-400 focus:outline-none ' +
  'focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 ' +
  'disabled:bg-slate-50 disabled:text-slate-500';

export function Alert({
  tone = 'error',
  title,
  children,
}: {
  tone?: 'error' | 'warning' | 'info' | 'success';
  title?: string;
  children?: ReactNode;
}) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={clsx(
        'rounded-xl border px-4 py-3 text-sm',
        tone === 'error' && 'border-red-200 bg-red-50 text-red-800',
        tone === 'warning' && 'border-amber-200 bg-amber-50 text-amber-900',
        tone === 'info' && 'border-secondary bg-secondary-soft text-[#171717]',
        tone === 'success' && 'border-emerald-200 bg-emerald-50 text-emerald-800',
      )}
    >
      {title && <p className="font-semibold">{title}</p>}
      {children}
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * Status and priority chips - one definition, used by list, detail and reports.
 * ------------------------------------------------------------------------- */

export function StatusBadge({ status }: { status: IssueStatus }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset',
        status === 'open' && 'bg-blue-50 text-blue-700 ring-blue-200',
        status === 'in_progress' && 'bg-amber-50 text-amber-800 ring-amber-200',
        status === 'resolved' && 'bg-emerald-50 text-emerald-700 ring-emerald-200',
        status === 'closed' && 'bg-slate-100 text-slate-600 ring-slate-300',
      )}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: Priority }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset',
        priority === 'high' && 'bg-red-50 text-red-700 ring-red-200',
        priority === 'medium' && 'bg-orange-50 text-orange-700 ring-orange-200',
        priority === 'low' && 'bg-slate-50 text-slate-600 ring-slate-200',
        priority === 'not_set' && 'bg-white text-slate-400 ring-slate-200',
      )}
    >
      {PRIORITY_LABELS[priority]}
    </span>
  );
}

export function IssueLink({
  id,
  issueNumber,
  className,
}: {
  id: string;
  issueNumber: string;
  className?: string;
}) {
  return (
    <Link
      to={`/issues/${id}`}
      className={clsx('font-mono text-sm font-semibold text-secondary hover:underline', className)}
    >
      {issueNumber}
    </Link>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-4 py-10 text-center">
      <p className="text-sm font-semibold text-[#171717]">{title}</p>
      {children && <p className="mt-1 text-sm text-slate-500">{children}</p>}
    </div>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 px-4 py-10 text-sm text-slate-500">
      <span
        className="h-4 w-4 animate-spin rounded-full border-2 border-[#E3E8EB] border-t-primary"
        aria-hidden
      />
      {label}
    </div>
  );
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
