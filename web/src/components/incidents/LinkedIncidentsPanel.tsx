import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { api } from '../../lib/api';
import type { IncidentListItem } from '../../lib/incident-api-types';
import { Panel, focusRing } from '../design';
import { IncidentStatusBadge, SeverityBadge } from './shared';

/**
 * FR-13.11 - the incidents linked to an issue that this viewer can see. The
 * panel does not exist when there are none, so it never hints at a hidden one.
 */
export function LinkedIncidentsPanel({ issueId }: { issueId: string }) {
  const incidents = useQuery({
    queryKey: ['incidents', 'for-issue', issueId],
    queryFn: () => api.get<{ data: IncidentListItem[] }>(`/incidents/for-issue/${issueId}`),
  });
  const rows = incidents.data?.data ?? [];
  if (rows.length === 0) return null;

  return (
    <Panel title="Linked incidents">
      <ul className="space-y-3 text-sm">
        {rows.map((incident) => (
          <li key={incident.id} className="flex flex-wrap items-center gap-2">
            <Link
              to={`/incidents/${incident.id}`}
              className={clsx('font-mono font-semibold text-secondary hover:underline', focusRing)}
            >
              {incident.number}
            </Link>
            <SeverityBadge severity={incident.severity} />
            <IncidentStatusBadge status={incident.status} />
            <span className="w-full break-words text-slate-600">{incident.title}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
