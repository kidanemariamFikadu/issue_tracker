import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../lib/api';
import { inclusiveRangeText } from '../lib/report-range';
import { PRIORITY_LABELS } from '../lib/types';
import type { Priority } from '../lib/types';
import { Alert, EmptyState, IssueLink, Spinner } from '../components/ui';
import { C, Panel, card, table } from '../components/design';

/** `queryString` is the full, already validated filter query (see useReportFilters). */
type FlowProps = { queryString: string };

const AXIS = C.axis;
const GRID = '#E3E8EB';
/** FR-8.8 - chart series keep their own colour; they do not follow the brand theme. */
const SERIES_COLOUR = '#4f46e5';

/* ---------------------------------------------------------------------------
 * Shared helpers
 * ------------------------------------------------------------------------- */

type Timing = {
  reached: number;
  pending: number;
  medianHours: number | null;
  p90Hours: number | null;
};
type WithinDay = { within: number; late: number; pct: number | null };
/** FR-7.4a - `pending` is unanswered and still inside the target, so in no share. */
type WithinTarget = WithinDay & { pending: number };
type ResponseTarget = { unit: 'working_hours' | 'working_days'; value: number };

const targetText = ({ unit, value }: ResponseTarget) =>
  `${value} working ${unit === 'working_hours' ? 'hour' : 'day'}${value === 1 ? '' : 's'}`;

/** Under 1 h -> minutes, under 48 h -> hours, else days and hours. */
export function formatDuration(hours: number | null | undefined): string {
  if (hours == null) return '—';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.round(hours)} h`;
  const days = Math.floor(hours / 24);
  const rest = Math.round(hours - days * 24);
  return rest > 0 ? `${days} d ${rest} h` : `${days} d`;
}

const pctText = (value: number | null) => (value == null ? '—' : `${value}%`);

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className={`${card} p-4`}>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-0.5 text-2xl font-bold tracking-tight">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-xs text-slate-500">{children}</p>;
}

/** The range as people read it: until is exclusive, so show the day before. */
function rangeText(range: { since: string; until: string }) {
  return inclusiveRangeText(range.since, range.until);
}

const utcFmt = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options });
const DAY_LABEL = utcFmt({ weekday: 'short', day: 'numeric', month: 'short' });
const MONTH_LABEL = utcFmt({ month: 'short', year: 'numeric' });
const SHORT_DAY = utcFmt({ day: 'numeric', month: 'short' });

/** Fetches one flow report. */
function useFlow<T>(name: string, { queryString }: FlowProps) {
  return useQuery({
    queryKey: ['reports', name, queryString],
    queryFn: () => api.get<T>(`/reports/${name}${queryString}`),
    placeholderData: (previous) => previous,
  });
}

/** Loading, error and ready states in one place. */
function Gate<T>({
  result,
  label,
  children,
}: {
  result: { data: T | undefined; isLoading: boolean; error: unknown };
  label: string;
  children: (data: T) => ReactNode;
}) {
  if (result.error && !result.data) {
    const message = result.error instanceof Error ? result.error.message : 'Something went wrong.';
    return <Alert title="Could not build the report">{message}</Alert>;
  }
  if (result.isLoading || !result.data) return <Spinner label={label} />;
  return <>{children(result.data)}</>;
}

/* ---------------------------------------------------------------------------
 * Response time
 * ------------------------------------------------------------------------- */

type ResponseGroup = {
  priority?: string;
  application?: string;
  applicationId?: number;
  issues: number;
  assignment: Timing;
  response: Timing;
  withinOneWorkingDay: WithinDay;
  withinTarget: WithinTarget;
  /** On the rows by priority only. */
  target?: ResponseTarget;
};

type ResponseReport = {
  range: { since: string; until: string };
  issues: number;
  assignment: Timing;
  response: Timing;
  withinOneWorkingDay: WithinDay;
  withinTarget: WithinTarget;
  byPriority: ResponseGroup[];
  byApplication: ResponseGroup[];
};

export function ResponseTimeReport(props: FlowProps) {
  const result = useFlow<ResponseReport>('response', props);
  return (
    <Gate result={result} label="Measuring response times">
      {(data) => <ResponseBody data={data} />}
    </Gate>
  );
}

function ResponseBody({ data }: { data: ResponseReport }) {
  if (data.issues === 0) {
    return (
      <Panel>
        <EmptyState title="No issues in this period">
          Nothing was reported between {rangeText(data.range)}.
        </EmptyState>
      </Panel>
    );
  }
  const p90 = (t: Timing) =>
    t.p90Hours == null ? undefined : `9 in 10 within ${formatDuration(t.p90Hours)}`;
  const within = data.withinOneWorkingDay;
  const target = data.withinTarget;

  const priorityLabel = (row: ResponseGroup) =>
    PRIORITY_LABELS[(row.priority ?? 'not_set') as Priority] ?? row.priority ?? 'Not set';

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat
          label="Median time to first assignment"
          value={formatDuration(data.assignment.medianHours)}
          hint={p90(data.assignment)}
        />
        <Stat
          label="Median time to first response"
          value={formatDuration(data.response.medianHours)}
          hint={p90(data.response)}
        />
        <Stat
          label="Answered within target"
          value={pctText(target.pct)}
          hint={`${target.within} within, ${target.late} late, ${target.pending} pending`}
        />
        <Stat
          label="Answered before the next working day"
          value={pctText(within.pct)}
          hint={`${within.within} within, ${within.late} late`}
        />
        <Stat
          label="Waiting for a first response"
          value={data.response.pending}
          hint="no staff reply yet"
        />
      </div>

      <Note>
        {rangeText(data.range)} · {data.issues} {data.issues === 1 ? 'issue' : 'issues'}. A first
        response is the first staff comment the reporter can read; internal notes do not count.
        Targets go by the issue&rsquo;s current priority: High 4 working hours, Medium and Not set 1
        working day, Low 3 working days. A target in days runs to the end of that many working days
        after the day of filing. Working hours are Monday to Friday 08:30&ndash;17:30 less
        12:30&ndash;13:30, and Saturday 08:30&ndash;12:30, East Africa Time. Sundays and public
        holidays are not working days. An unanswered issue still inside its target is pending and
        left out of the share.
      </Note>

      <Panel title="By priority">
        <ResponseTable
          caption="Response times by priority"
          firstColumn="Priority"
          rows={data.byPriority.map((row) => ({
            key: row.priority ?? 'not_set',
            name: priorityLabel(row),
            detail: row.target && `Target: ${targetText(row.target)}`,
            row,
          }))}
        />
      </Panel>
      <Panel title="By application">
        <ResponseTable
          caption="Response times by application"
          firstColumn="Application"
          rows={data.byApplication.map((row) => ({
            key: String(row.applicationId ?? row.application),
            name: row.application ?? 'Unknown',
            row,
          }))}
        />
      </Panel>
    </div>
  );
}

function ResponseTable({
  caption,
  firstColumn,
  rows,
}: {
  caption: string;
  firstColumn: string;
  rows: { key: string; name: string; detail?: string; row: ResponseGroup }[];
}) {
  if (rows.length === 0) return <EmptyState title="Nothing to show" />;
  const num = 'py-3 pr-3 text-right tabular-nums text-slate-700';
  const head = `${table.headCell} text-right`;
  return (
    <div className={`${table.wrap} relative`}>
      <table className="w-full min-w-[64rem] text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className={table.head}>
            <th scope="col" className={table.headCell}>
              {firstColumn}
            </th>
            <th scope="col" className={head}>
              Issues
            </th>
            <th scope="col" className={head}>
              Assignment median
            </th>
            <th scope="col" className={head}>
              Assignment P90
            </th>
            <th scope="col" className={head}>
              Not assigned
            </th>
            <th scope="col" className={head}>
              Response median
            </th>
            <th scope="col" className={head}>
              Response P90
            </th>
            <th scope="col" className={head}>
              Within target
            </th>
            <th scope="col" className={head}>
              Before next working day
            </th>
            <th scope="col" className={head}>
              No response
            </th>
          </tr>
        </thead>
        <tbody className={table.body}>
          {rows.map(({ key, name, detail, row }) => (
            <tr key={key} className={table.row}>
              <th scope="row" className="py-3 pr-3 text-left font-medium text-slate-900">
                {name}
                {detail && <span className="block text-xs font-normal text-slate-500">{detail}</span>}
              </th>
              <td className={num}>{row.issues}</td>
              <td className={num}>{formatDuration(row.assignment.medianHours)}</td>
              <td className={num}>{formatDuration(row.assignment.p90Hours)}</td>
              <td className={num}>{row.assignment.pending}</td>
              <td className={num}>{formatDuration(row.response.medianHours)}</td>
              <td className={num}>{formatDuration(row.response.p90Hours)}</td>
              <td className={num}>
                {pctText(row.withinTarget.pct)}
                {row.withinTarget.pending > 0 && (
                  <span className="block text-xs text-slate-500">{row.withinTarget.pending} pending</span>
                )}
              </td>
              <td className={num}>{pctText(row.withinOneWorkingDay.pct)}</td>
              <td className={num}>{row.response.pending}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * Reopen rate
 * ------------------------------------------------------------------------- */

type ReopenRow = { name: string; resolutions: number; reopened: number; ratePct: number | null };

type ReopenReport = {
  range: { since: string; until: string };
  totals: {
    resolutions: number;
    reopened: number;
    ratePct: number | null;
    byReporter: number;
    byStaff: number;
  };
  byApplication: ReopenRow[];
  byCategory: ReopenRow[];
  byResolver: ReopenRow[];
  repeated: {
    issueId: string;
    issueNumber: string;
    title: string;
    application: string;
    reopens: number;
  }[];
};

export function ReopenRateReport(props: FlowProps) {
  const result = useFlow<ReopenReport>('reopens', props);
  return (
    <Gate result={result} label="Counting reopened issues">
      {(data) => <ReopenBody data={data} />}
    </Gate>
  );
}

function ReopenBody({ data }: { data: ReopenReport }) {
  const { totals } = data;
  if (totals.resolutions === 0) {
    return (
      <Panel>
        <EmptyState title="Nothing was resolved in this period">
          There is no reopen rate to show for {rangeText(data.range)}.
        </EmptyState>
      </Panel>
    );
  }
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Resolutions" value={totals.resolutions} hint="in the selected range" />
        <Stat label="Reopened" value={totals.reopened} hint="came back to Open" />
        <Stat label="Reopen rate" value={pctText(totals.ratePct)} hint="reopened of resolutions" />
        <Stat
          label="Reopened by"
          value={`${totals.byReporter} / ${totals.byStaff}`}
          hint="reporter / staff"
        />
      </div>

      <Note>
        {rangeText(data.range)}. A resolution counts as reopened when the next status change is
        back to Open. An automatic close is not a reopen.
      </Note>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Panel title="By application">
          <RateTable
            caption="Reopen rate by application"
            firstColumn="Application"
            rows={data.byApplication}
          />
        </Panel>
        <Panel title="By category">
          <RateTable
            caption="Reopen rate by category"
            firstColumn="Category"
            rows={data.byCategory}
          />
        </Panel>
        <Panel title="By person who resolved">
          <RateTable
            caption="Reopen rate by person who resolved"
            firstColumn="Resolved by"
            rows={data.byResolver}
          />
        </Panel>
      </div>

      <Panel title="Reopened more than once">
        {data.repeated.length === 0 ? (
          <EmptyState title="No issue came back more than once" />
        ) : (
          <div className={`${table.wrap} relative`}>
            <table className="w-full min-w-[32rem] text-sm">
              <caption className="sr-only">Issues reopened more than once</caption>
              <thead>
                <tr className={table.head}>
                  <th scope="col" className={table.headCell}>
                    Issue
                  </th>
                  <th scope="col" className={table.headCell}>
                    Title
                  </th>
                  <th scope="col" className={table.headCell}>
                    Application
                  </th>
                  <th scope="col" className={`${table.headCell} text-right`}>
                    Reopens
                  </th>
                </tr>
              </thead>
              <tbody className={table.body}>
                {data.repeated.map((row) => (
                  <tr key={row.issueId} className={table.row}>
                    <td className={table.cell}>
                      <IssueLink id={row.issueId} issueNumber={row.issueNumber} />
                    </td>
                    <td className={`${table.cell} max-w-xs text-slate-700`}>{row.title}</td>
                    <td className={`${table.cell} text-slate-600`}>{row.application}</td>
                    <td className="py-3 text-right font-medium tabular-nums text-slate-900">
                      {row.reopens}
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

function RateTable({
  caption,
  firstColumn,
  rows,
}: {
  caption: string;
  firstColumn: string;
  rows: ReopenRow[];
}) {
  if (rows.length === 0) return <EmptyState title="Nothing to show" />;
  return (
    <div className={`${table.wrap} relative`}>
      <table className="w-full min-w-[20rem] text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className={table.head}>
            <th scope="col" className={table.headCell}>
              {firstColumn}
            </th>
            <th scope="col" className={`${table.headCell} text-right`}>
              Resolved
            </th>
            <th scope="col" className={`${table.headCell} text-right`}>
              Reopened
            </th>
            <th scope="col" className="w-28 pb-2 font-semibold">
              Rate
            </th>
          </tr>
        </thead>
        <tbody className={table.body}>
          {rows.map((row) => (
            <tr key={row.name} className={table.row}>
              <th scope="row" className="py-3 pr-3 text-left font-medium text-slate-900">
                {row.name}
              </th>
              <td className="py-3 pr-3 text-right tabular-nums text-slate-700">
                {row.resolutions}
              </td>
              <td className="py-3 pr-3 text-right tabular-nums text-slate-700">{row.reopened}</td>
              <td className="py-3">
                <div className="flex items-center gap-2">
                  <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.min(100, row.ratePct ?? 0)}%`, backgroundColor: SERIES_COLOUR }}
                    />
                  </div>
                  <span className="tabular-nums text-slate-700">{pctText(row.ratePct)}</span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * Backlog trend
 * ------------------------------------------------------------------------- */

type BacklogReport = {
  granularity: 'day' | 'month';
  range: { since: string; until: string };
  steps: {
    start: string;
    end: string;
    backlog: number;
    created: number;
    left: number;
    returned: number;
    net: number;
  }[];
  summary: {
    startBacklog: number;
    endBacklog: number;
    created: number;
    left: number;
    returned: number;
  };
};

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');

export function BacklogTrendReport(props: FlowProps) {
  const result = useFlow<BacklogReport>('backlog', props);
  return (
    <Gate result={result} label="Rebuilding the backlog">
      {(data) => <BacklogBody data={data} />}
    </Gate>
  );
}

function BacklogBody({ data }: { data: BacklogReport }) {
  const { summary } = data;

  if (data.steps.length === 0) {
    return (
      <Panel>
        <EmptyState title="No history in this period" />
      </Panel>
    );
  }

  const label = (step: { start: string; end: string }) => {
    if (data.granularity === 'day') return DAY_LABEL.format(new Date(step.start));
    // A month bucket cut short by the range says which days it covers.
    const start = new Date(step.start);
    const lastDay = new Date(new Date(step.end).getTime() - 86_400_000);
    const nextMonth = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1);
    const partial = start.getUTCDate() !== 1 || new Date(step.end).getTime() < nextMonth;
    const month = MONTH_LABEL.format(start);
    return partial
      ? `${month} (${SHORT_DAY.format(start)} – ${SHORT_DAY.format(lastDay)})`
      : month;
  };
  const rows = data.steps.map((step) => ({ ...step, label: label(step) }));
  const change = summary.endBacklog - summary.startBacklog;
  const firstColumn = data.granularity === 'month' ? 'Month' : 'Date';

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Backlog at start" value={summary.startBacklog} hint="open or in progress" />
        <Stat
          label="Backlog now"
          value={summary.endBacklog}
          hint={`${signed(change)} since the start`}
        />
        <Stat label="Created" value={summary.created} hint="new issues" />
        <Stat label="Left the backlog" value={summary.left} hint="resolved or closed" />
        <Stat label="Reopened back in" value={summary.returned} hint="returned to Open" />
      </div>

      <Note>
        {rangeText(data.range)}. The backlog is the issues that were Open or In Progress at the end
        of each step, rebuilt from the change history.
      </Note>

      <Panel title="Backlog over time">
        <div
          className="h-72 w-full"
          role="img"
          aria-label={`Backlog went from ${summary.startBacklog} to ${summary.endBacklog}; the table below has every step.`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 4, left: -16 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis
                dataKey="label"
                stroke={AXIS}
                tick={{ fontSize: 12, fill: AXIS }}
                tickLine={false}
                axisLine={{ stroke: GRID }}
                minTickGap={16}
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
              <Line
                type="monotone"
                dataKey="backlog"
                name="Backlog"
                stroke={SERIES_COLOUR}
                strokeWidth={2}
                dot={{ r: 3, strokeWidth: 2, fill: '#fff' }}
                isAnimationActive={false}
                activeDot={{ r: 5 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className={`${table.wrap} relative mt-4`}>
          <table className="w-full min-w-[32rem] text-sm">
            <caption className="sr-only">Backlog, created, left and reopened per step</caption>
            <thead>
              <tr className={table.head}>
                <th scope="col" className={table.headCell}>
                  {firstColumn}
                </th>
                {['Backlog', 'Created', 'Left', 'Reopened', 'Net'].map((name) => (
                  <th key={name} scope="col" className={`${table.headCell} text-right`}>
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className={table.body}>
              {rows.map((row) => (
                <tr key={row.start} className={table.row}>
                  <th scope="row" className="py-3 pr-3 text-left font-medium text-slate-700">
                    {row.label}
                  </th>
                  <td className="py-3 pr-3 text-right font-medium tabular-nums text-slate-900">
                    {row.backlog}
                  </td>
                  <td className="py-3 pr-3 text-right tabular-nums text-slate-700">{row.created}</td>
                  <td className="py-3 pr-3 text-right tabular-nums text-slate-700">{row.left}</td>
                  <td className="py-3 pr-3 text-right tabular-nums text-slate-700">
                    {row.returned}
                  </td>
                  <td className="py-3 pr-3 text-right font-medium tabular-nums text-slate-900">
                    {signed(row.net)}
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
