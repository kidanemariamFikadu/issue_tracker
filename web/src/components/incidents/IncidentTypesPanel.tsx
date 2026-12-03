import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import type { IncidentClass, IncidentTypeAdmin } from '../../lib/incident-api-types';
import { CLASSES, CLASS_LABELS } from '../../lib/incidents';
import { Button, Card, Field, Spinner, inputClass } from '../ui';
import { Flag, ServerError } from './shared';

/** FR-13.1 - types within the three fixed classes: add, rename, retire, delete unused. */
export function IncidentTypesPanel() {
  const types = useQuery({
    queryKey: ['incidents', 'types'],
    queryFn: () => api.get<{ data: IncidentTypeAdmin[] }>('/admin/incident-types'),
  });

  if (types.isError) return <ServerError error={types.error} />;
  if (!types.data) return <Spinner label="Loading incident types" />;

  return (
    <div className="space-y-4">
      {CLASSES.map((cls) => (
        <ClassCard key={cls} cls={cls} types={types.data.data.filter((t) => t.class === cls)} />
      ))}
    </div>
  );
}

function useTypeMutation<V>(mutationFn: (value: V) => Promise<unknown>, onDone?: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async () => {
      onDone?.();
      await client.invalidateQueries({ queryKey: ['incidents'] });
    },
  });
}

function ClassCard({ cls, types }: { cls: IncidentClass; types: IncidentTypeAdmin[] }) {
  const [name, setName] = useState('');
  const add = useTypeMutation(
    () => api.post('/admin/incident-types', { class: cls, name }),
    () => setName(''),
  );

  return (
    <Card title={CLASS_LABELS[cls]}>
      <ul className="divide-y divide-slate-200">
        {types.map((type) => (
          <TypeRow key={type.id} type={type} />
        ))}
        {types.length === 0 && <li className="py-2 text-sm text-slate-500">No types yet.</li>}
      </ul>
      <form
        className="mt-3 space-y-2 border-t border-slate-200 pt-3"
        onSubmit={(event) => {
          event.preventDefault();
          add.mutate(undefined);
        }}
      >
        <ServerError error={add.error} />
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-full sm:w-80">
            <Field label={`Add a ${CLASS_LABELS[cls].toLowerCase()} type`}>
              <input
                className={inputClass}
                value={name}
                minLength={2}
                maxLength={120}
                onChange={(event) => setName(event.target.value)}
                required
              />
            </Field>
          </div>
          <Button type="submit" size="sm" variant="primary" disabled={add.isPending}>
            Add
          </Button>
        </div>
      </form>
    </Card>
  );
}

function TypeRow({ type }: { type: IncidentTypeAdmin }) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(type.name);
  const patch = useTypeMutation(
    (body: { name?: string; active?: boolean }) =>
      api.patch(`/admin/incident-types/${type.id}`, body),
    () => setRenaming(false),
  );
  const remove = useTypeMutation(() => api.delete(`/admin/incident-types/${type.id}`));

  return (
    <li className="space-y-2 py-2.5 text-sm">
      <ServerError error={patch.error ?? remove.error} />
      {renaming ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            patch.mutate({ name });
          }}
        >
          <input
            className={`${inputClass} sm:max-w-xs`}
            aria-label={`New name for ${type.name}`}
            value={name}
            minLength={2}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
            required
            autoFocus
          />
          <Button type="submit" size="sm" variant="primary" disabled={patch.isPending}>
            Save
          </Button>
          <Button type="button" size="sm" onClick={() => setRenaming(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{type.name}</span>
          {!type.active && <Flag tone="quiet">Retired</Flag>}
          <span className="text-xs text-slate-500">
            {type.incidentCount} {type.incidentCount === 1 ? 'incident' : 'incidents'}
          </span>
          <span className="ml-auto flex flex-wrap gap-1">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setName(type.name);
                setRenaming(true);
              }}
            >
              Rename
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={patch.isPending}
              onClick={() => patch.mutate({ active: !type.active })}
            >
              {type.active ? 'Retire' : 'Bring back'}
            </Button>
            {/* A used type can only be retired; the server refuses to delete it. */}
            {!type.used && (
              <Button
                size="sm"
                variant="ghost"
                className="text-red-700"
                disabled={remove.isPending}
                onClick={() => {
                  if (window.confirm(`Delete the type “${type.name}”?`)) remove.mutate(undefined);
                }}
              >
                Delete
              </Button>
            )}
          </span>
        </div>
      )}
    </li>
  );
}
