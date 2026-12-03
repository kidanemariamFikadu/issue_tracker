import { useState } from 'react';
import { Link } from 'react-router-dom';
import { format } from 'date-fns';
import clsx from 'clsx';
import { ApiError, api } from '../../lib/api';
import { useAuth } from '../../auth/AuthContext';
import type {
  ActionState,
  IncidentAction,
  IncidentDetail,
  IncidentReview,
} from '../../lib/incident-api-types';
import {
  ACTION_STATE_LABELS,
  isSevere,
  localToIso,
  readableInstants,
  toLocalInput,
} from '../../lib/incidents';
import { Button, EmptyState, Field, IssueLink, StatusBadge, inputClass } from '../ui';
import { Panel, focusRing } from '../design';
import { AttachmentList } from '../AttachmentList';
import { AttachmentPicker } from '../AttachmentPicker';
import { day, Flag, ServerError, useIncidentMeta, useIncidentMutation, when } from './shared';

const checkbox = clsx('h-4 w-4 rounded border-slate-300', focusRing);

/* ------------------------------------------------------------------------- */
/* FR-13.9, FR-13.10 - the timeline                                            */
/* ------------------------------------------------------------------------- */

export function TimelinePanel({ incident }: { incident: IncidentDetail }) {
  const { rights } = incident;
  // Only an administrator reaches a deleted incident, and reads all of it,
  // though the server offers no right to respond on it.
  const seesAll = rights.respond || incident.isDeleted;
  return (
    <Panel
      title="Timeline"
      description={
        seesAll
          ? 'Entries cannot be edited or deleted; correct one by adding another.'
          : 'The updates shared with you.'
      }
    >
      <div className="space-y-4">
        {incident.timeline.length === 0 ? (
          <EmptyState title="Nothing yet" />
        ) : (
          <ol className="space-y-3 border-l border-slate-200 pl-4">
            {incident.timeline.map((entry) => {
              const recorded =
                Math.abs(Date.parse(entry.createdAt) - Date.parse(entry.happenedAt)) > 60_000;
              return (
                <li key={entry.id} className="text-sm">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                    <time dateTime={entry.happenedAt}>{when(entry.happenedAt)}</time>
                    <span>· {entry.actor?.name ?? 'System'}</span>
                    {recorded && <span>· recorded {when(entry.createdAt)}</span>}
                    {seesAll && (
                      <Flag tone={entry.shared ? 'good' : 'quiet'}>
                        {entry.shared ? 'Shared with the reporter' : 'Responders only'}
                      </Flag>
                    )}
                  </p>
                  <p
                    className={clsx(
                      'mt-0.5 whitespace-pre-wrap break-words',
                      entry.kind === 'note' ? 'text-slate-900' : 'text-slate-600',
                    )}
                  >
                    {entry.kind === 'external_duty'
                      ? readableInstants(entry.text, (d) => format(d, 'd MMM yyyy, HH:mm'))
                      : entry.text}
                  </p>
                </li>
              );
            })}
          </ol>
        )}
        {rights.addNotes && !incident.isDeleted && <NoteForm incident={incident} />}
      </div>
    </Panel>
  );
}

function NoteForm({ incident }: { incident: IncidentDetail }) {
  const [text, setText] = useState('');
  const [happenedAt, setHappenedAt] = useState('');
  const [shared, setShared] = useState(false);
  const add = useIncidentMutation(
    incident.id,
    () =>
      api.post<IncidentDetail>(`/incidents/${incident.id}/timeline`, {
        text,
        shared,
        ...(happenedAt ? { happenedAt: localToIso(happenedAt) } : {}),
      }),
    {
      onDone: () => {
        setText('');
        setHappenedAt('');
        setShared(false);
      },
    },
  );

  return (
    <form
      className="space-y-3 border-t border-slate-200 pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        add.mutate();
      }}
    >
      <ServerError error={add.error} />
      <Field label="Add a note" required>
        <textarea
          className={inputClass}
          rows={3}
          maxLength={10000}
          value={text}
          onChange={(event) => setText(event.target.value)}
          required
        />
      </Field>
      <Field label="When did this happen?" hint="Leave empty for now.">
        <input
          type="datetime-local"
          className={`${inputClass} sm:max-w-xs`}
          value={happenedAt}
          max={toLocalInput(new Date())}
          onChange={(event) => setHappenedAt(event.target.value)}
        />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className={checkbox}
          checked={shared}
          onChange={(event) => setShared(event.target.checked)}
        />
        Share with the reporter (otherwise only the lead, participants and administrators see it)
      </label>
      <Button type="submit" size="sm" variant="primary" disabled={add.isPending}>
        Add to timeline
      </Button>
    </form>
  );
}

/* ------------------------------------------------------------------------- */
/* FR-13.11 - linked issues                                                    */
/* ------------------------------------------------------------------------- */

export function LinkedIssuesPanel({ incident }: { incident: IncidentDetail }) {
  const { can } = useAuth();
  const [number, setNumber] = useState('');
  const manage = incident.rights.linkIssues && !incident.isDeleted;
  const link = useIncidentMutation(
    incident.id,
    () => api.post<IncidentDetail>(`/incidents/${incident.id}/issues`, { issueNumber: number }),
    { alsoIssues: true, onDone: () => setNumber('') },
  );
  const unlink = useIncidentMutation(
    incident.id,
    (issueId: string) => api.delete<IncidentDetail>(`/incidents/${incident.id}/issues/${issueId}`),
    { alsoIssues: true },
  );

  return (
    <Panel title="Linked issues">
      <div className="space-y-3 text-sm">
        <ServerError error={link.error ?? unlink.error} />
        {incident.linkedIssues.length === 0 ? (
          <p className="text-slate-500">No linked issues.</p>
        ) : (
          <ul className="space-y-2">
            {incident.linkedIssues.map((issue) => (
              <li key={issue.id} className="flex flex-wrap items-center gap-2">
                <IssueLink id={issue.id} issueNumber={issue.issueNumber} />
                <StatusBadge status={issue.status} />
                {manage && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto"
                    disabled={unlink.isPending}
                    aria-label={`Unlink ${issue.issueNumber}`}
                    onClick={() => unlink.mutate(issue.id)}
                  >
                    Unlink
                  </Button>
                )}
                <span className="w-full break-words text-slate-600">{issue.issue}</span>
              </li>
            ))}
          </ul>
        )}
        {manage && (
          <form
            className="flex items-end gap-2 border-t border-slate-200 pt-3"
            onSubmit={(event) => {
              event.preventDefault();
              link.mutate();
            }}
          >
            <div className="min-w-0 flex-1">
              <Field label="Link an issue by number">
                <input
                  className={inputClass}
                  value={number}
                  maxLength={30}
                  placeholder="IR-00042"
                  onChange={(event) => setNumber(event.target.value)}
                  required
                />
              </Field>
            </div>
            <Button type="submit" size="sm" disabled={!number.trim() || link.isPending}>
              Link
            </Button>
          </form>
        )}
        {manage && incident.class === 'service' && can('issue.create') && (
          <Link
            to={`/issues/new?fromIncident=${incident.id}`}
            className={clsx(
              'inline-flex items-center rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-sm font-medium text-slate-700 hover:border-slate-300 hover:text-slate-900',
              focusRing,
            )}
          >
            Create issue from incident
          </Link>
        )}
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------------------- */
/* FR-13.12 - the post-incident review                                         */
/* ------------------------------------------------------------------------- */

type ReviewText = Pick<
  IncidentReview,
  'whatHappened' | 'impact' | 'rootCause' | 'wentWell' | 'wentBadly'
>;

const REVIEW_FIELDS: [keyof ReviewText, string][] = [
  ['whatHappened', 'What happened'],
  ['impact', 'Impact'],
  ['rootCause', 'Root cause or contributing factors'],
  ['wentWell', 'What went well'],
  ['wentBadly', 'What did not go well'],
];

const EMPTY_REVIEW: ReviewText = {
  whatHappened: '',
  impact: '',
  rootCause: '',
  wentWell: '',
  wentBadly: '',
};

export function ReviewPanel({ incident }: { incident: IncidentDetail }) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<ReviewText>(EMPTY_REVIEW);
  const save = useIncidentMutation(
    incident.id,
    () => api.put<IncidentDetail>(`/incidents/${incident.id}/review`, form),
    { onDone: () => setEditing(false) },
  );
  // The server leaves the key out for anyone who may not read the review.
  if (incident.review === undefined) return null;
  const review = incident.review;
  const manage = incident.rights.manage && !incident.isDeleted;
  const errors = save.error instanceof ApiError ? save.error.fieldErrors : {};

  return (
    <Panel
      title="Post-incident review"
      description={`${
        isSevere(incident.severity) ? 'Required before closing.' : 'Optional at this severity.'
      } It is about the system and the process, not about blaming a person.`}
    >
      {editing ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <ServerError error={save.error} />
          {REVIEW_FIELDS.map(([key, label]) => (
            <Field key={key} label={label} error={errors[key]} required>
              <textarea
                className={inputClass}
                rows={3}
                maxLength={20000}
                value={form[key]}
                onChange={(event) => setForm({ ...form, [key]: event.target.value })}
                required
              />
            </Field>
          ))}
          {incident.status !== 'rejected' && (
            <p className="text-xs text-slate-500">Add follow-up actions in the panel below.</p>
          )}
          <div className="flex gap-2">
            <Button type="submit" size="sm" variant="primary" disabled={save.isPending}>
              Save review
            </Button>
            <Button type="button" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-3 text-sm">
          {review ? (
            <dl className="space-y-3">
              {REVIEW_FIELDS.map(([key, label]) => (
                <div key={key}>
                  <dt className="font-semibold">{label}</dt>
                  <dd className="mt-1 whitespace-pre-wrap break-words text-slate-700">
                    {review[key]}
                  </dd>
                </div>
              ))}
              <p className="text-xs text-slate-500">Last saved {when(review.updatedAt)}.</p>
            </dl>
          ) : (
            <p className="text-slate-500">Not written yet.</p>
          )}
          {manage && (
            <Button
              size="sm"
              onClick={() => {
                setForm(
                  review
                    ? {
                        whatHappened: review.whatHappened,
                        impact: review.impact,
                        rootCause: review.rootCause,
                        wentWell: review.wentWell,
                        wentBadly: review.wentBadly,
                      }
                    : EMPTY_REVIEW,
                );
                save.reset();
                setEditing(true);
              }}
            >
              {review ? 'Edit review' : 'Write the review'}
            </Button>
          )}
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------------- */
/* FR-13.13 - follow-up actions                                                */
/* ------------------------------------------------------------------------- */

export function ActionsPanel({ incident }: { incident: IncidentDetail }) {
  const [adding, setAdding] = useState(false);
  // The server offers no right on a deleted or a rejected record (FR-13.13, FR-13.15).
  const manage = incident.rights.manageActions && !incident.isDeleted;
  const rejected = incident.status === 'rejected';
  if (!incident.rights.manageActions && incident.actions.length === 0) return null;

  return (
    <Panel
      title="Follow-up actions"
      description={
        rejected
          ? 'Kept as history. A rejected incident takes no follow-up actions.'
          : incident.rights.manageActions || incident.isDeleted
            ? 'Closing the incident does not close its actions.'
            : 'The actions that are yours.'
      }
    >
      <div className="space-y-3">
        {incident.actions.length === 0 ? (
          <p className="text-sm text-slate-500">No follow-up actions.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {incident.actions.map((action) => (
              <ActionRow key={action.id} incident={incident} action={action} />
            ))}
          </ul>
        )}
        {manage &&
          (adding ? (
            <ActionForm incident={incident} onClose={() => setAdding(false)} />
          ) : (
            <Button size="sm" onClick={() => setAdding(true)}>
              Add an action
            </Button>
          ))}
      </div>
    </Panel>
  );
}

function ActionRow({ incident, action }: { incident: IncidentDetail; action: IncidentAction }) {
  const [mode, setMode] = useState<'view' | 'drop' | 'edit'>('view');
  const [reason, setReason] = useState('');
  const change = useIncidentMutation(
    incident.id,
    (body: { state: ActionState; droppedReason?: string }) =>
      api.patch<IncidentDetail>(`/incidents/${incident.id}/actions/${action.id}`, body),
    { onDone: () => setMode('view') },
  );
  const live = !incident.isDeleted && incident.status !== 'rejected';

  if (mode === 'edit' && live) {
    return (
      <li className="py-3">
        <ActionForm incident={incident} action={action} onClose={() => setMode('view')} />
      </li>
    );
  }

  return (
    <li className="space-y-2 py-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 basis-48 whitespace-pre-wrap break-words">
          {action.description}
        </p>
        <Flag tone={action.state === 'done' ? 'good' : action.overdue ? 'bad' : 'quiet'}>
          {action.overdue ? 'Overdue' : ACTION_STATE_LABELS[action.state]}
        </Flag>
      </div>
      <p className="text-xs text-slate-500">
        {action.owner.name} · due {day(`${action.dueDate}T00:00:00`)}
        {action.doneAt && ` · done ${when(action.doneAt)}`}
        {action.issue && (
          <>
            {' · '}
            <IssueLink id={action.issue.id} issueNumber={action.issue.issueNumber} className="!text-xs" />
          </>
        )}
      </p>
      {action.droppedReason && (
        <p className="text-xs text-slate-600">Dropped: {action.droppedReason}</p>
      )}
      <ServerError error={change.error} />
      {live && mode === 'drop' ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            change.mutate({ state: 'dropped', droppedReason: reason });
          }}
        >
          <div className="min-w-0 flex-1 basis-48">
            <Field label="Why is it dropped?" required>
              <input
                className={inputClass}
                value={reason}
                maxLength={2000}
                onChange={(event) => setReason(event.target.value)}
                required
                autoFocus
              />
            </Field>
          </div>
          <Button type="submit" size="sm" variant="primary" disabled={change.isPending}>
            Drop
          </Button>
          <Button type="button" size="sm" onClick={() => setMode('view')}>
            Cancel
          </Button>
        </form>
      ) : (
        live && (
          <div className="flex flex-wrap gap-1">
            {action.canChangeState && action.state !== 'done' && (
              <Button size="sm" disabled={change.isPending} onClick={() => change.mutate({ state: 'done' })}>
                Mark done
              </Button>
            )}
            {action.canChangeState && action.state !== 'dropped' && (
              <Button size="sm" variant="ghost" onClick={() => setMode('drop')}>
                Drop
              </Button>
            )}
            {/* Only a responder may reopen an action; its owner may not. */}
            {action.canEdit && action.state !== 'open' && (
              <Button size="sm" variant="ghost" disabled={change.isPending} onClick={() => change.mutate({ state: 'open' })}>
                Reopen
              </Button>
            )}
            {action.canEdit && (
              <Button size="sm" variant="ghost" onClick={() => setMode('edit')}>
                Edit
              </Button>
            )}
          </div>
        )
      )}
    </li>
  );
}

function ActionForm({
  incident,
  action,
  onClose,
}: {
  incident: IncidentDetail;
  action?: IncidentAction;
  onClose: () => void;
}) {
  const meta = useIncidentMeta(incident.id);
  const [description, setDescription] = useState(action?.description ?? '');
  const [ownerId, setOwnerId] = useState(action?.owner.id ?? '');
  const [dueDate, setDueDate] = useState(action?.dueDate ?? '');
  const [issueId, setIssueId] = useState(action?.issue?.id ?? '');
  const save = useIncidentMutation(
    incident.id,
    () => {
      const body = {
        description,
        ownerId,
        dueDate,
        // Only send the link when it changed: an issue hidden from us stays linked.
        ...(issueId !== (action?.issue?.id ?? '') ? { issueId: issueId || null } : {}),
      };
      return action
        ? api.patch<IncidentDetail>(`/incidents/${incident.id}/actions/${action.id}`, body)
        : api.post<IncidentDetail>(`/incidents/${incident.id}/actions`, body);
    },
    { onDone: onClose },
  );
  const errors = save.error instanceof ApiError ? save.error.fieldErrors : {};

  const owners = meta.data?.actionOwnerCandidates ?? [];
  const keptOwner = action && !owners.some((o) => o.id === action.owner.id) ? action.owner : null;
  const issues = [
    ...incident.linkedIssues,
    ...(action?.issue && !incident.linkedIssues.some((i) => i.id === action.issue!.id)
      ? [action.issue]
      : []),
  ];

  return (
    <form
      className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <ServerError error={save.error ?? meta.error} />
      <Field label="Action" error={errors.description} required>
        <textarea
          className={inputClass}
          rows={2}
          maxLength={2000}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          required
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Owner"
          hint="Only people who can already see this incident."
          error={errors.ownerId}
          required
        >
          <select
            className={inputClass}
            value={ownerId}
            onChange={(event) => setOwnerId(event.target.value)}
            required
          >
            <option value="">Choose…</option>
            {keptOwner && <option value={keptOwner.id}>{keptOwner.name}</option>}
            {owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Due date" error={errors.dueDate} required>
          <input
            type="date"
            className={inputClass}
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
            required
          />
        </Field>
      </div>
      {issues.length > 0 && (
        <Field label="Related issue (optional)" hint="Chosen from the issues linked to this incident.">
          <select
            className={inputClass}
            value={issueId}
            onChange={(event) => setIssueId(event.target.value)}
          >
            <option value="">None</option>
            {issues.map((i) => (
              <option key={i.id} value={i.id}>
                {i.issueNumber} {i.issue}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="primary" disabled={save.isPending}>
          {action ? 'Save action' : 'Add action'}
        </Button>
        <Button type="button" size="sm" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------------- */
/* FR-13.16 - people involved                                                  */
/* ------------------------------------------------------------------------- */

export function PeoplePanel({ incident }: { incident: IncidentDetail }) {
  const [role, setRole] = useState('');
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const add = useIncidentMutation(
    incident.id,
    () => api.post<IncidentDetail>(`/incidents/${incident.id}/people`, { role, name, contact }),
    {
      onDone: () => {
        setRole('');
        setName('');
        setContact('');
      },
    },
  );
  const remove = useIncidentMutation(incident.id, (id: string) =>
    api.delete<IncidentDetail>(`/incidents/${incident.id}/people/${id}`),
  );
  // The server leaves the key out for everyone but the lead and administrators.
  if (incident.people === undefined || incident.class !== 'field_safety') return null;
  const manage = incident.rights.editPeople && !incident.isDeleted;

  return (
    <Panel
      title="People involved"
      description="Seen only by the lead and administrators. Removed 2 years after the incident is closed or rejected, or, if it is neither, 2 years after it was reported once nobody has updated it for 6 months."
    >
      <div className="space-y-3 text-sm">
        <ServerError error={add.error ?? remove.error} />
        {incident.peopleRemovedAt && (
          <p className="text-slate-500">
            Names and contacts were removed on {day(incident.peopleRemovedAt)} at the end of their
            retention period.
          </p>
        )}
        {incident.people.length === 0 ? (
          !incident.peopleRemovedAt && <p className="text-slate-500">No one recorded.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {incident.people.map((person) => (
              <li key={person.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="min-w-0 flex-1 break-words">
                  <span className="font-semibold">{person.name}</span>
                  <span className="text-slate-500">
                    {' '}
                    · {person.role}
                    {person.contact ? ` · ${person.contact}` : ''}
                  </span>
                </span>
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
            className="grid gap-3 border-t border-slate-200 pt-3 sm:grid-cols-[1fr_1fr_1fr_auto]"
            onSubmit={(event) => {
              event.preventDefault();
              add.mutate();
            }}
          >
            <Field label="Role" required>
              <input className={inputClass} value={role} maxLength={100} onChange={(e) => setRole(e.target.value)} required />
            </Field>
            <Field label="Name" required>
              <input className={inputClass} value={name} maxLength={200} onChange={(e) => setName(e.target.value)} required />
            </Field>
            <Field label="Contact">
              <input className={inputClass} value={contact} maxLength={200} onChange={(e) => setContact(e.target.value)} />
            </Field>
            <Button type="submit" size="sm" className="self-end" disabled={add.isPending}>
              Add
            </Button>
          </form>
        )}
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------------------- */
/* FR-13.2, NFR-3, NFR-10 - files                                              */
/* ------------------------------------------------------------------------- */

export function FilesPanel({ incident }: { incident: IncidentDetail }) {
  const [files, setFiles] = useState<File[]>([]);
  const upload = useIncidentMutation(
    incident.id,
    () => {
      const form = new FormData();
      files.forEach((file) => form.append('attachments', file));
      return api.upload<IncidentDetail>(`/incidents/${incident.id}/attachments`, form);
    },
    { onDone: () => setFiles([]) },
  );
  const add = incident.rights.addAttachments && !incident.isDeleted;
  if (!add && incident.attachments.length === 0) return null;

  return (
    <Panel title={`Attachments (${incident.attachments.length})`}>
      <div className="space-y-3">
        {incident.isDeleted ? (
          <p className="text-sm text-slate-500">Restore the incident to open its files.</p>
        ) : (
          <AttachmentList
            scope="incident"
            attachments={incident.attachments.map((a) => ({ ...a, purgedAt: null }))}
          />
        )}
        {add && (
          <div className="space-y-3">
            <ServerError error={upload.error} />
            {incident.class === 'security' && (
              <p className="text-xs text-amber-800">
                Check files for passwords, keys and tokens before adding them.
              </p>
            )}
            <AttachmentPicker
              files={files}
              onChange={setFiles}
              label="Add files"
              existingCount={incident.attachments.length}
              holder="an incident"
            />
            {files.length > 0 && (
              <Button size="sm" variant="primary" disabled={upload.isPending} onClick={() => upload.mutate()}>
                {upload.isPending ? 'Uploading…' : 'Upload'}
              </Button>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}
