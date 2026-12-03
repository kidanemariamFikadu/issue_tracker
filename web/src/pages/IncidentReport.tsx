import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { DurationStats, ExternalAudience, ExternalRow, IncidentReportData } from '../lib/incident-api-types';
import { CLASSES, CLASS_LABELS, EXTERNAL_AUDIENCE_LABELS, formatHours, reportRequest } from '../lib/incidents';
import { PRESETS, presetRange } from '../lib/report-range';
import { EmptyState, Spinner, inputClass } from '../components/ui';
import { Panel, card, fieldLabel, focusRing, table } from '../components/design';
import { day, ServerError, when } from '../components/incidents/shared';

const pill = `rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600 transition hover:border-slate-300 hover:text-slate-900 ${focusRing}`;

/**
 * FR-13.15 - the admin incident report. The period and class live in the URL.
 * Rejected incidents are in no figure; only their number is shown.
 */
export function IncidentReport() {
  const [params, setParams] = useSearchParams();
  const request = reportRequest(params);

  const set = (changes: Record<string, string>) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );

  const report = useQuery({
    queryKey: ['reports', 'incidents', request.query],
    queryFn: () => api.get<IncidentReportData>(`/reports/incidents${request.query}`),
    enabled: !request.error,
    placeholderData: (previous) => previous,
  });

  return (
    <div className="space-y-5">
      <Panel>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <label>
              <span className={fieldLabel}>From</span>
              <input type="date" className={inputClass} value={request.from} onChange={(e) => set({ from: e.target.value })} />
            </label>
            <label>
              <span className={fieldLabel}>To</span>
              <input type="date" className={inputClass} value={request.to} onChange={(e) => set({ to: e.target.value })} />
            </label>
            <label>
              <span className={fieldLabel}>Class</span>
              <select className={inputClass} value={request.cls} onChange={(e) => set({ class: e.target.value })}>
                <option value="">All classes</option>
                {CLASSES.map((c) => (
                  <option key={c} value={c}>
                    {CLASS_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Quick ranges">
            <button type="button" className={pill} onClick={() => set({ from: '', to: '' })}>
              Default (last 90 days)
            </button>
            {PRESETS.map((preset) => (
              <button key={preset.id} type="button" className={pill} onClick={() => set(presetRange(preset.id, new Date()))}>
                {preset.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-500">
            Incidents are counted by the day they were reported (UTC). Both days are included.
          </p>
          {request.error && (
            <p role="alert" className="text-sm font-medium text-red-700">
              {request.error}
            </p>
          )}
        </div>
      </Panel>

      {request.error ? null : report.isError ? (
        <ServerError error={report.error} />
      ) : !report.data ? (
        <Spinner label="Building the report" />
      ) : (
        <Figures data={report.data} />
      )}
    </div>
  );
}

function Figures({ data }: { data: IncidentReportData }) {
  const period = `${day(`${data.period.from}T00:00:00`)} to ${day(`${data.period.to}T00:00:00`)}`;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Incidents" value={data.total} hint={period} />
        <Stat label="Reopened" value={data.reopened.count} hint="of those in the period" />
        <Stat label="Open actions" value={data.actions.open} hint="as of now" />
        <Stat label="Overdue actions" value={data.actions.overdue} hint="as of now" />
      </div>
      <p className="text-sm text-slate-600">
        Rejected (not an incident) in this period: <span className="font-semibold">{data.rejected}</span>.
        Rejected incidents are left out of every other figure on this report.
      </p>

      <div className="grid gap-5 lg:grid-cols-3">
        <Counts title="By class" rows={data.byClass.map((r) => [r.label, r.count])} />
        <Counts title="By severity" rows={data.bySeverity.map((r) => [r.label, r.count])} />
        <Counts
          title="By type"
          rows={data.byType.map((r) => [`${r.name} (${CLASS_LABELS[r.class]})`, r.count])}
        />
      </div>

      <Panel title="Response times" description="Measured in clock time from when each incident was reported.">
        <Table
          head={['', 'Incidents', 'Median', '90th percentile']}
          rows={(
            [
              ['Time to acknowledge', data.timeTo.acknowledge],
              ['Time to contain', data.timeTo.contain],
              ['Time to resolve', data.timeTo.resolve],
            ] as [string, DurationStats][]
          ).map(([label, s]) => [label, s.count, formatHours(s.medianHours), formatHours(s.p90Hours)])}
        />
      </Panel>

      <Panel
        title="Acknowledgement targets"
        description="SEV1 within 1 hour, SEV2 within 4 hours, SEV3 within 1 working day, SEV4 within 3 working days."
      >
        <Table
          head={['Severity', 'Met', 'Missed', 'Still within target']}
          rows={data.ackTargets.map((r) => [r.label, r.met, r.missed, r.pending])}
        />
      </Panel>

      {data.reopened.incidents.length > 0 && (
        <Panel title="Reopened incidents">
          <Table
            head={['Incident', 'Times reopened']}
            rows={data.reopened.incidents.map((r) => [<IncidentRef key={r.id} id={r.id} number={r.number} />, r.reopens])}
          />
        </Panel>
      )}

      <Panel
        title="External reporting"
        description="Every incident with a duty or a recorded report, whatever the period."
      >
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-3">
            <Stat label="Outstanding" value={data.external.outstanding} hint="due, an audience not yet told" />
            <Stat label="Overdue" value={data.external.overdue} hint="deadline passed" />
            <Stat label="Reported late" value={data.external.late} hint="after the deadline" />
          </div>
          <ExternalList title="Outstanding" rows={data.external.items.outstanding} />
          <ExternalList title="Overdue" rows={data.external.items.overdue} />
          <ExternalList title="Reported late" rows={data.external.items.late} />
        </div>
      </Panel>
    </>
  );
}

function IncidentRef({ id, number }: { id: string; number: string }) {
  return (
    <Link to={`/incidents/${id}`} className="font-mono font-semibold text-secondary hover:underline">
      {number}
    </Link>
  );
}

function ExternalList({ title, rows }: { title: string; rows: ExternalRow[] }) {
  if (rows.length === 0) return null;
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      <Table
        head={['Incident', 'Deadline', 'Still to tell', 'Told late', 'Settled']}
        rows={rows.map((r) => [
          <IncidentRef key={r.id} id={r.id} number={r.number} />,
          r.dueAt ? when(r.dueAt) : '—',
          // FR-13.20 - per audience: who is still outstanding, and who was settled late.
          r.outstanding.length ? audienceNames(r.outstanding) : '—',
          r.late.length ? audienceNames(r.late) : '—',
          r.reportedAt ? when(r.reportedAt) : 'Not yet',
        ])}
      />
    </div>
  );
}

const audienceNames = (audiences: ExternalAudience[]) =>
  audiences.map((a) => EXTERNAL_AUDIENCE_LABELS[a]).join(', ');

function Counts({ title, rows }: { title: string; rows: [string, number][] }) {
  return (
    <Panel title={title}>
      {rows.length === 0 ? (
        <EmptyState title="Nothing in this period" />
      ) : (
        <ul className="space-y-2 text-sm">
          {rows.map(([label, count]) => (
            <li key={label} className="flex justify-between gap-3">
              <span className="min-w-0 break-words text-slate-700">{label}</span>
              <span className="font-semibold">{count}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className={table.wrap}>
      <table className="w-full min-w-[28rem] text-sm">
        <thead>
          <tr className={table.head}>
            {head.map((label, i) => (
              <th key={i} className={table.headCell}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={table.body}>
          {rows.map((row, i) => (
            <tr key={i} className={table.row}>
              {row.map((cell, j) => (
                <td key={j} className={table.cell}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className={`${card} p-4`}>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-0.5 text-2xl font-bold tracking-tight">{value}</p>
      <p className="mt-0.5 text-xs text-slate-400">{hint}</p>
    </div>
  );
}
