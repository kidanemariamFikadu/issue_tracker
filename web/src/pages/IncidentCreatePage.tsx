import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ApiError, api } from '../lib/api';
import type { IncidentClass, IncidentDetail, IncidentSeverity } from '../lib/incident-api-types';
import {
  CLASSES,
  CLASS_HINTS,
  CLASS_LABELS,
  EMPTY_DETAILS,
  buildDetails,
  localToIso,
  toLocalInput,
} from '../lib/incidents';
import { Alert, Button, Card, Field, Spinner, inputClass } from '../components/ui';
import { Page, PageHeader, fieldLabel, focusRing } from '../components/design';
import { AttachmentPicker } from '../components/AttachmentPicker';
import {
  ApplicationPicker,
  ClassFields,
  SecretsWarning,
  SeverityPicker,
} from '../components/incidents/ClassFields';
import { refreshIncidents, ServerError, useIncidentMeta } from '../components/incidents/shared';

type PersonRow = { key: number; role: string; name: string; contact: string };
let nextKey = 1;

/** FR-13.2, FR-13.3 - report an incident: the class first, then its fields. */
export function IncidentCreatePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const meta = useIncidentMeta();

  const [cls, setCls] = useState<IncidentClass | ''>('');
  const [typeId, setTypeId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState<IncidentSeverity | ''>('');
  const [occurredAt, setOccurredAt] = useState('');
  const [detectedAt, setDetectedAt] = useState('');
  const [region, setRegion] = useState('');
  const [location, setLocation] = useState('');
  const [applicationIds, setApplicationIds] = useState<number[]>([]);
  const [details, setDetails] = useState(EMPTY_DETAILS);
  const [people, setPeople] = useState<PersonRow[]>([]);
  const [files, setFiles] = useState<File[]>([]);

  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const errors = failure instanceof ApiError ? failure.fieldErrors : {};

  /** Only the rows with something typed in them are people. */
  const filledPeople = people.filter((p) => p.role.trim() || p.name.trim() || p.contact.trim());

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!cls) return;
    setFailure(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.set('class', cls);
      form.set('typeId', typeId);
      form.set('title', title.trim());
      form.set('description', description.trim());
      form.set('severity', severity);
      form.set('occurredAt', localToIso(occurredAt));
      form.set('detectedAt', localToIso(detectedAt));
      form.set('location', location.trim());
      if (cls === 'field_safety') form.set('region', region.trim());
      form.set('applicationIds', JSON.stringify(applicationIds));
      form.set('details', JSON.stringify(buildDetails(cls, details)));
      // FR-13.16 - names and contacts travel only here, never inside the details.
      if (cls === 'field_safety') {
        form.set(
          'people',
          JSON.stringify(filledPeople.map(({ role, name, contact }) => ({ role, name, contact }))),
        );
      }
      files.forEach((file) => form.append('attachments', file));

      const incident = await api.upload<IncidentDetail>('/incidents', form);
      await refreshIncidents(queryClient, incident);
      navigate(`/incidents/${incident.id}`, { replace: true });
    } catch (caught) {
      setFailure(caught);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  };

  const setPerson = (key: number, patch: Partial<PersonRow>) =>
    setPeople((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const latest = toLocalInput(new Date());

  return (
    <Page>
      <PageHeader
        title="Report an incident"
        subtitle="Something has caused harm, or is about to. For an ordinary defect or request, file an issue instead."
      />

      <div className="max-w-3xl space-y-5">
        <ServerError error={failure} />
        {meta.isError && <ServerError error={meta.error} />}

        <form onSubmit={(event) => void submit(event)} className="space-y-5">
          <Card>
            <fieldset>
              <legend className={fieldLabel}>
                What kind of incident is it? <span className="text-red-600">*</span>
              </legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {CLASSES.map((value) => (
                  <label
                    key={value}
                    className={clsx(
                      'cursor-pointer rounded-xl border px-3.5 py-3 text-sm',
                      cls === value ? 'border-secondary bg-secondary-soft' : 'border-slate-200',
                    )}
                  >
                    <span className="flex items-center gap-2 font-semibold">
                      <input
                        type="radio"
                        name="class"
                        value={value}
                        checked={cls === value}
                        onChange={() => {
                          setCls(value);
                          setTypeId('');
                          setFailure(null);
                        }}
                        required
                        className={clsx('h-4 w-4', focusRing)}
                      />
                      {CLASS_LABELS[value]}
                    </span>
                    <span className="mt-1 block text-slate-600">{CLASS_HINTS[value]}</span>
                  </label>
                ))}
              </div>
              {cls && (
                <p className="mt-3 text-xs text-slate-500">
                  {cls === 'service'
                    ? 'Visible to developers, administrators, you, and users of an affected application.'
                    : 'Restricted: visible only to you, the lead, named participants and administrators.'}
                </p>
              )}
            </fieldset>
          </Card>

          {cls && meta.isLoading && <Spinner label="Loading the form" />}

          {cls && meta.data && (
            <>
              {cls === 'security' && <SecretsWarning />}

              <Card title="What happened">
                <div className="space-y-4">
                  <Field label="Type" error={errors.typeId} required>
                    <select
                      className={inputClass}
                      value={typeId}
                      onChange={(event) => setTypeId(event.target.value)}
                      required
                    >
                      <option value="">Choose a type…</option>
                      {meta.data.types
                        .filter((type) => type.class === cls)
                        .map((type) => (
                          <option key={type.id} value={type.id}>
                            {type.name}
                          </option>
                        ))}
                    </select>
                  </Field>
                  <Field label="Title" hint="3 to 255 characters." error={errors.title} required>
                    <input
                      className={inputClass}
                      value={title}
                      onChange={(event) => setTitle(event.target.value)}
                      minLength={3}
                      maxLength={255}
                      required
                    />
                  </Field>
                  <Field label="Description" error={errors.description} required>
                    <textarea
                      className={inputClass}
                      rows={5}
                      value={description}
                      onChange={(event) => setDescription(event.target.value)}
                      minLength={3}
                      maxLength={20000}
                      required
                    />
                  </Field>
                  {cls === 'field_safety' && (
                    <p className="text-xs text-slate-500">
                      Leave names and phone numbers out of the title and description; they have their
                      own rows below.
                    </p>
                  )}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="When did it happen?" error={errors.occurredAt} required>
                      <input
                        type="datetime-local"
                        className={inputClass}
                        value={occurredAt}
                        max={latest}
                        onChange={(event) => setOccurredAt(event.target.value)}
                        required
                      />
                    </Field>
                    <Field label="When was it noticed?" error={errors.detectedAt} required>
                      <input
                        type="datetime-local"
                        className={inputClass}
                        value={detectedAt}
                        min={occurredAt || undefined}
                        max={latest}
                        onChange={(event) => setDetectedAt(event.target.value)}
                        required
                      />
                    </Field>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {cls === 'field_safety' && (
                      <Field label="Region" error={errors.region} required>
                        <input
                          className={inputClass}
                          value={region}
                          maxLength={120}
                          onChange={(event) => setRegion(event.target.value)}
                          required
                        />
                      </Field>
                    )}
                    <Field
                      label={cls === 'field_safety' ? 'Place' : 'Location (optional)'}
                      error={errors.location}
                      required={cls === 'field_safety'}
                    >
                      <input
                        className={inputClass}
                        value={location}
                        maxLength={255}
                        onChange={(event) => setLocation(event.target.value)}
                        required={cls === 'field_safety'}
                      />
                    </Field>
                  </div>
                  <ApplicationPicker
                    options={meta.data.applications}
                    value={applicationIds}
                    onChange={setApplicationIds}
                    required={cls === 'service'}
                    error={errors.applicationIds}
                  />
                </div>
              </Card>

              <Card title="How serious is it?">
                <SeverityPicker
                  cls={cls}
                  value={severity}
                  onChange={setSeverity}
                  error={errors.severity}
                />
                <p className="mt-3 text-xs text-slate-500">
                  This is your proposal. The lead or an administrator may change it, with a reason.
                </p>
              </Card>

              <Card title="Details">
                <ClassFields
                  cls={cls}
                  form={details}
                  onChange={(patch) => setDetails((current) => ({ ...current, ...patch }))}
                  errors={errors}
                />
              </Card>

              {cls === 'field_safety' && (
                <Card title="People involved">
                  <div className="space-y-3">
                    <Alert tone="info">
                      Names and contact details are seen only by the incident’s lead and
                      administrators. After you submit, you will not see them unless you are one of
                      those. They are removed 2 years after the incident is closed or rejected, or,
                      if it is neither, 2 years after it was reported once nobody has updated it for
                      6 months.
                    </Alert>
                    {people.map((person, index) => (
                      <div
                        key={person.key}
                        className="grid gap-3 rounded-xl border border-slate-200 p-3 sm:grid-cols-[1fr_1fr_1fr_auto]"
                      >
                        {(
                          [
                            ['role', 'Role', 100],
                            ['name', 'Name', 200],
                            ['contact', 'Contact', 200],
                          ] as const
                        ).map(([field, label, max]) => (
                          <Field
                            key={field}
                            label={label}
                            required={field !== 'contact'}
                            error={errors[`people.${filledPeople.indexOf(person)}.${field}`]}
                          >
                            <input
                              className={inputClass}
                              value={person[field]}
                              maxLength={max}
                              aria-label={`${label} of person ${index + 1}`}
                              onChange={(event) =>
                                setPerson(person.key, { [field]: event.target.value })
                              }
                              required={field !== 'contact'}
                            />
                          </Field>
                        ))}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="self-end"
                          onClick={() =>
                            setPeople((rows) => rows.filter((row) => row.key !== person.key))
                          }
                        >
                          Remove
                        </Button>
                      </div>
                    ))}
                    {errors.people && (
                      <p className="text-xs font-medium text-red-700">{errors.people}</p>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      onClick={() =>
                        setPeople((rows) => [
                          ...rows,
                          { key: nextKey++, role: '', name: '', contact: '' },
                        ])
                      }
                    >
                      Add a person
                    </Button>
                  </div>
                </Card>
              )}

              <Card>
                <AttachmentPicker files={files} onChange={setFiles} />
              </Card>
            </>
          )}

          <div className="flex items-center justify-end gap-2 pb-6">
            <Button type="button" onClick={() => navigate('/incidents')} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !cls || !meta.data}>
              {busy ? 'Reporting…' : 'Report this incident'}
            </Button>
          </div>
        </form>
      </div>
    </Page>
  );
}
