import clsx from 'clsx';
import type { ReactNode } from 'react';

/**
 * The design language, taken from the dashboard and written down once so every
 * other page can use it rather than re-deriving it.
 *
 * The dashboard set the reference: Geist, near-black ink rather than pure
 * black, generous 18px card corners on a single quiet border colour, pill
 * controls, and headings that carry the page instead of a bar of chrome.
 * Anything here that disagrees with the dashboard is a bug in here.
 */

/** The one border colour. Grey-blue, barely there, used for every edge. */
export const LINE = '#E3E8EB';

/** Near-black. Pure black is harsh against white at this size. */
export const INK = '#171717';

/** Accent colours, paired light-to-strong for badges and charts. */
export const C = {
  green: '#16a34a',
  greenSoft: '#dcfce7',
  /** Deprecated names, mapped to the brand's secondary colour (CSS variables; charts use useBrandColors). */
  indigo: 'var(--secondary)',
  indigoSoft: 'var(--secondary-soft)',
  orange: '#f97316',
  orangeSoft: '#ffedd5',
  lavender: '#8b5cf6',
  lavenderSoft: '#ede9fe',
  sky: '#0ea5e9',
  skySoft: '#e0f2fe',
  rose: '#e11d48',
  roseSoft: '#ffe4e6',
  gray: '#cbd5e1',
  axis: '#94a3b8',
} as const;

/** The card shell. Everything that sits on the page background uses it. */
export const card = 'rounded-[18px] border border-[#E3E8EB] bg-white';

/** The focus ring, on every interactive thing. */
export const focusRing =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1';

/**
 * The page shell: typeface, ink and the rhythm between blocks. Wrap a page in
 * this and its children inherit the dashboard's feel without repeating it.
 */
export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={clsx('pb-4 pt-2 text-[#171717]', className)}
      style={{ fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif" }}
    >
      <div className="space-y-5">{children}</div>
    </div>
  );
}

/**
 * The page header. The title does the work — large, tight, and followed by one
 * line of context rather than a toolbar.
 */
export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
      <div className="max-w-xl">
        <h1 className="text-3xl font-bold leading-[1.1] tracking-tight sm:text-[2.5rem]">
          {title}
        </h1>
        {subtitle && <p className="mt-3 text-[15px] text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-3">{actions}</div>}
    </header>
  );
}

/** A panel. `title` draws the header strip; without one it is a bare card. */
export function Panel({
  title,
  description,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={clsx(card, 'flex flex-col', className)}>
      {(title || action) && (
        <header className="flex items-start justify-between gap-3 px-5 pt-5">
          <div>
            {typeof title === 'string' ? (
              <h2 className="text-base font-bold tracking-tight">{title}</h2>
            ) : (
              title
            )}
            {description && <p className="mt-1 text-sm text-slate-500">{description}</p>}
          </div>
          {action}
        </header>
      )}
      <div className={clsx('p-5', bodyClassName)}>{children}</div>
    </section>
  );
}

/** The segmented pill control the dashboard uses for time period. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex rounded-full border border-[#E3E8EB] bg-white p-1"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={clsx(
            'rounded-full px-4 py-1.5 text-sm font-medium transition',
            focusRing,
            option.value === value
              ? 'bg-primary text-primary-fg'
              : 'text-slate-500 hover:text-slate-900',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** A standalone pill: a filter toggle, or a dropdown trigger. */
export function Pill({
  active,
  children,
  className,
  ...rest
}: { active?: boolean; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...rest}
      className={clsx(
        'inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-sm font-medium transition',
        focusRing,
        active
          ? 'border-transparent bg-primary text-primary-fg'
          : 'border-[#E3E8EB] bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900',
        className,
      )}
    >
      {children}
    </button>
  );
}

/** A label above a number, as the dashboard tiles use. */
export function Pair({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-0.5 text-2xl font-bold tracking-tight">{value}</p>
    </div>
  );
}

/** A soft round badge behind an icon or initial. */
export function IconBadge({ tone, children }: { tone: [string, string]; children: ReactNode }) {
  return (
    <span
      className="grid h-9 w-9 shrink-0 place-items-center rounded-full"
      style={{ background: tone[0], color: tone[1] }}
    >
      {children}
    </span>
  );
}

/** A quiet chip for a count or a short label beside a heading. */
export function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center rounded-full border border-[#E3E8EB] px-2.5 py-0.5 text-xs font-medium text-slate-600',
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Table styling, so every table on every page reads the same. */
export const table = {
  wrap: '-mx-5 overflow-x-auto px-5',
  head: 'border-b border-[#E3E8EB] text-left text-[11px] uppercase tracking-[0.08em] text-slate-500',
  headCell: 'pb-2 pr-3 font-semibold',
  body: 'divide-y divide-[#E3E8EB]',
  row: 'transition hover:bg-slate-50/70',
  cell: 'py-3 pr-3 align-top',
} as const;

/** Form inputs, matching the pill controls rather than the old boxy ones. */
export const field =
  'block w-full rounded-xl border border-[#E3E8EB] bg-white px-3.5 py-2.5 text-sm text-[#171717] ' +
  'placeholder:text-slate-400 transition focus:border-slate-400 focus:outline-none ' +
  'focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 ' +
  'disabled:bg-slate-50 disabled:text-slate-500';

export const fieldLabel = 'mb-1.5 block text-sm font-semibold text-[#171717]';
export const fieldHint = 'mt-1.5 block text-xs text-slate-500';
