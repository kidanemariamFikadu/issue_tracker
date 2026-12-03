import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { api } from '../../lib/api';
import type { IncidentListItem, IncidentStatus } from '../../lib/incident-api-types';
import { CLASS_LABELS, STATUS_LABELS, boardColumns, boardQuery, externalFlag, type ListState } from '../../lib/incidents';
import type { Paginated } from '../../lib/types';
import { EmptyState, Spinner } from '../ui';
import { focusRing } from '../design';
import { Flag, ServerError, SeverityBadge } from './shared';

const STEP = 20;

/**
 * FR-13.15 - one column per status, filled by the same GET /incidents as the
 * table. Read-only: most moves need a reason or a summary, so they are made on
 * the incident itself.
 */
export function IncidentBoard({ state }: { state: ListState }) {
  const columns = boardColumns(state.filters.status);
  return (
    <div className="overflow-x-auto pb-2">
      <div
        className={clsx(
          'grid gap-3',
          columns.length === 1 ? 'grid-cols-1' : 'grid-flow-col auto-cols-[16rem]',
        )}
      >
        {columns.map((status) => (
          <Column key={status} status={status} state={state} />
        ))}
      </div>
    </div>
  );
}

function Column({ status, state }: { status: IncidentStatus; state: ListState }) {
  const [count, setCount] = useState(STEP);
  const request = boardQuery(state, status, count);
  const incidents = useQuery({
    queryKey: ['incidents', 'board', request],
    queryFn: () => api.get<Paginated<IncidentListItem>>(`/incidents${request}`),
    placeholderData: (previous) => previous,
  });
  const rows = incidents.data?.data ?? [];
  const total = incidents.data?.meta.total ?? 0;

  return (
    <section
      aria-label={`${STATUS_LABELS[status]} incidents`}
      className="flex min-h-[12rem] flex-col rounded-2xl border border-slate-200 bg-slate-50 p-2"
    >
      <h2 className="flex items-center justify-between px-2 py-1.5 text-sm font-semibold">
        {STATUS_LABELS[status]}
        <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-slate-500">
          {incidents.data ? total : '…'}
        </span>
      </h2>
      <div className="flex-1 space-y-2">
        {incidents.isLoading ? (
          <Spinner />
        ) : incidents.isError ? (
          <ServerError error={incidents.error} />
        ) : rows.length === 0 ? (
          <EmptyState title="Nothing here" />
        ) : (
          rows.map((incident) => <Card key={incident.id} incident={incident} />)
        )}
      </div>
      {rows.length < total && (
        <button
          type="button"
          onClick={() => setCount((n) => Math.min(100, n + STEP))}
          disabled={count >= 100}
          className={clsx('mt-2 rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-white', focusRing)}
        >
          {count >= 100
            ? `Showing the latest 100 of ${total} - narrow the filters to see more`
            : `Show more (${total - rows.length} left)`}
        </button>
      )}
    </section>
  );
}

function Card({ incident }: { incident: IncidentListItem }) {
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <Link
          to={`/incidents/${incident.id}`}
          className={clsx('font-mono text-sm font-semibold text-secondary hover:underline', focusRing)}
        >
          {incident.number}
        </Link>
        <SeverityBadge severity={incident.severity} />
      </div>
      <Link
        to={`/incidents/${incident.id}`}
        className={clsx('mt-1 block break-words text-sm font-medium hover:underline', focusRing)}
      >
        {incident.title}
      </Link>
      <p className="mt-1 text-xs text-slate-500">
        {CLASS_LABELS[incident.class]} · {incident.lead?.name ?? 'No lead'}
      </p>
      {externalFlag(incident.external) && (
        <p className="mt-2">
          <Flag tone={incident.external.state === 'overdue' ? 'bad' : 'warn'}>
            {externalFlag(incident.external)}
          </Flag>
        </p>
      )}
    </article>
  );
}
