import clsx from 'clsx';
import type { IncidentClass, IncidentSeverity } from '../../lib/incident-api-types';
import { SEVERITIES, SEVERITY_HELP, SEVERITY_LABELS, type DetailForm } from '../../lib/incidents';
import { Alert, Field, inputClass } from '../ui';
import { fieldHint, fieldLabel, focusRing } from '../design';

type Errors = Record<string, string>;

export function FieldProblem({ message }: { message?: string }) {
  return message ? (
    <span className="mt-1.5 block text-xs font-medium text-red-700">{message}</span>
  ) : null;
}

function Choice({
  legend,
  name,
  value,
  options,
  onChange,
  error,
}: {
  legend: string;
  name: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
  error?: string;
}) {
  return (
    <fieldset>
      <legend className={fieldLabel}>
        {legend} <span className="text-red-600">*</span>
      </legend>
      <div className="flex flex-wrap gap-4">
        {options.map(([option, label]) => (
          <label key={option} className="inline-flex items-center gap-2 text-sm">
            <input
              type="radio"
              name={name}
              value={option}
              checked={value === option}
              onChange={() => onChange(option)}
              required
              className={clsx('h-4 w-4', focusRing)}
            />
            {label}
          </label>
        ))}
      </div>
      <FieldProblem message={error} />
    </fieldset>
  );
}

const YES_NO: [string, string][] = [
  ['yes', 'Yes'],
  ['no', 'No'],
];

function Text({
  label,
  value,
  onChange,
  error,
  hint,
  required,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: string;
  required?: boolean;
}) {
  return (
    <Field label={label} hint={hint} error={error} required={required}>
      <textarea
        className={inputClass}
        rows={3}
        maxLength={2000}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
      />
    </Field>
  );
}

/** FR-13.3 - the fields one class has and the others do not. */
export function ClassFields({
  cls,
  form,
  onChange,
  errors,
}: {
  cls: IncidentClass;
  form: DetailForm;
  onChange: (patch: Partial<DetailForm>) => void;
  errors: Errors;
}) {
  const error = (key: keyof DetailForm) => errors[`details.${key}`];

  if (cls === 'service') {
    return (
      <div className="space-y-4">
        <Text
          label="What could users not do?"
          value={form.userImpact}
          onChange={(userImpact) => onChange({ userImpact })}
          error={error('userImpact')}
          required
        />
        <Field label="Estimated number of users affected" error={error('usersAffected')} hint="Enter 0 if no users were affected." required>
          <input
            type="number"
            min={0}
            step={1}
            className={inputClass}
            value={form.usersAffected}
            onChange={(event) => onChange({ usersAffected: event.target.value })}
          />
        </Field>
        <Choice
          legend="Is it still happening?"
          name="stillHappening"
          value={form.stillHappening}
          options={YES_NO}
          onChange={(v) => onChange({ stillHappening: v as DetailForm['stillHappening'] })}
          error={error('stillHappening')}
        />
        <Text
          label="Workaround, if there is one"
          value={form.workaround}
          onChange={(workaround) => onChange({ workaround })}
          error={error('workaround')}
        />
      </div>
    );
  }

  if (cls === 'security') {
    return (
      <div className="space-y-4">
        <Text
          label="What data or accounts may be involved?"
          value={form.dataInvolved}
          onChange={(dataInvolved) => onChange({ dataInvolved })}
          error={error('dataInvolved')}
          required
        />
        <Choice
          legend="Is personal data involved?"
          name="personalData"
          value={form.personalData}
          options={[...YES_NO, ['unknown', 'Not known yet']]}
          onChange={(v) => onChange({ personalData: v as DetailForm['personalData'] })}
          error={error('personalData')}
        />
        <Text
          label="How was it discovered?"
          value={form.howDiscovered}
          onChange={(howDiscovered) => onChange({ howDiscovered })}
          error={error('howDiscovered')}
          required
        />
        <Text
          label="Containment already done"
          value={form.containment}
          onChange={(containment) => onChange({ containment })}
          error={error('containment')}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Text
        label="Who was involved, by role?"
        hint="Roles only, such as “two farmers and an agent”. Names and phone numbers go in their own rows under People involved."
        value={form.peopleInvolved}
        onChange={(peopleInvolved) => onChange({ peopleInvolved })}
        error={error('peopleInvolved')}
        required
      />
      <Choice
        legend="Was anyone hurt?"
        name="anyoneHurt"
        value={form.anyoneHurt}
        options={YES_NO}
        onChange={(v) => onChange({ anyoneHurt: v as DetailForm['anyoneHurt'] })}
        error={error('anyoneHurt')}
      />
      <Choice
        legend="Were the authorities informed?"
        name="authoritiesInformed"
        value={form.authoritiesInformed}
        options={YES_NO}
        onChange={(v) => onChange({ authoritiesInformed: v as DetailForm['authoritiesInformed'] })}
        error={error('authoritiesInformed')}
      />
      <Text
        label="What was done straight away?"
        value={form.immediateAction}
        onChange={(immediateAction) => onChange({ immediateAction })}
        error={error('immediateAction')}
        required
      />
    </div>
  );
}

/** FR-13.3 - security text must not carry secrets. */
export function SecretsWarning() {
  return (
    <Alert tone="warning" title="Do not paste passwords, keys or tokens">
      Not in any field, and not in an attached file or screenshot. Say which account or key is
      involved, never its value.
    </Alert>
  );
}

/** FR-13.5 - the four levels, with what each means for this class. */
export function SeverityPicker({
  cls,
  value,
  onChange,
  error,
}: {
  cls: IncidentClass;
  value: IncidentSeverity | '';
  onChange: (value: IncidentSeverity) => void;
  error?: string;
}) {
  return (
    <fieldset>
      <legend className={fieldLabel}>
        Severity <span className="text-red-600">*</span>
      </legend>
      <div className="space-y-2">
        {SEVERITIES.map((severity) => (
          <label
            key={severity}
            className={clsx(
              'flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-2.5 text-sm',
              value === severity ? 'border-secondary bg-secondary-soft' : 'border-slate-200',
            )}
          >
            <input
              type="radio"
              name="severity"
              value={severity}
              checked={value === severity}
              onChange={() => onChange(severity)}
              required
              className={clsx('mt-0.5 h-4 w-4', focusRing)}
            />
            <span>
              <span className="block font-semibold">{SEVERITY_LABELS[severity]}</span>
              <span className="block text-slate-600">{SEVERITY_HELP[severity][cls]}</span>
            </span>
          </label>
        ))}
      </div>
      <FieldProblem message={error} />
    </fieldset>
  );
}

export function ApplicationPicker({
  options,
  value,
  onChange,
  required,
  error,
}: {
  options: { id: number; name: string }[];
  value: number[];
  onChange: (value: number[]) => void;
  required: boolean;
  error?: string;
}) {
  return (
    <fieldset>
      <legend className={fieldLabel}>
        Affected applications {required && <span className="text-red-600">*</span>}
      </legend>
      {options.length === 0 ? (
        <p className="text-sm text-slate-500">
          No applications are available to you.
          {required && ' Ask an administrator to attach you to the application.'}
        </p>
      ) : (
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {options.map((app) => (
            <label key={app.id} className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={value.includes(app.id)}
                onChange={(event) =>
                  onChange(
                    event.target.checked ? [...value, app.id] : value.filter((id) => id !== app.id),
                  )
                }
                className={clsx('h-4 w-4 rounded border-slate-300', focusRing)}
              />
              {app.name}
            </label>
          ))}
        </div>
      )}
      {required && options.length > 0 && <span className={fieldHint}>Choose at least one.</span>}
      <FieldProblem message={error} />
    </fieldset>
  );
}
