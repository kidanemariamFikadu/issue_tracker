import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import type { AccessLogEntry, IncidentDetail } from '../../lib/incident-api-types';
import { accessLabel, mailKindLabel } from '../../lib/incidents';
import type { Paginated } from '../../lib/types';
import { Alert, Button, Field, Spinner, inputClass } from '../ui';
import { Panel } from '../design';
import { detailKey, refreshIncidents, ServerError, useIncidentMutation, when } from './shared';

/** FR-13.19 - a failed email is shown to administrators; it never blocks a save. */
export function MailFailuresPanel({ incident }: { incident: IncidentDetail }) {
  if (!incident.emailFailures || incident.emailFailures.length === 0) return null;
  return (
    <Panel title="Email not delivered">
      <ul className="space-y-3 text-sm">
        {incident.emailFailures.map((mail) => (
          <li key={mail.id}>
            <p className="font-semibold">
              {mailKindLabel(mail.kind)} to {mail.user.name}
            </p>
            <p className="break-words text-red-700">{mail.lastError}</p>
            <p className="text-xs text-slate-500">
              Queued {when(mail.createdAt)} · {mail.attempts} attempts ·{' '}
              {mail.nextAttemptAt ? `next try ${when(mail.nextAttemptAt)}` : 'no further tries'}
            </p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** FR-13.17 - a soft delete with a reason, for a record entered in error. */
export function DeletePanel({ incident }: { incident: IncidentDetail }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const remove = useMutation({
    mutationFn: () => api.delete<unknown>(`/incidents/${incident.id}`, { reason }),
    onSuccess: async () => {
      client.removeQueries({ queryKey: detailKey(incident.id) });
      navigate('/incidents?deleted=true');
      await refreshIncidents(client);
    },
  });
  if (!incident.rights.admin || incident.isDeleted) return null;

  return (
    <Panel title="Entered in error?">
      <p className="text-sm text-slate-600">
        Deleting hides the incident from lists, counts and reports. It can be restored, and its
        number is never reused.
      </p>
      {open ? (
        <form
          className="mt-3 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            remove.mutate();
          }}
        >
          <ServerError error={remove.error} />
          <Field label="Why is it being deleted?" required>
            <textarea
              className={inputClass}
              rows={2}
              maxLength={2000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              required
              autoFocus
            />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" size="sm" variant="danger" disabled={remove.isPending}>
              {remove.isPending ? 'Deleting…' : 'Delete incident'}
            </Button>
            <Button type="button" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <Button size="sm" variant="danger" className="mt-3" onClick={() => setOpen(true)}>
          Delete
        </Button>
      )}
    </Panel>
  );
}

export function DeletedNotice({ incident }: { incident: IncidentDetail }) {
  const restore = useIncidentMutation(incident.id, () =>
    api.post<IncidentDetail>(`/incidents/${incident.id}/restore`),
  );
  if (!incident.isDeleted) return null;
  return (
    <Alert tone="warning" title="This incident is deleted">
      It is hidden from every list, count and report.
      {incident.deleteReason && ` Reason: ${incident.deleteReason}`}
      <div className="mt-2 space-y-2">
        <ServerError error={restore.error} />
        {incident.rights.admin && (
          <Button size="sm" variant="primary" disabled={restore.isPending} onClick={() => restore.mutate()}>
            {restore.isPending ? 'Restoring…' : 'Restore this incident'}
          </Button>
        )}
      </div>
    </Alert>
  );
}

/** FR-13.17 - who read, exported or changed access; administrators only. */
export function AccessLogPanel({ incident }: { incident: IncidentDetail }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const log = useQuery({
    queryKey: ['incidents', 'access-log', incident.id, page],
    queryFn: () =>
      api.get<Paginated<AccessLogEntry>>(`/incidents/${incident.id}/access-log?page=${page}&perPage=20`),
    enabled: open && incident.rights.admin,
    placeholderData: (previous) => previous,
  });
  if (!incident.rights.admin) return null;

  return (
    <Panel
      title="Access log"
      action={
        <Button size="sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide' : 'Show'}
        </Button>
      }
    >
      {!open ? (
        <p className="text-sm text-slate-500">
          Reads of a restricted incident, exports and changes to who can see it.
        </p>
      ) : log.isError ? (
        <ServerError error={log.error} />
      ) : !log.data ? (
        <Spinner />
      ) : log.data.data.length === 0 ? (
        <p className="text-sm text-slate-500">Nothing recorded.</p>
      ) : (
        <div className="space-y-3">
          <ul className="space-y-2 text-sm">
            {log.data.data.map((entry) => (
              <li key={entry.id}>
                <span className="font-semibold">{entry.user?.name ?? 'System'}</span>{' '}
                <span className="text-slate-600">{accessLabel(entry.action)}</span>
                <span className="block text-xs text-slate-500">{when(entry.at)}</span>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>
              Page {log.data.meta.page} of {log.data.meta.lastPage}
            </span>
            <span className="flex gap-2">
              <Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Button size="sm" disabled={page >= log.data.meta.lastPage} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </span>
          </div>
        </div>
      )}
    </Panel>
  );
}
