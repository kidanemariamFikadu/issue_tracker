import '@fontsource-variable/geist';
import clsx from 'clsx';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, query } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import { issueListLink } from '../lib/issue-links';
import { Spinner } from '../components/ui';
import type { Application, IssueListItem, IssueStatus, Priority } from '../lib/types';
import { PRIORITY_LABELS, STATUS_LABELS } from '../lib/types';

/* ---------------------------------------------------------------------------
 * The shape of GET /api/dashboard. Every figure is scoped to what the viewer
 * may see (Q2); the window defaults to FR-6.1's last 7 days.
 * ------------------------------------------------------------------------- */

type Period = 'week' | 'month' | 'year';
type StatusCounts = Record<IssueStatus, number>;

type Dashboard = {
  period: Period;
  window: { since: string; until: string; granularity: 'day' | 'month'; days: number };
  created: number;
  byStatus: StatusCounts;
  trend: { start: string; created: number; resolved: number }[];
  breakdown: {
    priority: Record<Priority, number>;
    source: { staff: number; embed: number };
    application: { id: number; name: string; count: number }[];
  };
  triage: {
    open: number;
    needsTriage: number;
    unassigned: number;
    priorityNotSet: number;
    overdue: number;
    openByPriority: Record<Priority, number>;
    trend: number[];
  };
  resolution: { resolved: number; medianHours: number | null; previousMedianHours: number | null };
  inApp: {
    created: number;
    reporters: number;
    applications: number;
    byStatus: StatusCounts;
    trend: number[];
  };
  mine: {
    scope: 'assigned' | 'reported';
    total: number;
    byStatus: StatusCounts;
    highOpen: number;
    oldestOpenDays: number | null;
    following: number;
  };
  recent: IssueListItem[];
};

/* ---------------------------------------------------------------------------
 * Visual language: light, flat, thin 1px borders, no shadows, big numbers.
 * Green carries "created" and positive change, indigo the second series and
 * orange secondary or warning values. These carry meaning, so they are fixed
 * (FR-8.8): only links, highlights and the banners follow the brand's
 * secondary colour, through the `secondary` tokens.
 * ------------------------------------------------------------------------- */

const C = {
  green: '#16a34a',
  greenSoft: '#dcfce7',
  indigo: '#4f46e5',
  indigoSoft: '#e0e7ff',
  orange: '#f97316',
  orangeSoft: '#ffedd5',
  lavender: '#8b5cf6',
  lavenderSoft: '#ede9fe',
  sky: '#0ea5e9',
  gray: '#cbd5e1',
  axis: '#94a3b8',
};

const BANNER_GRADIENT =
  'linear-gradient(135deg, color-mix(in srgb, var(--secondary) 55%, #000000) 0%, var(--secondary) 100%)';

const PERIOD_LABEL: Record<Period, string> = { week: 'Week', month: 'Month', year: 'Year' };
const PERIOD_NOUN: Record<Period, string> = {
  week: 'this week',
  month: 'in the last 30 days',
  year: 'in the last 12 months',
};

const card = 'rounded-[18px] border border-[#E3E8EB] bg-white';
const eyebrow = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500';

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

function duration(hours: number | null): string {
  if (hours === null) return '—';
  if (hours < 1) return '< 1 h';
  if (hours < 48) return `${Math.round(hours)} h`;
  return `${(hours / 24).toFixed(1)} days`;
}

/** FR-6.1 to FR-6.7 - the landing dashboard. */
export function DashboardPage() {
  const { session } = useAuth();
  // The view is shareable, like the issue list (FR-4.4).
  const [params, setParams] = useSearchParams();
  const period = (['week', 'month', 'year'] as const).includes(params.get('period') as Period)
    ? (params.get('period') as Period)
    : 'week';
  const applicationId = Number(params.get('applicationId')) || undefined;

  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', period, applicationId ?? 'all'],
    queryFn: () => api.get<Dashboard>(`/dashboard${query({ period, applicationId })}`),
    placeholderData: (previous) => previous,
  });

  const applications = useQuery({
    queryKey: ['applications'],
    queryFn: () => api.get<{ data: Application[] }>('/applications'),
  });

  function update(next: { period?: Period; applicationId?: number | null }) {
    const merged = new URLSearchParams(params);
    if (next.period) {
      if (next.period === 'week') merged.delete('period');
      else merged.set('period', next.period);
    }
    if (next.applicationId !== undefined) {
      if (next.applicationId === null) merged.delete('applicationId');
      else merged.set('applicationId', String(next.applicationId));
    }
    setParams(merged, { replace: true });
  }

  if (isLoading && !data) return <Spinner label="Loading your dashboard" />;
  if (!data) return null;

  const firstName = session!.user.name.split(' ')[0];
  const selectedApp = applications.data?.data.find((a) => a.id === applicationId);

  return (
    <div
      className="pb-4 pt-2 text-[#171717]"
      style={{ fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif" }}
    >
      <div className="space-y-5">
        {/* Page header */}
        <header className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-xl">
            <h1 className="text-3xl font-bold leading-[1.1] tracking-tight sm:text-[2.5rem]">
              Hi {firstName}, here's how your issues are moving
            </h1>
            <p className="mt-3 text-[15px] text-slate-500">
              {format(new Date(data.window.since), 'd MMM')} –{' '}
              {format(new Date(data.window.until), 'd MMM yyyy')}
              {selectedApp ? ` · ${selectedApp.name}` : ' · every application you can see'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <ApplicationFilter
              applications={applications.data?.data ?? []}
              selected={selectedApp}
              onSelect={(id) => update({ applicationId: id })}
            />
            <Segmented
              label="Time period"
              value={period}
              options={(['week', 'month', 'year'] as const).map((p) => ({
                value: p,
                label: PERIOD_LABEL[p],
              }))}
              onChange={(p) => update({ period: p })}
            />
          </div>
        </header>

        <KpiStrip data={data} applicationId={applicationId} />

        <div className="grid gap-5 lg:grid-cols-3">
          <TrendCard data={data} className="lg:col-span-2" />
          <BreakdownCard data={data} />
        </div>

        <TriageBanner data={data} />
        <InAppBanner data={data} />

        <div className="grid gap-5 lg:grid-cols-5">
          <RecentCard
            issues={data.recent}
            allHref={issueListLink({ applicationId })}
            className="lg:col-span-3"
          />
          <QueueCard mine={data.mine} applicationId={applicationId} className="lg:col-span-2" />
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * Header controls
 * ------------------------------------------------------------------------- */

function Segmented<T extends string>({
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
            'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1',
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

function ApplicationFilter({
  applications,
  selected,
  onSelect,
}: {
  applications: Application[];
  selected: Application | undefined;
  onSelect: (id: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const choose = (id: number | null) => {
    onSelect(id);
    setOpen(false);
  };

  return (
    <div className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 rounded-full border border-[#E3E8EB] bg-white py-2 pl-3.5 pr-3 text-sm font-medium hover:border-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <SlidersIcon />
        Filters
        <span className="max-w-[10rem] truncate rounded-full bg-secondary-soft px-2 py-0.5 text-xs font-semibold text-secondary">
          {selected?.name ?? 'All'}
        </span>
        <ChevronIcon />
      </button>

      {open && (
        <>
          <button
            type="button"
            aria-label="Close filters"
            className="fixed inset-0 z-10 cursor-default"
            onClick={() => setOpen(false)}
          />
          <ul
            role="listbox"
            aria-label="Application"
            className="absolute right-0 z-20 mt-2 max-h-72 w-64 overflow-auto rounded-xl border border-[#E3E8EB] bg-white py-1.5"
          >
            <FilterOption active={!selected} onClick={() => choose(null)}>
              All applications
            </FilterOption>
            {applications.map((app) => (
              <FilterOption
                key={app.id}
                active={selected?.id === app.id}
                onClick={() => choose(app.id)}
              >
                {app.name}
              </FilterOption>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function FilterOption({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <li role="option" aria-selected={active}>
      <button
        type="button"
        onClick={onClick}
        className={clsx(
          'flex w-full items-center justify-between px-3.5 py-2 text-left text-sm hover:bg-slate-50',
          active && 'font-semibold text-secondary',
        )}
      >
        {children}
        {active && <span aria-hidden>✓</span>}
      </button>
    </li>
  );
}

/* ---------------------------------------------------------------------------
 * Row 1 - FR-6.1: the total, and counts by current status.
 * ------------------------------------------------------------------------- */

function KpiStrip({ data, applicationId }: { data: Dashboard; applicationId: number | undefined }) {
  const done = data.byStatus.resolved + data.byStatus.closed;
  // FR-6.1 - each count opens the list filtered to what it counted.
  const list = (status?: string) =>
    issueListLink({ applicationId, createdSince: data.window.since, status });
  const cells = [
    {
      label: 'Created',
      value: data.created,
      caption: `new issues ${PERIOD_NOUN[data.period]}`,
      to: list(),
      tone: [C.greenSoft, C.green],
      icon: <PlusIcon />,
    },
    {
      label: 'Open',
      value: data.byStatus.open,
      caption: 'of those, not started',
      to: list('open'),
      tone: [C.indigoSoft, C.indigo],
      icon: <InboxIcon />,
    },
    {
      label: 'In progress',
      value: data.byStatus.in_progress,
      caption: 'of those, being worked on',
      to: list('in_progress'),
      tone: [C.orangeSoft, C.orange],
      icon: <ClockIcon />,
    },
    {
      label: 'Done',
      value: done,
      caption: `${data.byStatus.resolved} resolved · ${data.byStatus.closed} closed`,
      to: list('done'),
      tone: [C.lavenderSoft, C.lavender],
      icon: <CheckIcon />,
    },
  ];

  return (
    <section
      aria-label="Issues at a glance"
      className={clsx(card, 'grid grid-cols-2 lg:grid-cols-4')}
    >
      {cells.map((cell, i) => (
        <Link
          key={cell.label}
          to={cell.to}
          className={clsx(
            'group p-6 transition hover:bg-slate-50/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
            i % 2 === 1 && 'border-l border-[#E3E8EB]',
            i >= 2 && 'border-t border-[#E3E8EB] lg:border-t-0',
            i === 2 && 'lg:border-l',
            i === 0 && 'rounded-l-[18px]',
          )}
        >
          <div className="flex items-start justify-between">
            <p className={eyebrow}>{cell.label}</p>
            <IconBadge tone={cell.tone as [string, string]}>{cell.icon}</IconBadge>
          </div>
          <p className="mt-3 text-4xl font-bold tracking-tight sm:text-5xl">{cell.value}</p>
          <p className="mt-1.5 text-sm text-slate-500">{cell.caption}</p>
        </Link>
      ))}
    </section>
  );
}

function IconBadge({ tone, children }: { tone: [string, string]; children: ReactNode }) {
  return (
    <span
      className="grid h-9 w-9 place-items-center rounded-xl"
      style={{ backgroundColor: tone[0], color: tone[1] }}
      aria-hidden
    >
      {children}
    </span>
  );
}

/* ---------------------------------------------------------------------------
 * Row 2 - FR-6.3 trend and FR-6.4 breakdown
 * ------------------------------------------------------------------------- */

function TrendCard({ data, className }: { data: Dashboard; className?: string }) {
  const [series, setSeries] = useState<'created' | 'resolved'>('created');
  const total = data.trend.reduce((sum, p) => sum + p[series], 0);
  const colour = series === 'created' ? C.green : C.indigo;

  const tick = (iso: string) => {
    const date = new Date(iso);
    if (data.window.granularity === 'month') return format(date, 'MMM');
    return data.period === 'week' ? format(date, 'EEE') : format(date, 'd');
  };

  return (
    <section className={clsx(card, 'p-6 sm:p-7', className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className={eyebrow}>{series === 'created' ? 'Issues created' : 'Issues resolved'}</p>
          <p className="mt-2 text-4xl font-bold tracking-tight">{total}</p>
          <p className="mt-1 text-sm text-slate-500">
            per {data.window.granularity}, {PERIOD_NOUN[data.period]}
          </p>
        </div>
        <Segmented
          label="Series"
          value={series}
          options={[
            { value: 'created', label: 'Created' },
            { value: 'resolved', label: 'Resolved' },
          ]}
          onChange={setSeries}
        />
      </div>

      <div
        className="mt-6 h-64"
        role="img"
        aria-label={`${total} issues ${series} ${PERIOD_NOUN[data.period]}, shown per ${data.window.granularity}`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data.trend} margin={{ top: 4, right: 0, left: -24, bottom: 0 }}>
            <XAxis
              dataKey="start"
              tickFormatter={tick}
              tickLine={false}
              axisLine={false}
              tick={{ fill: C.axis, fontSize: 12 }}
              interval={data.period === 'month' ? 4 : 0}
            />
            <YAxis
              allowDecimals={false}
              tickLine={false}
              axisLine={false}
              tick={{ fill: C.axis, fontSize: 12 }}
            />
            <Tooltip
              cursor={{ fill: '#f1f5f9' }}
              labelFormatter={(iso: string) =>
                format(new Date(iso), data.window.granularity === 'month' ? 'MMMM yyyy' : 'EEE d MMM')
              }
              formatter={(value: number) => [value, series === 'created' ? 'Created' : 'Resolved']}
              contentStyle={{ borderRadius: 12, border: '1px solid #E3E8EB', boxShadow: 'none' }}
            />
            <Bar dataKey={series} fill={colour} radius={[6, 6, 0, 0]} maxBarSize={36} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

const PRIORITY_COLOURS: Record<Priority, string> = {
  high: C.orange,
  medium: C.indigo,
  low: C.green,
  not_set: C.gray,
};
const APP_COLOURS = [C.indigo, C.orange, C.green, C.lavender, C.sky, C.gray];

function BreakdownCard({ data }: { data: Dashboard }) {
  const [tab, setTab] = useState<'priority' | 'source' | 'application'>('priority');

  const slices =
    tab === 'priority'
      ? (['high', 'medium', 'low', 'not_set'] as Priority[]).map((p) => ({
          label: PRIORITY_LABELS[p],
          value: data.breakdown.priority[p],
          colour: PRIORITY_COLOURS[p],
        }))
      : tab === 'source'
        ? [
            { label: 'Filed by staff', value: data.breakdown.source.staff, colour: C.indigo },
            { label: 'Filed in-app', value: data.breakdown.source.embed, colour: C.orange },
          ]
        : data.breakdown.application.map((a, i) => ({
            label: a.name,
            value: a.count,
            colour: APP_COLOURS[i % APP_COLOURS.length]!,
          }));

  const total = slices.reduce((sum, s) => sum + s.value, 0);
  const tabs = [
    { value: 'priority', label: 'Priority' },
    { value: 'source', label: 'Source' },
    { value: 'application', label: 'App' },
  ] as const;

  return (
    <section className={clsx(card, 'flex flex-col p-6 sm:p-7')}>
      <p className={eyebrow}>New issues by</p>
      <div role="tablist" aria-label="Break down by" className="mt-3 flex gap-5 border-b border-[#E3E8EB]">
        {tabs.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={tab === t.value}
            onClick={() => setTab(t.value)}
            className={clsx(
              '-mb-px border-b-2 pb-2 text-sm font-medium transition focus:outline-none focus-visible:text-slate-900',
              tab === t.value
                ? 'border-primary text-[#171717]'
                : 'border-transparent text-slate-400 hover:text-slate-700',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <Donut
        slices={slices}
        total={total}
        centre={String(total)}
        caption="new issues"
        className="my-5 h-44"
      />

      <ul className="mt-auto divide-y divide-[#E3E8EB]">
        {slices.map((s) => (
          <li key={s.label} className="flex items-center justify-between gap-3 py-2.5 text-sm">
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.colour }} />
              <span className="truncate">{s.label}</span>
            </span>
            <span className="font-semibold tabular-nums">{pct(s.value, total)}%</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Donut({
  slices,
  total,
  centre,
  caption,
  className,
}: {
  slices: { label: string; value: number; colour: string }[];
  total: number;
  centre: string;
  caption: string;
  className?: string;
}) {
  const shown = total > 0 ? slices.filter((s) => s.value > 0) : [{ label: 'None', value: 1, colour: '#eef2f6' }];
  return (
    <div
      className={clsx('relative', className)}
      role="img"
      aria-label={`${centre} ${caption}: ${slices.map((s) => `${s.label} ${s.value}`).join(', ')}`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={shown}
            dataKey="value"
            nameKey="label"
            innerRadius="68%"
            outerRadius="100%"
            stroke="none"
            startAngle={90}
            endAngle={-270}
            isAnimationActive={false}
          >
            {shown.map((s) => (
              <Cell key={s.label} fill={s.colour} />
            ))}
          </Pie>
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
        <span className="text-3xl font-bold tracking-tight">{centre}</span>
        <span className="text-xs text-slate-500">{caption}</span>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * Rows 3 and 4 - summary banners
 * ------------------------------------------------------------------------- */

function Banner({ children, label }: { children: ReactNode; label: string }) {
  return (
    <section
      aria-label={label}
      className={clsx(
        card,
        'grid overflow-hidden md:grid-cols-2 xl:grid-cols-4',
        '[&>*:not(:first-child)]:border-t [&>*:not(:first-child)]:border-[#E3E8EB]',
        'md:[&>*:nth-child(2)]:border-t-0 md:[&>*:nth-child(even)]:border-l',
        'xl:[&>*:not(:first-child)]:border-l xl:[&>*:not(:first-child)]:border-t-0',
      )}
    >
      {children}
    </section>
  );
}

function Hero({
  gradient,
  eyebrowText,
  title,
  description,
  value,
  unit,
  footnote,
}: {
  gradient: string;
  eyebrowText: string;
  title: string;
  description: string;
  value: number;
  unit: string;
  footnote: string;
}) {
  return (
    <div className="flex flex-col p-6 text-white" style={{ background: gradient }}>
      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-white/70">
        {eyebrowText}
      </p>
      <p className="mt-2 text-lg font-bold leading-snug">{title}</p>
      <p className="mt-1 text-sm text-white/75">{description}</p>
      <p className="mt-5 text-4xl font-bold tracking-tight">
        {value} <span className="text-base font-medium text-white/75">{unit}</span>
      </p>
      <p className="mt-auto pt-3 text-xs text-white/60">{footnote}</p>
    </div>
  );
}

function Pair({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-0.5 text-2xl font-bold tracking-tight">{value}</p>
    </div>
  );
}

/** A small rising bar sparkline; the latest bars are drawn in the strong colour. */
function Sparkline({ values, colour, label }: { values: number[]; colour: string; label: string }) {
  const max = Math.max(1, ...values);
  const strongFrom = values.length - 3;
  return (
    <div className="mt-auto flex h-14 items-end gap-1 pt-4" role="img" aria-label={label}>
      {values.map((v, i) => (
        <span
          key={i}
          className="flex-1 rounded-t-[3px]"
          style={{
            height: `${Math.max(8, (v / max) * 100)}%`,
            backgroundColor: colour,
            opacity: i >= strongFrom ? 1 : 0.22,
          }}
        />
      ))}
    </div>
  );
}

function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
      {children}
    </span>
  );
}

function ChangePill({ good, children }: { good: boolean; children: ReactNode }) {
  return (
    <span
      className={clsx(
        'rounded-full px-2 py-0.5 text-xs font-semibold',
        good ? 'bg-[#dcfce7] text-[#15803d]' : 'bg-[#ffedd5] text-[#c2410c]',
      )}
    >
      {children}
    </span>
  );
}

function ProgressBar({ value, colour, label }: { value: number; colour: string; label: string }) {
  return (
    <div
      className="mt-4 h-1.5 overflow-hidden rounded-full bg-slate-100"
      role="progressbar"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className="h-full rounded-full" style={{ width: `${value}%`, backgroundColor: colour }} />
    </div>
  );
}

function StatColumns({ items }: { items: { label: string; value: number; of: number; colour?: string }[] }) {
  return (
    <div className="mt-auto grid grid-cols-3 gap-3 pt-5">
      {items.map((item) => (
        <div key={item.label}>
          <p className="truncate text-xs text-slate-500">{item.label}</p>
          <p className="mt-0.5 text-xl font-bold tracking-tight" style={{ color: item.colour }}>
            {item.value}
          </p>
          <p className="text-xs text-slate-400">{pct(item.value, item.of)}%</p>
        </div>
      ))}
    </div>
  );
}

function SplitBar({ parts }: { parts: { value: number; colour: string }[] }) {
  const total = parts.reduce((sum, p) => sum + p.value, 0);
  return (
    <div className="mt-4 flex h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
      {total > 0 &&
        parts.map((p, i) => (
          <span key={i} style={{ width: `${(p.value / total) * 100}%`, backgroundColor: p.colour }} />
        ))}
    </div>
  );
}

const cell = 'flex flex-col p-6';

/** FR-6.5 / G3 / FR-7.3 - the open queue and how fast it clears. */
function TriageBanner({ data }: { data: Dashboard }) {
  const { triage, resolution } = data;
  const faster =
    resolution.medianHours !== null && resolution.previousMedianHours !== null
      ? resolution.medianHours <= resolution.previousMedianHours
      : null;
  const changePct =
    resolution.medianHours !== null && resolution.previousMedianHours
      ? Math.round(
          (Math.abs(resolution.medianHours - resolution.previousMedianHours) /
            resolution.previousMedianHours) *
            100,
        )
      : null;
  const open = triage.openByPriority;

  return (
    <Banner label="Triage">
      <Hero
        gradient={BANNER_GRADIENT}
        eyebrowText="Triage"
        title="Waiting for an owner"
        description="Open issues with no assignee or no priority yet. The target is one working day."
        value={triage.needsTriage}
        unit="issues"
        footnote={
          triage.overdue
            ? `${triage.overdue} past one working day · updated just now`
            : 'None overdue · updated just now'
        }
      />

      <div className={cell}>
        <p className={eyebrow}>The gaps</p>
        <div className="mt-4 grid grid-cols-2 gap-4">
          <Pair label="Unassigned" value={triage.unassigned} />
          <Pair label="No priority" value={triage.priorityNotSet} />
        </div>
        <Sparkline
          values={triage.trend}
          colour={C.indigo}
          label={`New issues still untriaged, per ${data.window.granularity}`}
        />
      </div>

      <div className={cell}>
        <div className="flex items-center justify-between">
          <p className={eyebrow}>Time to resolve</p>
          <Chip>Median</Chip>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <p className="text-3xl font-bold tracking-tight">{duration(resolution.medianHours)}</p>
          {faster !== null && changePct !== null && changePct > 0 && (
            <ChangePill good={faster}>
              {faster ? '↓' : '↑'} {changePct}%
            </ChangePill>
          )}
        </div>
        <ProgressBar
          value={Math.min(100, pct(resolution.resolved, Math.max(data.created, resolution.resolved)))}
          colour={C.indigo}
          label="Resolved compared with created"
        />
        <p className="mt-3 text-sm">
          <span className="text-slate-500">Resolved: </span>
          <span className="font-semibold">{resolution.resolved}</span>
          <span className="italic text-slate-400"> · before: {duration(resolution.previousMedianHours)}</span>
        </p>
      </div>

      <div className={cell}>
        <div className="flex items-center justify-between">
          <p className={eyebrow}>Open by priority</p>
          <span className="text-sm text-slate-400">{triage.open} open</span>
        </div>
        <SplitBar
          parts={[
            { value: open.high, colour: C.orange },
            { value: open.medium, colour: C.indigo },
            { value: open.low, colour: C.green },
            { value: open.not_set, colour: C.gray },
          ]}
        />
        <StatColumns
          items={[
            { label: 'High', value: open.high, of: triage.open, colour: open.high ? C.orange : undefined },
            { label: 'Medium', value: open.medium, of: triage.open },
            { label: 'Low', value: open.low, of: triage.open },
          ]}
        />
      </div>
    </Banner>
  );
}

/** FR-6.6 / FR-12 - reports from Lersha's apps, through the embedded module. */
function InAppBanner({ data }: { data: Dashboard }) {
  const { inApp } = data;
  const done = inApp.byStatus.resolved + inApp.byStatus.closed;
  const share = pct(inApp.created, data.created);

  return (
    <Banner label="In-app reports">
      <Hero
        gradient={BANNER_GRADIENT}
        eyebrowText="In-app reports"
        title="From Lersha's apps"
        description="Problems end users reported from inside the apps, through the embedded module."
        value={inApp.created}
        unit="reports"
        footnote={`${PERIOD_NOUN[data.period][0]!.toUpperCase()}${PERIOD_NOUN[data.period].slice(1)} · updated just now`}
      />

      <div className={cell}>
        <p className={eyebrow}>Who reported</p>
        <div className="mt-4 grid grid-cols-2 gap-4">
          <Pair label="People" value={inApp.reporters} />
          <Pair label="Apps" value={inApp.applications} />
        </div>
        <Sparkline
          values={inApp.trend}
          colour={C.green}
          label={`In-app reports per ${data.window.granularity}`}
        />
      </div>

      <div className={cell}>
        <div className="flex items-center justify-between">
          <p className={eyebrow}>Share of new issues</p>
          <Chip>%</Chip>
        </div>
        <p className="mt-4 text-3xl font-bold tracking-tight">{share}%</p>
        <ProgressBar value={share} colour={C.green} label="Share of new issues filed in-app" />
        <p className="mt-3 text-sm">
          <span className="text-slate-500">In-app: </span>
          <span className="font-semibold">{inApp.created}</span>
          <span className="italic text-slate-400"> · by staff: {data.breakdown.source.staff}</span>
        </p>
      </div>

      <div className={cell}>
        <div className="flex items-center justify-between">
          <p className={eyebrow}>Where they stand</p>
          <span className="text-sm text-slate-400">{inApp.created} total</span>
        </div>
        <SplitBar
          parts={[
            { value: done, colour: C.green },
            { value: inApp.byStatus.in_progress, colour: C.orange },
            { value: inApp.byStatus.open, colour: C.gray },
          ]}
        />
        <StatColumns
          items={[
            { label: 'Open', value: inApp.byStatus.open, of: inApp.created },
            { label: 'In progress', value: inApp.byStatus.in_progress, of: inApp.created },
            { label: 'Done', value: done, of: inApp.created, colour: done ? '#15803d' : undefined },
          ]}
        />
      </div>
    </Banner>
  );
}

/* ---------------------------------------------------------------------------
 * Row 5 - FR-6.2 recent issues, and FR-6.7 your own queue
 * ------------------------------------------------------------------------- */

const STATUS_DOT: Record<IssueStatus, string> = {
  open: C.indigo,
  in_progress: C.orange,
  resolved: C.green,
  closed: C.gray,
};

/** FR-6.2 - the 5 most recently created issues, with category, reporter and assignee. */
function RecentCard({
  issues,
  allHref,
  className,
}: {
  issues: IssueListItem[];
  allHref: string;
  className?: string;
}) {
  return (
    <section className={clsx(card, 'flex flex-col p-6 sm:p-7', className)}>
      <div className="flex items-center justify-between border-b border-[#E3E8EB] pb-4">
        <p className={eyebrow}>Most recent issues</p>
        <Link to={allHref} className="text-sm font-medium text-secondary hover:underline">
          See all
        </Link>
      </div>

      {issues.length === 0 ? (
        <p className="py-10 text-center text-sm text-slate-500">
          No issues yet. When someone files one it will show up here.
        </p>
      ) : (
        <ul className="divide-y divide-[#E3E8EB]">
          {issues.map((issue) => (
            <li key={issue.id}>
              <Link
                to={`/issues/${issue.id}`}
                className="-mx-2 flex items-start gap-4 rounded-xl px-2 py-3.5 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">
                    <span className="mr-2 font-mono text-xs font-medium text-slate-400">
                      {issue.issueNumber}
                    </span>
                    {issue.issue}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    {issue.application.name}
                    {issue.category && ` · ${issue.category.name}`}
                    {' · '}
                    {/* FR-12.5 - a module-filed issue has an external reporter, not staff. */}
                    {issue.creator?.name ?? issue.externalReporter?.name ?? 'Unknown'}
                    {issue.source === 'embed' && <span className="text-[#c2410c]"> (in-app)</span>}
                    {' → '}
                    {issue.assignee?.name ?? <span className="text-[#c2410c]">unassigned</span>}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: STATUS_DOT[issue.status] }}
                    />
                    {STATUS_LABELS[issue.status]}
                  </span>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {formatDistanceToNow(new Date(issue.createdAt), { addSuffix: true })}
                  </p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** FR-6.7 - assigned to you (staff) or filed by you (reporters). */
function QueueCard({
  mine,
  applicationId,
  className,
}: {
  mine: Dashboard['mine'];
  applicationId: number | undefined;
  className?: string;
}) {
  const done = mine.byStatus.resolved + mine.byStatus.closed;
  const assigned = mine.scope === 'assigned';
  const rows: { label: string; value: number; colour: string; warn?: boolean }[] = [
    { label: 'Open', value: mine.byStatus.open, colour: C.indigo },
    { label: 'In progress', value: mine.byStatus.in_progress, colour: C.orange },
    { label: 'Done', value: done, colour: C.green },
    { label: 'High priority, still open', value: mine.highOpen, colour: C.orange, warn: true },
  ];

  return (
    <section className={clsx(card, 'flex flex-col p-6 sm:p-7', className)}>
      <div className="flex items-baseline justify-between gap-3 border-b border-[#E3E8EB] pb-4">
        <h2 className="text-lg font-bold">{assigned ? 'Assigned to you' : 'Your reports'}</h2>
        <Link
          to={issueListLink({ applicationId, queue: mine.scope })}
          className="text-sm text-slate-500 hover:text-slate-900"
        >
          {mine.total} all time
        </Link>
      </div>

      <div className="grid flex-1 gap-6 pt-5 sm:grid-cols-2 sm:gap-0">
        <div className="sm:pr-6">
          <Donut
            slices={[
              { label: 'Done', value: done, colour: C.green },
              { label: 'Not done', value: mine.total - done, colour: '#eef2f6' },
            ]}
            total={mine.total}
            centre={`${pct(done, mine.total)}%`}
            caption="done"
            className="h-36"
          />
          <p className="mt-4 text-2xl font-bold tracking-tight">
            {done} of {mine.total}
          </p>
          <p className="text-sm text-slate-500">resolved or closed</p>
        </div>

        <div className="border-[#E3E8EB] sm:border-l sm:pl-6">
          <p className={eyebrow}>By status</p>
          <ul className="mt-3 space-y-2.5">
            {rows.map((row) => (
              <li key={row.label} className="flex items-center justify-between gap-3 text-sm">
                <span className="flex items-center gap-2.5">
                  <span className="h-2.5 w-2.5 rounded-[3px]" style={{ backgroundColor: row.colour }} />
                  {row.label}
                </span>
                <span
                  className={clsx(
                    'font-bold tabular-nums',
                    row.warn && row.value > 0 && 'text-[#c2410c]',
                  )}
                >
                  {row.value}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-4 grid grid-cols-2 gap-4 border-t border-[#E3E8EB] pt-4">
            <Pair
              label="Oldest open"
              value={mine.oldestOpenDays === null ? '—' : `${mine.oldestOpenDays}d`}
            />
            <Pair label="Following" value={mine.following} />
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------------------
 * Icons - outline, 18px, drawn in currentColor.
 * ------------------------------------------------------------------------- */

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

const PlusIcon = () => (
  <Icon>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);
const InboxIcon = () => (
  <Icon>
    <path d="M22 12h-6l-2 3h-4l-2-3H2" />
    <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
  </Icon>
);
const ClockIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </Icon>
);
const CheckIcon = () => (
  <Icon>
    <path d="M20 6 9 17l-5-5" />
  </Icon>
);
const SlidersIcon = () => (
  <Icon>
    <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
  </Icon>
);
const ChevronIcon = () => (
  <Icon>
    <path d="m6 9 6 6 6-6" />
  </Icon>
);
