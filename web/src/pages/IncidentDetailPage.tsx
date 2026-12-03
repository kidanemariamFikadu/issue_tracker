import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import type { IncidentDetail } from '../lib/incident-api-types';
import { CLASS_LABELS, detailRows } from '../lib/incidents';
import { Alert, Button, Spinner } from '../components/ui';
import { Page, Panel, focusRing } from '../components/design';
import {
  AccessLogPanel,
  DeletedNotice,
  DeletePanel,
  MailFailuresPanel,
} from '../components/incidents/AdminPanels';
import { EditIncident } from '../components/incidents/EditIncident';
import {
  ActionsPanel,
  FilesPanel,
  LinkedIssuesPanel,
  PeoplePanel,
  ReviewPanel,
  TimelinePanel,
} from '../components/incidents/RecordPanels';
import {
  ExternalReportPanel,
  ParticipantsPanel,
  ResponsePanel,
} from '../components/incidents/ResponsePanels';
import {
  detailKey,
  IncidentStatusBadge,
  SeverityBadge,
  when,
} from '../components/incidents/shared';

/** FR-13.9 - one incident, as this viewer may see it. */
export function IncidentDetailPage() {
  const { id = '' } = useParams();
  const incident = useQuery({
    queryKey: detailKey(id),
    queryFn: () => api.get<IncidentDetail>(`/incidents/${id}`),
  });

  if (incident.isLoading) return <Spinner label="Loading incident" />;
  if (!incident.data) {
    return (
      <Alert title="Cannot open this incident">
        {incident.error instanceof ApiError
          ? incident.error.message
          : 'Something went wrong loading it.'}
      </Alert>
    );
  }
  // Keyed, so no half-typed form follows the reader to another incident.
  return <Record key={incident.data.id} incident={incident.data} />;
}

function Record({ incident }: { incident: IncidentDetail }) {
  const [editing, setEditing] = useState(false);
  const canEdit = incident.rights.manage && !incident.isDeleted;

  return (
    <Page>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 max-w-3xl">
          <div className="flex items-center gap-2">
            <Link to="/incidents" className={`rounded text-sm text-slate-500 hover:underline ${focusRing}`}>
              Incidents
            </Link>
            <span className="text-slate-300">/</span>
            <span className="font-mono text-sm font-semibold text-slate-500">{incident.number}</span>
          </div>
          <h1 className="mt-2 break-words text-3xl font-bold leading-[1.1] tracking-tight sm:text-[2.25rem]">
            {incident.title}
          </h1>
          <p className="mt-3 text-[15px] text-slate-500">
            {CLASS_LABELS[incident.class]} · {incident.type.name} · reported by{' '}
            {incident.reporter.name} on {when(incident.createdAt)}
            {incident.restricted && ' · Restricted'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <IncidentStatusBadge status={incident.status} />
          <SeverityBadge severity={incident.severity} />
        </div>
      </div>

      <DeletedNotice incident={incident} />

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="min-w-0 space-y-5 lg:col-span-2">
          <Panel
            title="Details"
            action={
              canEdit && !editing ? (
                <Button size="sm" onClick={() => setEditing(true)}>
                  Edit
                </Button>
              ) : undefined
            }
          >
            {editing && canEdit ? (
              <EditIncident incident={incident} onClose={() => setEditing(false)} />
            ) : (
              <dl className="space-y-4 text-sm">
                <Item label="Description" value={incident.description} />
                {detailRows(incident.class, incident.details).map(([label, value]) => (
                  <Item key={label} label={label} value={value} />
                ))}
                <Item label="Happened" value={when(incident.occurredAt)} />
                <Item label="Noticed" value={when(incident.detectedAt)} />
                {incident.region && <Item label="Region" value={incident.region} />}
                {incident.location && (
                  <Item
                    label={incident.class === 'field_safety' ? 'Place' : 'Location'}
                    value={incident.location}
                  />
                )}
                {incident.applications.length > 0 && (
                  <Item
                    label="Affected applications"
                    value={incident.applications.map((a) => a.name).join(', ')}
                  />
                )}
                {incident.resolutionSummary && (
                  <Item label="Resolution summary" value={incident.resolutionSummary} />
                )}
                {incident.containedAt && <Item label="First contained" value={when(incident.containedAt)} />}
                {incident.resolvedAt && <Item label="First resolved" value={when(incident.resolvedAt)} />}
                {incident.closedAt && <Item label="Closed" value={when(incident.closedAt)} />}
              </dl>
            )}
          </Panel>

          <FilesPanel incident={incident} />
          <PeoplePanel incident={incident} />
          <TimelinePanel incident={incident} />
          <ReviewPanel incident={incident} />
          <ActionsPanel incident={incident} />
        </div>

        <div className="min-w-0 space-y-5">
          <ResponsePanel incident={incident} />
          <ExternalReportPanel incident={incident} />
          <ParticipantsPanel incident={incident} />
          <LinkedIssuesPanel incident={incident} />
          <MailFailuresPanel incident={incident} />
          <AccessLogPanel incident={incident} />
          <DeletePanel incident={incident} />
        </div>
      </div>
    </Page>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="font-semibold">{label}</dt>
      <dd className="mt-1 whitespace-pre-wrap break-words text-slate-700">{value}</dd>
    </div>
  );
}
