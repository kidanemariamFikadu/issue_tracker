import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { api, apiHref } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import type {
  IncidentDetail,
  IncidentListItem,
  IncidentTypeAdmin,
} from '../lib/incident-api-types';
import {
  CLASSES,
  CLASS_LABELS,
  externalFlag,
  PAGE_SIZES,
  SEVERITIES,
  SEVERITY_LABELS,
  STATUSES,
  STATUS_LABELS,
  exportQuery,
  hasFilters,
  listQuery,
  patchParams,
  readListState,
  type SortKey,
} from '../lib/incidents';
import type { NamedRef, Paginated } from '../lib/types';
import { Button, EmptyState, Spinner, inputClass } from '../components/ui';
import {
  Page,
  PageHeader,
  Panel,
  Pill,
  Segmented,
  fieldLabel,
  focusRing,
  table,
} from '../components/design';
import { IncidentBoard } from '../components/incidents/IncidentBoard';
import { MyActionsPanel } from '../components/incidents/MyActionsPanel';
import {
  day,
  Flag,
  IncidentStatusBadge,
  refreshIncidents,
  ServerError,
  SeverityBadge,
  useIncidentMeta,
} from '../components/incidents/shared';

const COLUMNS: { key: SortKey | null; label: string }[] = [
  { key: 'number', label: 'Incident' },
  { key: 'title', label: 'Title' },
  { key: 'severity', label: 'Severity' },
  { key: 'status', label: 'Status' },
  { key: null, label: 'Lead' },
  { key: 'occurredAt', label: 'Happened' },
  { key: 'createdAt', label: 'Reported' },
];

const linkButton =
  'inline-flex items-center justify-center rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:border-slate-300 hover:text-slate-900';

/**
 * FR-13.15 - the incident list and board. Search, filters, sort, page and view
 * all live in the address (FR-4.4). Visibility is the server's (FR-13.8).
 */
export function IncidentListPage() {
  const [params, setParams] = useSearchParams();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const state = readListState(params, can('incident.manage'));
  const { filters } = state;

  const update = (changes: Record<string, string | null>) =>
    setParams((previous) => patchParams(previous, changes), { replace: true });

  const request = listQuery(state);
  const incidents = useQuery({
    queryKey: ['incidents', 'list', request],
    queryFn: () => api.get<Paginated<IncidentListItem>>(`/incidents${request}`),
    placeholderData: (previous) => previous,
    enabled: state.view === 'table',
  });

  const restore = useMutation({
    mutationFn: (id: string) => api.post<IncidentDetail>(`/incidents/${id}/restore`),
    onSuccess: (detail) => refreshIncidents(queryClient, detail),
  });

  const toggleSort = (key: SortKey) =>
    update(
      state.sort === key
        ? { sort: key, direction: state.direction === 'asc' ? 'desc' : 'asc' }
        : // Severity reads worst first when ascending (SEV1 before SEV4).
          { sort: key, direction: key === 'title' || key === 'severity' ? 'asc' : 'desc' },
    );

  const meta = incidents.data?.meta;

  return (
    <Page>
      <PageHeader
        title={state.deleted ? 'Deleted incidents' : 'Incidents'}
        subtitle={
          state.deleted
            ? 'Records removed as entered in error. Hidden from every other view.'
            : 'Events that need a coordinated response and an account of what happened.'
        }
        actions={
          <>
            {!state.deleted && (
              <Segmented
                label="View"
                value={state.view}
                options={[
                  { value: 'table', label: 'Table' },
                  { value: 'board', label: 'Board' },
                ]}
                onChange={(view) => update({ view: view === 'board' ? 'board' : null })}
              />
            )}
            {can('incident.export') && (
              <>
                <a
                  href={apiHref(`/incidents/export${exportQuery(state, false)}`)}
                  className={clsx(linkButton, focusRing)}
                >
                  Export CSV
                </a>
                {/* FR-13.16 - names leave only on a separate, explicit choice. */}
                <a
                  href={apiHref(`/incidents/export${exportQuery(state, true)}`)}
                  className={clsx(linkButton, focusRing)}
                  onClick={(event) => {
                    if (
                      !window.confirm(
                        'This file will contain the names and contact details of people involved in field and safety incidents. The export is recorded. Continue?',
                      )
                    ) {
                      event.preventDefault();
                    }
                  }}
                >
                  Export with people’s names
                </a>
              </>
            )}
            {can('incident.report') && (
              <Link
                to="/incidents/new"
                className={clsx(
                  'inline-flex items-center justify-center rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-fg transition hover:bg-primary-hover',
                  focusRing,
                )}
              >
                Report an incident
              </Link>
            )}
          </>
        }
      />

      {!state.deleted && <MyActionsPanel />}

      <div className="flex flex-wrap gap-2">
        {can('incident.manage') && (
          <Pill
            active={state.deleted}
            aria-pressed={state.deleted}
            onClick={() => update({ deleted: state.deleted ? null : 'true' })}
          >
            Deleted
          </Pill>
        )}
        {hasFilters(filters) && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              setParams(state.view === 'board' ? { view: 'board' } : {}, { replace: true })
            }
          >
            Clear filters
          </Button>
        )}
      </div>

      <Filters state={state} update={update} />

      <ServerError error={restore.error} />

      {state.view === 'board' ? (
        <IncidentBoard state={state} />
      ) : (
        <Panel>
          {incidents.isError ? (
            <ServerError error={incidents.error} />
          ) : !incidents.data ? (
            <Spinner label="Loading incidents" />
          ) : incidents.data.data.length === 0 ? (
            <EmptyState title="No incidents match this view">
              Try clearing a filter, or widening your search.
            </EmptyState>
          ) : (
            <div className={table.wrap}>
              <table className="w-full min-w-[56rem] text-sm">
                <thead>
                  <tr className={table.head}>
                    {COLUMNS.map((column) => (
                      <th
                        key={column.label}
                        className={table.headCell}
                        aria-sort={
                          column.key === state.sort
                            ? state.direction === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : undefined
                        }
                      >
                        {column.key ? (
                          <button
                            type="button"
                            onClick={() => toggleSort(column.key!)}
                            className={clsx(
                              'inline-flex items-center gap-1 uppercase tracking-[0.08em] hover:text-slate-900',
                              focusRing,
                            )}
                          >
                            {column.label}
                            <span
                              aria-hidden
                              className={clsx(
                                'text-[0.6rem]',
                                state.sort === column.key ? 'text-slate-900' : 'text-slate-300',
                              )}
                            >
                              {state.sort === column.key && state.direction === 'desc' ? '▼' : '▲'}
                            </span>
                          </button>
                        ) : (
                          column.label
                        )}
                      </th>
                    ))}
                    {state.deleted && <th className="pb-2 font-semibold">Restore</th>}
                  </tr>
                </thead>
                <tbody className={table.body}>
                  {incidents.data.data.map((incident) => (
                    <tr key={incident.id} className={table.row}>
                      <td className={clsx(table.cell, 'whitespace-nowrap')}>
                        <Link
                          to={`/incidents/${incident.id}`}
                          className={clsx(
                            'font-mono font-semibold text-secondary hover:underline',
                            focusRing,
                          )}
                        >
                          {incident.number}
                        </Link>
                      </td>
                      <td className={clsx(table.cell, 'max-w-sm break-words')}>
                        <Link to={`/incidents/${incident.id}`} className="hover:underline">
                          {incident.title}
                        </Link>
                        <span className="mt-0.5 block text-xs text-slate-500">
                          {CLASS_LABELS[incident.class]} · {incident.type.name}
                          {incident.region ? ` · ${incident.region}` : ''}
                        </span>
                        {externalFlag(incident.external) && (
                          <span className="mt-1 block">
                            <Flag tone={incident.external.state === 'overdue' ? 'bad' : 'warn'}>
                              {externalFlag(incident.external)}
                            </Flag>
                          </span>
                        )}
                      </td>
                      <td className={table.cell}>
                        <SeverityBadge severity={incident.severity} />
                      </td>
                      <td className={table.cell}>
                        <IncidentStatusBadge status={incident.status} />
                      </td>
                      <td className={clsx(table.cell, 'text-slate-600')}>
                        {incident.lead?.name ?? <span className="text-amber-700">No lead</span>}
                      </td>
                      <td className={clsx(table.cell, 'whitespace-nowrap text-xs text-slate-500')}>
                        {day(incident.occurredAt)}
                      </td>
                      <td className={clsx(table.cell, 'whitespace-nowrap text-xs text-slate-500')}>
                        {day(incident.createdAt)}
                      </td>
                      {state.deleted && (
                        <td className="py-3 align-top">
                          <Button
                            size="sm"
                            disabled={restore.isPending}
                            onClick={() => restore.mutate(incident.id)}
                          >
                            Restore
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {meta && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <label className="flex items-center gap-2">
                  Rows per page
                  <select
                    className={clsx(
                      'rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs',
                      focusRing,
                    )}
                    value={state.perPage}
                    onChange={(event) => update({ perPage: event.target.value })}
                  >
                    {PAGE_SIZES.map((size) => (
                      <option key={size} value={size}>
                        {size}
                      </option>
                    ))}
                  </select>
                </label>
                <span>
                  Page {meta.page} of {meta.lastPage} · {meta.total} incidents
                </span>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={state.page <= 1}
                  onClick={() => update({ page: String(state.page - 1) })}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  disabled={state.page >= meta.lastPage}
                  onClick={() => update({ page: String(state.page + 1) })}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </Panel>
      )}
    </Page>
  );
}

function Filters({
  state,
  update,
}: {
  state: ReturnType<typeof readListState>;
  update: (changes: Record<string, string | null>) => void;
}) {
  const { can, session } = useAuth();
  const { filters } = state;
  const meta = useIncidentMeta();

  // Retired types still label old incidents; only an administrator can list them.
  const allTypes = useQuery({
    queryKey: ['incidents', 'types'],
    queryFn: () => api.get<{ data: IncidentTypeAdmin[] }>('/admin/incident-types'),
    enabled: can('incident.types'),
    staleTime: 60_000,
  });
  const people = useQuery({
    queryKey: ['users', 'lookup'],
    queryFn: () => api.get<{ data: (NamedRef & { role?: string })[] }>('/users/lookup'),
    enabled: session?.user.role !== 'admin',
    staleTime: 300_000,
  });

  const types = (
    allTypes.data?.data.map((t) => ({
      id: t.id,
      class: t.class,
      name: t.active ? t.name : `${t.name} (retired)`,
    })) ??
    meta.data?.types ??
    []
  ).filter((t) => !filters.class || t.class === filters.class);

  const leads =
    meta.data?.leadCandidates ?? (people.data?.data ?? []).filter((p) => p.role !== 'user');

  return (
    <Panel>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <Debounced
            label="Search"
            type="search"
            placeholder="Number, title or description"
            value={filters.search}
            onCommit={(search) => update({ search })}
          />
        </div>
        <Select
          label="Class"
          value={filters.class}
          onChange={(value) => update({ class: value })}
          options={CLASSES.map((c) => [c, CLASS_LABELS[c]])}
        />
        <Select
          label="Type"
          value={filters.typeId}
          onChange={(typeId) => update({ typeId })}
          options={types.map((t) => [
            String(t.id),
            filters.class ? t.name : `${t.name} (${CLASS_LABELS[t.class]})`,
          ])}
        />
        <Select
          label="Severity"
          value={filters.severity}
          onChange={(severity) => update({ severity })}
          options={SEVERITIES.map((s) => [s, SEVERITY_LABELS[s]])}
        />
        <Select
          label="Status"
          value={filters.status}
          onChange={(status) => update({ status })}
          options={STATUSES.map((s) => [s, STATUS_LABELS[s]])}
        />
        <Select
          label="Application"
          value={filters.applicationId}
          onChange={(applicationId) => update({ applicationId })}
          options={(meta.data?.applications ?? []).map((a) => [String(a.id), a.name])}
        />
        <Debounced
          label="Region"
          placeholder="Exact region name"
          value={filters.region}
          onCommit={(region) => update({ region })}
        />
        <Select
          label="Lead"
          value={filters.leadId}
          onChange={(leadId) => update({ leadId })}
          options={leads.map((p) => [p.id, p.name])}
        />
        <label>
          <span className={fieldLabel}>Reported from</span>
          <input
            type="date"
            className={inputClass}
            value={filters.from}
            max={filters.to || undefined}
            onChange={(event) => update({ from: event.target.value })}
          />
        </label>
        <label>
          <span className={fieldLabel}>Reported to</span>
          <input
            type="date"
            className={inputClass}
            value={filters.to}
            min={filters.from || undefined}
            onChange={(event) => update({ to: event.target.value })}
          />
        </label>
      </div>
    </Panel>
  );
}

/** A text box that writes to the address after a pause, and follows it back. */
function Debounced({
  label,
  value,
  onCommit,
  ...rest
}: {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  type?: string;
  placeholder?: string;
}) {
  const [text, setText] = useState(value);
  const timer = useRef(0);
  const sent = useRef(value);

  // Follow a change made elsewhere (Clear filters, Back), not our own echo.
  useEffect(() => {
    if (value !== sent.current) {
      window.clearTimeout(timer.current);
      sent.current = value;
      setText(value);
    }
  }, [value]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <label>
      <span className={fieldLabel}>{label}</span>
      <input
        {...rest}
        className={inputClass}
        value={text}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => {
            sent.current = next;
            onCommit(next);
          }, 350);
        }}
      />
    </label>
  );
}

function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: [string, string][];
}) {
  return (
    <label>
      <span className={fieldLabel}>{label}</span>
      <select className={inputClass} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Any</option>
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
