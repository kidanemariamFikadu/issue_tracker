import { useState } from 'react';
import { ApiError, api } from '../../lib/api';
import type { IncidentClass, IncidentDetail } from '../../lib/incident-api-types';
import {
  CLASSES,
  CLASS_LABELS,
  EMPTY_DETAILS,
  buildDetails,
  detailForm,
} from '../../lib/incidents';
import { Alert, Button, Field, inputClass } from '../ui';
import { ApplicationPicker, ClassFields, SecretsWarning } from './ClassFields';
import { ServerError, useIncidentMeta, useIncidentMutation } from './shared';

/** PATCH /incidents/:id - the lead or an admin; the class is an admin change (FR-13.8). */
export function EditIncident({ incident, onClose }: { incident: IncidentDetail; onClose: () => void }) {
  const meta = useIncidentMeta();
  const [cls, setCls] = useState<IncidentClass>(incident.class);
  const [typeId, setTypeId] = useState(String(incident.type.id));
  const [title, setTitle] = useState(incident.title);
  const [description, setDescription] = useState(incident.description);
  const [region, setRegion] = useState(incident.region ?? '');
  const [location, setLocation] = useState(incident.location ?? '');
  const [applicationIds, setApplicationIds] = useState(incident.applications.map((a) => a.id));
  const [details, setDetails] = useState(() => detailForm(incident.details));
  const classChanged = cls !== incident.class;
  // The server says which classes end the 72-hour external duty; those need a written reason.
  const needsDutyReason = classChanged && incident.dutyRemovedByClass.includes(cls);
  const [dutyReason, setDutyReason] = useState('');

  const save = useIncidentMutation(
    incident.id,
    () =>
      api.patch<IncidentDetail>(`/incidents/${incident.id}`, {
        ...(classChanged ? { class: cls } : {}),
        ...(needsDutyReason ? { dutyRemovalReason: dutyReason.trim() } : {}),
        ...(Number(typeId) !== incident.type.id ? { typeId: Number(typeId) } : {}),
        title,
        description,
        location: location.trim() || null,
        ...(cls === 'field_safety' ? { region: region.trim() || null } : {}),
        applicationIds,
        details: buildDetails(cls, details),
      }),
    { onDone: onClose },
  );
  const errors = save.error instanceof ApiError ? save.error.fieldErrors : {};

  // The current type may be retired, and a current application inactive: keep both on offer.
  const types = (meta.data?.types ?? []).filter((t) => t.class === cls);
  if (!classChanged && meta.data && !types.some((t) => t.id === incident.type.id)) {
    types.push({ id: incident.type.id, class: cls, name: `${incident.type.name} (retired)` });
  }
  const offered = meta.data?.applications ?? [];
  const applications = [
    ...offered,
    ...incident.applications.filter((a) => !offered.some((o) => o.id === a.id)),
  ];

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <ServerError error={save.error ?? meta.error} />
      {cls === 'security' && <SecretsWarning />}
      <div className="grid gap-4 sm:grid-cols-2">
        {incident.rights.admin && (
          <Field label="Class" error={errors.class}>
            <select
              className={inputClass}
              value={cls}
              onChange={(event) => {
                const next = event.target.value as IncidentClass;
                setCls(next);
                setTypeId(next === incident.class ? String(incident.type.id) : '');
                setDetails(next === incident.class ? detailForm(incident.details) : EMPTY_DETAILS);
              }}
            >
              {CLASSES.map((c) => (
                <option key={c} value={c}>
                  {CLASS_LABELS[c]}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Type" error={errors.typeId} required>
          <select className={inputClass} value={typeId} onChange={(e) => setTypeId(e.target.value)} required>
            <option value="">Choose a type…</option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {classChanged && (
        <Alert tone="warning">
          Changing the class changes who can see this incident. The change is recorded.
        </Alert>
      )}
      {needsDutyReason && (
        <Field
          label="Why does this incident no longer need to be reported outside the organization?"
          error={errors.dutyRemovalReason}
        >
          <textarea
            className={inputClass}
            rows={3}
            value={dutyReason}
            maxLength={2000}
            onChange={(e) => setDutyReason(e.target.value)}
            required
          />
        </Field>
      )}
      <Field label="Title" error={errors.title} required>
        <input className={inputClass} value={title} minLength={3} maxLength={255} onChange={(e) => setTitle(e.target.value)} required />
      </Field>
      <Field label="Description" error={errors.description} required>
        <textarea className={inputClass} rows={5} value={description} minLength={3} maxLength={20000} onChange={(e) => setDescription(e.target.value)} required />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        {cls === 'field_safety' && (
          <Field label="Region" error={errors.region} required>
            <input className={inputClass} value={region} maxLength={120} onChange={(e) => setRegion(e.target.value)} required />
          </Field>
        )}
        <Field
          label={cls === 'field_safety' ? 'Place' : 'Location (optional)'}
          error={errors.location}
          required={cls === 'field_safety'}
        >
          <input className={inputClass} value={location} maxLength={255} onChange={(e) => setLocation(e.target.value)} required={cls === 'field_safety'} />
        </Field>
      </div>
      <ApplicationPicker
        options={applications}
        value={applicationIds}
        onChange={setApplicationIds}
        required={cls === 'service'}
        error={errors.applicationIds}
      />
      <ClassFields
        cls={cls}
        form={details}
        onChange={(patch) => setDetails((current) => ({ ...current, ...patch }))}
        errors={errors}
      />
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="primary" disabled={save.isPending || !meta.data}>
          Save changes
        </Button>
        <Button type="button" size="sm" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
