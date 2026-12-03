import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../../lib/api';
import type { IncidentDetail } from '../../lib/incident-api-types';
import type { Issue } from '../../lib/types';
import { Alert } from '../ui';
import { detailKey, refreshIncidents, ServerError } from './shared';

type Prefill = { title: string; description: string; expectedActual: string; applicationId: string };

/**
 * FR-13.11 - "Create issue from incident": the new issue form prefilled from a
 * service incident, and the link made once the issue is filed. The incident's
 * number is deliberately not written into the issue: a link never widens
 * visibility, and the issue may be read by people who cannot see the incident.
 */
export function useIncidentPrefill(incidentId: string | null, apply: (values: Prefill) => void) {
  const client = useQueryClient();
  const applied = useRef(false);
  const incident = useQuery({
    queryKey: detailKey(incidentId ?? ''),
    queryFn: () => api.get<IncidentDetail>(`/incidents/${incidentId}`),
    enabled: Boolean(incidentId),
  });
  const usable = incident.data?.class === 'service' ? incident.data : null;

  useEffect(() => {
    if (!usable || applied.current) return;
    applied.current = true;
    apply({
      title: usable.title,
      description: usable.description,
      expectedActual: usable.details.userImpact
        ? `Expected: \nActual: ${usable.details.userImpact}`
        : '',
      applicationId: usable.applications[0] ? String(usable.applications[0].id) : '',
    });
  }, [usable, apply]);

  /** Links the new issue; answers a notice to show on it when that fails. */
  const link = async (issue: Issue): Promise<string | null> => {
    if (!incidentId) return null;
    try {
      const detail = await api.post<IncidentDetail>(`/incidents/${incidentId}/issues`, {
        issueId: issue.id,
      });
      await refreshIncidents(client, detail);
      return null;
    } catch (caught) {
      const why = caught instanceof ApiError ? caught.message : 'The request did not go through.';
      return `${issue.issueNumber} was filed, but it could not be linked to the incident: ${why} You can link it by number on the incident.`;
    }
  };

  const banner = !incidentId ? null : incident.isError ? (
    <ServerError error={incident.error} />
  ) : usable ? (
    <Alert tone="info" title="Creating an issue from an incident">
      This will be linked to{' '}
      <Link to={`/incidents/${usable.id}`} className="font-mono font-semibold hover:underline">
        {usable.number}
      </Link>
      . The text below was copied from it. People who can see the issue may not be able to see the
      incident, so remove anything they should not read.
    </Alert>
  ) : incident.data ? (
    <Alert tone="warning">Only a service incident can prefill an issue.</Alert>
  ) : null;

  return { banner, link };
}
