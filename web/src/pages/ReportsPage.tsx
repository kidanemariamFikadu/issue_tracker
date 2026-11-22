import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, query } from '../lib/api';
import {
  Alert,
  Button,
  EmptyState,
  PriorityBadge,
  Spinner,
  StatusBadge,
  inputClass,
} from '../components/ui';
import { C, Page, PageHeader, Panel, Segmented, card, fieldLabel, table } from '../components/design';
import { BacklogTrendReport, ReopenRateReport, ResponseTimeReport } from './FlowReports';
import type { FlowPeriod } from './FlowReports';
import type { Application, IssueStatus, NamedRef, Priority } from '../lib/types';

/* Validated categorical slots 1 and 3 (see the data-viz palette reference).
   Aqua sits below 3:1 on a light surface, so every chart here ships a table
   view alongside it. */
const SERIES = {
  created: '#2a78d6',
  resolved: '#1baf7a',
} as const;

const AXIS = C.axis;
const GRID = '#E3E8EB';

type Granularity = 'week' | 'month' | 'year';

type GeneralReport = {
  range: { from: string; to: string; granularity: Granularity };
  totals: { created: number; resolved: number };
  series: {
    period: string;
    created: number;
    resolved: number;
    medianResolveHours: number | null;
  }[];
  resolvedPerPerson: {
    userId: string;
    name: string;
    resolved: number;
    medianResolveHours: number | null;
  }[];
  openByAge: { under_7: number; from_7_to_30: number; over_30: number };
};

type UserReport = {
  user: { id: string; name: string; email: string; role: string; status: string };
  asReporter: { total: number; series: { period: string; created: number }[] };
  asResolver: {
    total: number;
    series: { period: string; resolved: number; medianResolveHours: number | null }[];
  };
  openAssigned: number;
  currentlyAssigned: number;
};

type TriageReport = {
  data: {
    id: string;
    issueNumber: string;
    issue: string;
    status: IssueStatus;
    priority: Priority;
    createdAt: string;
    application: string;
    creator: string;
    assignee: string | null;
    workingDaysOpen: number;
  }[];
  summary: {
    overdue: number;
    totalOpen: number;
    triagedWithinOneDayPct: number;
    target: number;
  };
  /** FR-7.3 - what the working-day arithmetic actually excluded. */
  workingDays: {
    excludesWeekends: boolean;
    holidaysApplied: number;
    warnings: string[];
  };
};

type Tab = 'general' | 'user' | 'triage' | 'response' | 'reopens' | 'backlog';
const TABS: Tab[] = ['general', 'user', 'triage', 'response', 'reopens', 'backlog'];
const FLOW_PERIODS: FlowPeriod[] = ['week', 'month', 'year'];
const FLOW_PERIOD_LABEL: Record<FlowPeriod, string> = { week: 'Week', month: 'Month', year: 'Year' };

/** FR-7.1 .. FR-7.3 - admin reporting. */
export function ReportsPage() {
  // Tab, application and flow period live in the URL so a view can be shared (FR-4.4).
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.includes(params.get('tab') as Tab) ? (params.get('tab') as Tab) : 'general';
  const applicationId = params.get('applicationId') ?? '';
  const flowPeriod: FlowPeriod = FLOW_PERIODS.includes(params.get('period') as FlowPeriod)
    ? (params.get('period') as FlowPeriod)
    : 'week';
  const isFlow = tab === 'response' || tab === 'reopens' || tab === 'backlog';
  function setParam(key: string, value: string, fallback = '') {
    const next = new URLSearchParams(params);
    if (!value || value === fallback) next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  }
  const setTab = (value: Tab) => setParam('tab', value, 'general');
  const setApplicationId = (value: string) => setParam('applicationId', value);
  const [granularity, setGranularity] = useState<Granularity>('month');
  const [userId, setUserId] = useState('');

  const applications = useQuery({
    queryKey: ['applications'],
    queryFn: () => api.get<{ data: Application[] }>('/applications'),
    staleTime: 300_000,
  });

  const people = useQuery({
    queryKey: ['users', 'lookup'],
    queryFn: () => api.get<{ data: NamedRef[] }>('/users/lookup'),
    staleTime: 300_000,
  });

  return (
    <Page>
      <PageHeader
        title="Reports"
        subtitle="Volume, throughput and triage health, per period and per application."
      />

      {/* Filters in one row above the charts. */}
      <Panel>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label>
            <span className={fieldLabel}>Report</span>
            <select
              className={inputClass}
              value={tab}
              onChange={(event) => setTab(event.target.value as Tab)}
            >
              <option value="general">General</option>
              <option value="user">By user</option>
              <option value="triage">Triage health</option>
              <option value="response">Response time</option>
              <option value="reopens">Reopen rate</option>
              <option value="backlog">Backlog trend</option>
            </select>
          </label>

          {(tab === 'general' || tab === 'user') && (
            <label>
              <span className={fieldLabel}>Period</span>
              <select
                className={inputClass}
                value={granularity}
                onChange={(event) => setGranularity(event.target.value as Granularity)}
              >
                <option value="week">Weekly</option>
                <option value="month">Monthly</option>
                <option value="year">Yearly</option>
              </select>
            </label>
          )}

          <label>
            <span className={fieldLabel}>Application</span>
            <select
              className={inputClass}
              value={applicationId}
              onChange={(event) => setApplicationId(event.target.value)}
            >
              <option value="">All applications</option>
              {(applications.data?.data ?? []).map((application) => (
                <option key={application.id} value={application.id}>
                  {application.name}
                </option>
              ))}
            </select>
          </label>

          {isFlow && (
            <div>
              <span className={fieldLabel}>Period</span>
              <Segmented
                label="Time period"
                value={flowPeriod}
                options={FLOW_PERIODS.map((p) => ({ value: p, label: FLOW_PERIOD_LABEL[p] }))}
                onChange={(p) => setParam('period', p, 'week')}
              />
            </div>
          )}

          {tab === 'user' && (
            <label>
              <span className={fieldLabel}>User</span>
              <select
                className={inputClass}
                value={userId}
                onChange={(event) => setUserId(event.target.value)}
              >
                <option value="">Choose a user…</option>
                {(people.data?.data ?? []).map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </Panel>

      {tab === 'general' && (
        <GeneralTab granularity={granularity} applicationId={applicationId} />
      )}
      {tab === 'user' && (
        <UserTab granularity={granularity} applicationId={applicationId} userId={userId} />
      )}
      {tab === 'triage' && <TriageTab applicationId={applicationId} />}
      {tab === 'response' && (
        <ResponseTimeReport period={flowPeriod} applicationId={applicationId} />
      )}
      {tab === 'reopens' && <ReopenRateReport period={flowPeriod} applicationId={applicationId} />}
      {tab === 'backlog' && (
        <BacklogTrendReport period={flowPeriod} applicationId={applicationId} />
      )}
    </Page>
  );
}

/* ---------------------------------------------------------------------------
 * FR-7.1 - the general report
 * ------------------------------------------------------------------------- */

function GeneralTab({
  granularity,
  applicationId,
}: {
  granularity: Granularity;
  applicationId: string;
}) {
  const [showTable, setShowTable] = useState(false);

  const report = useQuery({
    queryKey: ['reports', 'general', granularity, applicationId],
    queryFn: () =>
      api.get<GeneralReport>(`/reports/general${query({ granularity, applicationId })}`),
  });

  if (report.isLoading) return <Spinner label="Building the report" />;
  if (!report.data) return null;

  const data = report.data;
  const chartData = data.series.map((row) => ({
    label: periodLabel(row.period, granularity),
    Created: row.created,
    Resolved: row.resolved,
    median: row.medianResolveHours,
  }));

  const medians = data.series
    .map((row) => row.medianResolveHours)
    .filter((value): value is number => value != null);
  const overallMedian = medians.length
    ? medians.reduce((a, b) => a + b, 0) / medians.length
    : null;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Issues created" value={data.totals.created} hint="in the selected range" />
        <Stat label="Issues resolved" value={data.totals.resolved} hint="in the selected range" />
        <Stat
          label="Median time to resolve"
          value={overallMedian == null ? '—' : formatHours(overallMedian)}
          hint="created to resolved"
        />
        <Stat
          label="Open backlog"
          value={data.openByAge.under_7 + data.openByAge.from_7_to_30 + data.openByAge.over_30}
          hint="open or in progress"
        />
      </div>

      <Panel
        title="Created and resolved"
        action={
          <Button size="sm" onClick={() => setShowTable((v) => !v)}>
            {showTable ? 'Show chart' : 'Show table'}
          </Button>
        }
      >
        {chartData.length === 0 ? (
          <EmptyState title="Nothing in this range" />
        ) : showTable ? (
          <div className={table.wrap}>
            <table className="w-full min-w-[32rem] text-sm">
              <thead>
                <tr className={table.head}>
                  <th className={table.headCell}>Period</th>
                  <th className={table.headCell}>Created</th>
                  <th className={table.headCell}>Resolved</th>
                  <th className="pb-2 font-semibold">Median time to resolve</th>
                </tr>
              </thead>
              <tbody className={table.body}>
                {chartData.map((row) => (
                  <tr key={row.label} className={table.row}>
                    <td className="py-3 pr-3 text-slate-700">{row.label}</td>
                    <td className="py-3 pr-3 font-medium text-slate-900">{row.Created}</td>
                    <td className="py-3 pr-3 font-medium text-slate-900">{row.Resolved}</td>
                    <td className="py-3 text-slate-700">
                      {row.median == null ? '—' : formatHours(row.median)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 8, right: 12, bottom: 4, left: -16 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis
                  dataKey="label"
                  stroke={AXIS}
                  tick={{ fontSize: 12, fill: AXIS }}
                  tickLine={false}
                  axisLine={{ stroke: GRID }}
                />
                <YAxis
                  stroke={AXIS}
                  tick={{ fontSize: 12, fill: AXIS }}
                  tickLine={false}
                  axisLine={false}
                  allowDecimals={false}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid #E3E8EB',
                    boxShadow: 'none',
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
                <Line
                  type="monotone"
                  dataKey="Created"
                  stroke={SERIES.created}
                  strokeWidth={2}
                  dot={{ r: 4, strokeWidth: 2, fill: '#fff' }}
                  isAnimationActive={false}
                  activeDot={{ r: 5 }}
                />
                <Line
                  type="monotone"
                  dataKey="Resolved"
                  stroke={SERIES.resolved}
                  strokeWidth={2}
                  dot={{ r: 4, strokeWidth: 2, fill: '#fff' }}
                  isAnimationActive={false}
                  activeDot={{ r: 5 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* FR-7.1 - issues resolved per person. */}
        <Panel title="Resolved per person">
          {data.resolvedPerPerson.length === 0 ? (
            <EmptyState title="Nothing resolved in this range" />
          ) : (
            <ul className="space-y-2.5">
              {data.resolvedPerPerson.map((person) => {
                const max = data.resolvedPerPerson[0]!.resolved || 1;
                return (
                  <li key={person.userId}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="truncate text-slate-700">{person.name}</span>
                      <span className="shrink-0 font-medium text-slate-900">
                        {person.resolved}
                        {person.medianResolveHours != null && (
                          <span className="ml-2 text-xs font-normal text-slate-500">
                            median {formatHours(person.medianResolveHours)}
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${(person.resolved / max) * 100}%`,
                          backgroundColor: SERIES.resolved,
                        }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        {/* FR-7.1 - open issues by age. */}
        <Panel title="Open issues by age">
          <ul className="space-y-3">
            {(
              [
                ['Under 7 days', data.openByAge.under_7],
                ['7 to 30 days', data.openByAge.from_7_to_30],
                ['Over 30 days', data.openByAge.over_30],
              ] as const
            ).map(([label, count]) => {
              const total =
                data.openByAge.under_7 + data.openByAge.from_7_to_30 + data.openByAge.over_30 || 1;
              return (
                <li key={label}>
                  <div className="flex items-baseline justify-between text-sm">
                    <span className="text-slate-700">{label}</span>
                    <span className="font-medium text-slate-900">{count}</span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${(count / total) * 100}%`,
                        backgroundColor: SERIES.created,
                      }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-slate-500">
            Anything over 30 days is worth a second look — it is either stuck or no longer real.
          </p>
        </Panel>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * FR-7.2 - the same figures for one user
 * ------------------------------------------------------------------------- */

function UserTab({
  granularity,
  applicationId,
  userId,
}: {
  granularity: Granularity;
  applicationId: string;
  userId: string;
}) {
  const report = useQuery({
    queryKey: ['reports', 'user', userId, granularity, applicationId],
    queryFn: () =>
      api.get<UserReport>(`/reports/users/${userId}${query({ granularity, applicationId })}`),
    enabled: Boolean(userId),
  });

  if (!userId) {
    return (
      <Panel>
        <EmptyState title="Choose a user">
          Pick someone above to see what they reported and what they resolved.
        </EmptyState>
      </Panel>
    );
  }

  if (report.isLoading) return <Spinner label="Building the report" />;
  if (!report.data) return null;

  const data = report.data;

  // One row per period, both roles side by side.
  const periods = new Map<string, { label: string; Created: number; Resolved: number }>();
  for (const row of data.asReporter.series) {
    const label = periodLabel(row.period, granularity);
    periods.set(label, { label, Created: row.created, Resolved: 0 });
  }
  for (const row of data.asResolver.series) {
    const label = periodLabel(row.period, granularity);
    const existing = periods.get(label);
    if (existing) existing.Resolved = row.resolved;
    else periods.set(label, { label, Created: 0, Resolved: row.resolved });
  }
  const chartData = [...periods.values()];

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Reported" value={data.asReporter.total} hint="issues they created" />
        <Stat label="Resolved" value={data.asResolver.total} hint="issues they resolved" />
        <Stat label="Open assignments" value={data.openAssigned} hint="on their plate now" />
        <Stat
          label="Assigned ever"
          value={data.currentlyAssigned}
          hint="including resolved and closed"
        />
      </div>

      <Panel title={`${data.user.name} — created and resolved`}>
        {chartData.length === 0 ? (
          <EmptyState title="Nothing in this range for this user" />
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 8, right: 12, bottom: 4, left: -16 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis
                  dataKey="label"
                  stroke={AXIS}
                  tick={{ fontSize: 12, fill: AXIS }}
                  tickLine={false}
                  axisLine={{ stroke: GRID }}
                />
                <YAxis
                  stroke={AXIS}
                  tick={{ fontSize: 12, fill: AXIS }}
                  tickLine={false}
                  axisLine={false}
                  allowDecimals={false}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid #E3E8EB',
                    boxShadow: 'none',
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
                <Line
                  type="monotone"
                  dataKey="Created"
                  stroke={SERIES.created}
                  strokeWidth={2}
                  dot={{ r: 4, strokeWidth: 2, fill: '#fff' }}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="Resolved"
                  stroke={SERIES.resolved}
                  strokeWidth={2}
                  dot={{ r: 4, strokeWidth: 2, fill: '#fff' }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>

      <Panel title="As resolver, period by period">
        <div className={table.wrap}>
          <table className="w-full min-w-[28rem] text-sm">
            <thead>
              <tr className={table.head}>
                <th className={table.headCell}>Period</th>
                <th className={table.headCell}>Resolved</th>
                <th className="pb-2 font-semibold">Median time to resolve</th>
              </tr>
            </thead>
            <tbody className={table.body}>
              {data.asResolver.series.length === 0 && (
                <tr>
                  <td colSpan={3} className="py-4 text-center text-slate-500">
                    Nothing resolved in this range.
                  </td>
                </tr>
              )}
              {data.asResolver.series.map((row) => (
                <tr key={row.period} className={table.row}>
                  <td className="py-3 pr-3 text-slate-700">
                    {periodLabel(row.period, granularity)}
                  </td>
                  <td className="py-3 pr-3 font-medium text-slate-900">{row.resolved}</td>
                  <td className="py-3 text-slate-700">
                    {row.medianResolveHours == null ? '—' : formatHours(row.medianResolveHours)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * FR-7.3 / G3 - triage health
 * ------------------------------------------------------------------------- */

function TriageTab({ applicationId }: { applicationId: string }) {
  const report = useQuery({
    queryKey: ['reports', 'triage', applicationId],
    queryFn: () => api.get<TriageReport>(`/reports/triage${query({ applicationId })}`),
  });

  if (report.isLoading) return <Spinner label="Checking the triage queue" />;
  if (!report.data) return null;

  const { data, summary } = report.data;
  const onTarget = summary.triagedWithinOneDayPct >= summary.target;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label="Awaiting triage" value={summary.overdue} hint="over 1 working day old" />
        <Stat label="Open issues" value={summary.totalOpen} hint="open or in progress" />
        <Stat
          label="Triaged in time"
          value={`${summary.triagedWithinOneDayPct}%`}
          hint={`target ${summary.target}%`}
          tone={onTarget ? 'good' : 'warn'}
        />
      </div>

      {!onTarget && (
        <Alert tone="warning" title="Below the triage target">
          G3 asks for a priority and an assignee on 95% of new issues within one working day. These
          are the ones still waiting.
        </Alert>
      )}

      {/* FR-7.3 - say what counted as a working day, and flag a stale calendar. */}
      <p className="text-xs text-slate-500">
        A working day excludes Saturdays, Sundays and Ethiopian public holidays
        {report.data.workingDays.holidaysApplied > 0 &&
          ` (${report.data.workingDays.holidaysApplied} fell inside this backlog)`}
        .
      </p>

      {report.data.workingDays.warnings.length > 0 && (
        <Alert tone="warning" title="The public holiday calendar needs attention">
          <ul className="mt-1 list-inside list-disc space-y-0.5">
            {report.data.workingDays.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </Alert>
      )}

      <Panel title="Issues without a priority or an assignee">
        {data.length === 0 ? (
          <EmptyState title="Nothing is waiting">
            Every open issue has a priority and an owner.
          </EmptyState>
        ) : (
          <div className={table.wrap}>
            <table className="w-full min-w-[48rem] text-sm">
              <thead>
                <tr className={table.head}>
                  <th className={table.headCell}>Issue</th>
                  <th className={table.headCell}>Title</th>
                  <th className={table.headCell}>Application</th>
                  <th className={table.headCell}>Reporter</th>
                  <th className={table.headCell}>Priority</th>
                  <th className={table.headCell}>Assignee</th>
                  <th className="pb-2 font-semibold">Waiting</th>
                </tr>
              </thead>
              <tbody className={table.body}>
                {data.map((row) => (
                  <tr key={row.id} className={table.row}>
                    <td className="py-3 pr-3 align-top">
                      <Link
                        to={`/issues/${row.id}`}
                        className="font-mono text-sm font-medium text-secondary hover:underline"
                      >
                        {row.issueNumber}
                      </Link>
                    </td>
                    <td className="max-w-xs py-3 pr-3 align-top">
                      <Link to={`/issues/${row.id}`} className="hover:underline">
                        {row.issue}
                      </Link>
                      <span className="mt-0.5 block">
                        <StatusBadge status={row.status} />
                      </span>
                    </td>
                    <td className="py-3 pr-3 align-top text-slate-600">{row.application}</td>
                    <td className="py-3 pr-3 align-top text-slate-600">{row.creator}</td>
                    <td className="py-3 pr-3 align-top">
                      <PriorityBadge priority={row.priority} />
                    </td>
                    <td className="py-3 pr-3 align-top text-slate-600">
                      {row.assignee ?? <span className="text-orange-600">Unassigned</span>}
                    </td>
                    <td className="py-3 align-top text-slate-700">
                      {row.workingDaysOpen} working {row.workingDaysOpen === 1 ? 'day' : 'days'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------------- */

function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: number | string;
  hint?: string;
  tone?: 'good' | 'warn';
}) {
  const color = tone === 'good' ? C.green : tone === 'warn' ? C.orange : undefined;
  return (
    <div className={`${card} p-4`}>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-0.5 text-2xl font-bold tracking-tight" style={color ? { color } : undefined}>
        {value}
      </p>
      {hint && <p className="mt-0.5 text-xs text-slate-400">{hint}</p>}
    </div>
  );
}

function periodLabel(iso: string, granularity: Granularity): string {
  const date = new Date(iso);
  if (granularity === 'year') return format(date, 'yyyy');
  if (granularity === 'month') return format(date, 'MMM yyyy');
  return format(date, 'd MMM');
}

function formatHours(hours: number): string {
  if (hours < 24) return `${hours.toFixed(1)} h`;
  const days = hours / 24;
  return `${days.toFixed(days < 10 ? 1 : 0)} d`;
}
