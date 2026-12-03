import { useState } from 'react';
import { api } from '../../lib/api';
import { useAuth } from '../../auth/AuthContext';
import type { IncidentDetail, IncidentSeverity, IncidentStatus } from '../../lib/incident-api-types';
import {
  EXTERNAL_STATE_LABELS,
  SEVERITIES,
  SEVERITY_HELP,
  SEVERITY_LABELS,
  ackDueAt,
  ackTargetText,
  isSevere,
  localToIso,
  statusPrompt,
  timeLeft,
  toLocalInput,
  transitionLabel,
} from '../../lib/incidents';
import { Alert, Button, Field, inputClass } from '../ui';
import { Panel } from '../design';
import {
  Flag,
  IncidentStatusBadge,
  ServerError,
  SeverityBadge,
  useIncidentMeta,
  useIncidentMutation,
  useNow,
  when,
} from './shared';

export const miniHeading = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500';

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right font-semibold">{children}</dd>
    </div>
  );
}

/** FR-13.5 .. FR-13.7, FR-13.18 - where the response stands, and the moves on offer. */
export function ResponsePanel({ incident }: { incident: IncidentDetail }) {
  const { rights } = incident;
  const live = !incident.isDeleted;
  const needsReviewToClose =
    live && rights.admin && incident.status === 'resolved' && isSevere(incident.severity) && !incident.hasReview;

  return (
    <Panel title="Response">
      <div className="space-y-4">
        <dl className="space-y-2 text-sm">
          <Row label="Status">
            <IncidentStatusBadge status={incident.status} />
          </Row>
          <Row label="Severity">
            <SeverityBadge severity={incident.severity} />
          </Row>
          <Row label="Lead">{incident.lead?.name ?? 'Not assigned'}</Row>
        </dl>

        <Acknowledgement incident={incident} />

        {live && incident.availableTransitions.length > 0 && <StatusMoves incident={incident} />}
        {needsReviewToClose && (
          <p className="text-xs text-amber-800">
            Write the post-incident review before closing this SEV1 or SEV2 incident.
          </p>
        )}
        {live && rights.manage && <SeverityChange incident={incident} />}
        {live && <LeadControls incident={incident} />}
      </div>
    </Panel>
  );
}

function Acknowledgement({ incident }: { incident: IncidentDetail }) {
  const now = useNow();
  const due = ackDueAt(incident.createdAt, incident.ackTarget);
  const pending = incident.ackState === 'pending';
  // A record rejected as not an incident has no target.
  if (incident.ackState === 'none') return null;

  return (
    <div className="space-y-1 rounded-xl bg-slate-50 px-3 py-2.5 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="text-slate-600">Acknowledge {ackTargetText(incident.ackTarget)}</span>
        <Flag tone={incident.ackState === 'met' ? 'good' : pending ? 'warn' : 'bad'}>
          {incident.ackState === 'met' ? 'Met' : pending ? 'Pending' : 'Missed'}
        </Flag>
      </div>
      <p className="text-xs text-slate-500">
        Counted from the report, {when(incident.createdAt)}.
        {incident.acknowledgedAt
          ? ` Acknowledged ${when(incident.acknowledgedAt)}.`
          : due
            ? ` Due ${when(due)} (${timeLeft(due, now).text}).`
            : ' Weekends and public holidays do not count.'}
      </p>
    </div>
  );
}

function StatusMoves({ incident }: { incident: IncidentDetail }) {
  const { session } = useAuth();
  const [asking, setAsking] = useState<IncidentStatus | null>(null);
  const [text, setText] = useState('');
  const move = useIncidentMutation(
    incident.id,
    (body: { status: IncidentStatus; reason?: string; resolutionSummary?: string }) =>
      api.patch<IncidentDetail>(`/incidents/${incident.id}/status`, body),
    {
      onDone: () => {
        setAsking(null);
        setText('');
      },
    },
  );
  const prompt = asking ? statusPrompt(incident.status, asking) : null;
  const willLead =
    !incident.lead && incident.availableTransitions.includes('acknowledged') && session;

  return (
    <div className="space-y-2 border-t border-slate-200 pt-3">
      <p className={miniHeading}>Move this incident</p>
      <ServerError error={move.error} />
      {asking && prompt ? (
        <form
          className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            move.mutate({
              status: asking,
              ...(prompt === 'reason' ? { reason: text } : { resolutionSummary: text }),
            });
          }}
        >
          <Field label={prompt === 'reason' ? 'Reason' : 'Resolution summary'} required>
            <textarea
              className={inputClass}
              rows={3}
              maxLength={prompt === 'reason' ? 2000 : 5000}
              value={text}
              onChange={(event) => setText(event.target.value)}
              required
              autoFocus
            />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" size="sm" variant="primary" disabled={move.isPending}>
              {transitionLabel(incident.status, asking)}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setAsking(null);
                setText('');
                move.reset();
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {incident.availableTransitions.map((status) => (
            <Button
              key={status}
              size="sm"
              variant={status === 'acknowledged' || status === 'resolved' ? 'primary' : 'secondary'}
              disabled={move.isPending}
              onClick={() => {
                move.reset();
                if (statusPrompt(incident.status, status)) {
                  setText('');
                  setAsking(status);
                } else {
                  move.mutate({ status });
                }
              }}
            >
              {transitionLabel(incident.status, status)}
            </Button>
          ))}
        </div>
      )}
      {willLead && (
        <p className="text-xs text-slate-500">Acknowledging an incident with no lead makes you its lead.</p>
      )}
    </div>
  );
}

function SeverityChange({ incident }: { incident: IncidentDetail }) {
  const [open, setOpen] = useState(false);
  const [severity, setSeverity] = useState<IncidentSeverity>(incident.severity);
  const [reason, setReason] = useState('');
  const change = useIncidentMutation(
    incident.id,
    () => api.patch<IncidentDetail>(`/incidents/${incident.id}/severity`, { severity, reason }),
    {
      onDone: () => {
        setOpen(false);
        setReason('');
      },
    },
  );

  if (!open) {
    return (
      <Button
        size="sm"
        onClick={() => {
          setSeverity(incident.severity);
          change.reset();
          setOpen(true);
        }}
      >
        Change severity
      </Button>
    );
  }

  const dropsDuty =
    incident.status !== 'rejected' &&
    incident.class === 'security' &&
    isSevere(incident.severity) &&
    !isSevere(severity);

  return (
    <form
      className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        change.mutate();
      }}
    >
      <ServerError error={change.error} />
      <Field label="New severity" hint={SEVERITY_HELP[severity][incident.class]}>
        <select
          className={inputClass}
          value={severity}
          onChange={(event) => setSeverity(event.target.value as IncidentSeverity)}
        >
          {SEVERITIES.map((value) => (
            <option key={value} value={value}>
              {SEVERITY_LABELS[value]}
            </option>
          ))}
        </select>
      </Field>
      {dropsDuty && !incident.external.reportedAt && (
        <Alert tone="warning">
          Lowering the severity removes the duty to report this outside the organization. Your reason
          is recorded.
        </Alert>
      )}
      <Field label="Why is it changing?" required>
        <textarea
          className={inputClass}
          rows={2}
          maxLength={2000}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          required
        />
      </Field>
      <div className="flex gap-2">
        <Button
          type="submit"
          size="sm"
          variant="primary"
          disabled={change.isPending || severity === incident.severity}
        >
          Save severity
        </Button>
        <Button type="button" size="sm" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** FR-13.7 - an administrator assigns the lead; a developer may take an unled service incident. */
function LeadControls({ incident }: { incident: IncidentDetail }) {
  const { session } = useAuth();
  const { rights } = incident;
  const meta = useIncidentMeta(undefined, rights.admin);
  const [leadId, setLeadId] = useState('');
  const assign = useIncidentMutation(
    incident.id,
    (id: string) => api.patch<IncidentDetail>(`/incidents/${incident.id}/lead`, { leadId: id }),
    { onDone: () => setLeadId('') },
  );

  if (!rights.admin && !rights.takeLead) return null;

  return (
    <div className="space-y-2 border-t border-slate-200 pt-3">
      <ServerError error={assign.error ?? meta.error} />
      {rights.admin ? (
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (leadId) assign.mutate(leadId);
          }}
        >
          <div className="min-w-0 flex-1">
            <Field label="Assign the lead">
              <select
                className={inputClass}
                value={leadId}
                onChange={(event) => setLeadId(event.target.value)}
              >
                <option value="">Choose…</option>
                {(meta.data?.leadCandidates ?? [])
                  .filter((p) => p.id !== incident.lead?.id)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </Field>
          </div>
          <Button type="submit" size="sm" disabled={!leadId || assign.isPending}>
            Assign
          </Button>
        </form>
      ) : (
        <Button
          size="sm"
          variant="primary"
          disabled={assign.isPending}
          onClick={() => assign.mutate(session!.user.id)}
        >
          Take lead
        </Button>
      )}
    </div>
  );
}

/** FR-13.7 - participants; only an administrator changes them. */
export function ParticipantsPanel({ incident }: { incident: IncidentDetail }) {
  const manage = incident.rights.admin && !incident.isDeleted;
  const meta = useIncidentMeta(undefined, manage);
  const [userId, setUserId] = useState('');
  const add = useIncidentMutation(
    incident.id,
    () => api.post<IncidentDetail>(`/incidents/${incident.id}/participants`, { userId }),
    { onDone: () => setUserId('') },
  );
  const remove = useIncidentMutation(incident.id, (id: string) =>
    api.delete<IncidentDetail>(`/incidents/${incident.id}/participants/${id}`),
  );
  const taken = new Set(incident.participants.map((p) => p.id));

  return (
    <Panel title="Participants">
      <div className="space-y-3 text-sm">
        <ServerError error={add.error ?? remove.error} />
        {incident.participants.length === 0 ? (
          <p className="text-slate-500">No participants have been added.</p>
        ) : (
          <ul className="space-y-1.5">
            {incident.participants.map((person) => (
              <li key={person.id} className="flex items-center justify-between gap-2">
                <span className="font-medium">{person.name}</span>
                {manage && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={remove.isPending}
                    aria-label={`Remove ${person.name}`}
                    onClick={() => {
                      if (window.confirm(`Remove ${person.name} from this incident?`)) {
                        remove.mutate(person.id);
                      }
                    }}
                  >
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {manage && (
          <form
            className="flex items-end gap-2 border-t border-slate-200 pt-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (userId) add.mutate();
            }}
          >
            <div className="min-w-0 flex-1">
              <Field label="Add a participant">
                <select
                  className={inputClass}
                  value={userId}
                  onChange={(event) => setUserId(event.target.value)}
                >
                  <option value="">Choose…</option>
                  {(meta.data?.participantCandidates ?? [])
                    .filter((p) => !taken.has(p.id))
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </Field>
            </div>
            <Button type="submit" size="sm" disabled={!userId || add.isPending}>
              Add
            </Button>
          </form>
        )}
      </div>
    </Panel>
  );
}

/** FR-13.20 - the 72-hour duty: the deadline, the time left, and the record of the report. */
export function ExternalReportPanel({ incident }: { incident: IncidentDetail }) {
  const now = useNow();
  const { external, rights } = incident;
  if (external.state === 'none') return null;
  const waiting = external.state === 'outstanding' || external.state === 'overdue';
  const left = waiting && external.dueAt ? timeLeft(external.dueAt, now) : null;

  return (
    <Panel title="External reporting">
      <div className="space-y-3">
        <dl className="space-y-2 text-sm">
          <Row label="State">
            <Flag
              tone={
                external.state === 'reported'
                  ? 'good'
                  : external.state === 'outstanding'
                    ? 'warn'
                    : 'bad'
              }
            >
              {EXTERNAL_STATE_LABELS[external.state]}
            </Flag>
          </Row>
          {external.dueAt && <Row label="Deadline">{when(external.dueAt)}</Row>}
          {left && (
            <Row label="Time left">
              <span className={left.overdue ? 'text-red-700' : undefined}>{left.text}</span>
            </Row>
          )}
          {external.reportedAt && <Row label="Reported">{when(external.reportedAt)}</Row>}
          {external.recipient && <Row label="To">{external.recipient}</Row>}
          {external.reference && <Row label="Reference">{external.reference}</Row>}
        </dl>
        {waiting && (
          <p className="text-xs text-slate-500">
            A SEV1 or SEV2 security incident must be reported outside the organization within 72
            hours of being noticed.
          </p>
        )}
        {rights.recordExternalReport && !incident.isDeleted && <ExternalForm incident={incident} />}
      </div>
    </Panel>
  );
}

function ExternalForm({ incident }: { incident: IncidentDetail }) {
  const { external } = incident;
  const [open, setOpen] = useState(false);
  const [reportedAt, setReportedAt] = useState('');
  const [recipient, setRecipient] = useState('');
  const [reference, setReference] = useState('');
  const record = useIncidentMutation(
    incident.id,
    () =>
      api.patch<IncidentDetail>(`/incidents/${incident.id}/external-report`, {
        reportedAt: localToIso(reportedAt),
        recipient,
        reference,
      }),
    { onDone: () => setOpen(false) },
  );

  if (!open) {
    return (
      <Button
        size="sm"
        variant={external.reportedAt ? 'secondary' : 'primary'}
        onClick={() => {
          setReportedAt(toLocalInput(external.reportedAt ?? new Date()));
          setRecipient(external.recipient ?? '');
          setReference(external.reference ?? '');
          record.reset();
          setOpen(true);
        }}
      >
        {external.reportedAt ? 'Correct the record' : 'Record the report'}
      </Button>
    );
  }

  return (
    <form
      className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        record.mutate();
      }}
    >
      <ServerError error={record.error} />
      <Field label="When was it reported?" required>
        <input
          type="datetime-local"
          className={inputClass}
          value={reportedAt}
          max={toLocalInput(new Date())}
          onChange={(event) => setReportedAt(event.target.value)}
          required
        />
      </Field>
      <Field label="To whom?" required>
        <input
          className={inputClass}
          value={recipient}
          maxLength={255}
          onChange={(event) => setRecipient(event.target.value)}
          required
        />
      </Field>
      <Field label="Reference" required>
        <input
          className={inputClass}
          value={reference}
          maxLength={255}
          onChange={(event) => setReference(event.target.value)}
          required
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="primary" disabled={record.isPending}>
          Save
        </Button>
        <Button type="button" size="sm" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
