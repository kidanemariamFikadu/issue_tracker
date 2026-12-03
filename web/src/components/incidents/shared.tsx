import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import clsx from 'clsx';
import { ApiError, api, query } from '../../lib/api';
import type {
  IncidentDetail,
  IncidentMeta,
  IncidentSeverity,
  IncidentStatus,
} from '../../lib/incident-api-types';
import { SEVERITY_LABELS, STATUS_LABELS } from '../../lib/incidents';
import { Alert } from '../ui';

export const detailKey = (id: string) => ['incidents', 'detail', id] as const;

export const when = (iso: string) => format(new Date(iso), 'd MMM yyyy, HH:mm');
export const day = (iso: string) => format(new Date(iso), 'd MMM yyyy');

const badge =
  'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset';

/* Severity and status colours carry meaning, so they do not follow the theme. */
export function SeverityBadge({ severity }: { severity: IncidentSeverity }) {
  return (
    <span
      className={clsx(
        badge,
        severity === 'sev1' && 'bg-red-100 text-red-800 ring-red-300',
        severity === 'sev2' && 'bg-orange-50 text-orange-800 ring-orange-200',
        severity === 'sev3' && 'bg-amber-50 text-amber-800 ring-amber-200',
        severity === 'sev4' && 'bg-slate-50 text-slate-600 ring-slate-200',
      )}
    >
      {SEVERITY_LABELS[severity]}
    </span>
  );
}

export function IncidentStatusBadge({ status }: { status: IncidentStatus }) {
  return (
    <span
      className={clsx(
        badge,
        status === 'reported' && 'bg-blue-50 text-blue-700 ring-blue-200',
        status === 'acknowledged' && 'bg-sky-50 text-sky-800 ring-sky-200',
        status === 'investigating' && 'bg-amber-50 text-amber-800 ring-amber-200',
        status === 'contained' && 'bg-violet-50 text-violet-700 ring-violet-200',
        status === 'resolved' && 'bg-emerald-50 text-emerald-700 ring-emerald-200',
        status === 'closed' && 'bg-slate-100 text-slate-600 ring-slate-300',
        status === 'rejected' && 'bg-white text-slate-500 ring-slate-300',
      )}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}

export function Flag({
  tone,
  children,
}: {
  tone: 'bad' | 'warn' | 'good' | 'quiet';
  children: React.ReactNode;
}) {
  return (
    <span
      className={clsx(
        badge,
        tone === 'bad' && 'bg-red-50 text-red-700 ring-red-200',
        tone === 'warn' && 'bg-amber-50 text-amber-800 ring-amber-200',
        tone === 'good' && 'bg-emerald-50 text-emerald-700 ring-emerald-200',
        tone === 'quiet' && 'bg-slate-50 text-slate-600 ring-slate-200',
      )}
    >
      {children}
    </span>
  );
}

/** The server's own words, including what it said about each field. */
export function ServerError({ error }: { error: unknown }) {
  if (!error) return null;
  if (!(error instanceof ApiError)) return <Alert>That did not go through. Please try again.</Alert>;
  const fields = Object.values(error.fieldErrors).filter((m) => m !== error.message);
  return (
    <Alert>
      {error.message}
      {fields.length > 0 && (
        <ul className="mt-1 list-inside list-disc">
          {fields.map((message, i) => (
            <li key={i}>{message}</li>
          ))}
        </ul>
      )}
    </Alert>
  );
}

/** A clock that ticks, for time left against a deadline. */
export function useNow(everyMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return now;
}

export function useIncidentMeta(incidentId?: string, enabled = true) {
  return useQuery({
    queryKey: ['incidents', 'meta', incidentId ?? ''],
    queryFn: () => api.get<IncidentMeta>(`/incidents/meta${query({ incidentId })}`),
    enabled,
    staleTime: 60_000,
  });
}

/**
 * After a write: the answer is the fresh detail, so it is stored rather than
 * fetched again (every read of a restricted incident is logged, FR-13.17), and
 * everything else about incidents and notifications is invalidated.
 */
export async function refreshIncidents(
  client: QueryClient,
  detail?: IncidentDetail,
  alsoIssues = false,
) {
  if (detail) client.setQueryData(detailKey(detail.id), detail);
  await Promise.all([
    client.invalidateQueries({
      queryKey: ['incidents'],
      predicate: (q) => !(detail && q.queryKey[1] === 'detail' && q.queryKey[2] === detail.id),
    }),
    client.invalidateQueries({ queryKey: ['notifications'] }),
    ...(alsoIssues
      ? [
          client.invalidateQueries({ queryKey: ['issues'] }),
          client.invalidateQueries({ queryKey: ['dashboard'] }),
        ]
      : []),
  ]);
}

/** One write against one incident. Each panel shows its own refusal. */
export function useIncidentMutation<V = void>(
  incidentId: string,
  mutationFn: (variables: V) => Promise<IncidentDetail>,
  options: { alsoIssues?: boolean; onDone?: () => void } = {},
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async (detail) => {
      options.onDone?.();
      await refreshIncidents(client, detail, options.alsoIssues);
    },
    onError: async (error) => {
      // Someone else got there first: show what is true now.
      if (error instanceof ApiError && error.status === 409) {
        await client.invalidateQueries({ queryKey: detailKey(incidentId) });
      }
    },
  });
}
