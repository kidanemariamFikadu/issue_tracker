import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { Alert, Button, Field, formatBytes, inputClass } from './ui';
import { Panel, focusRing } from './design';
import { AttachmentPicker } from './AttachmentPicker';
import type { Application, Issue } from '../lib/types';

/**
 * FR-1.5 - the person who filed an Open or In Progress issue corrects its
 * application, wording and attachments. The server decides who may and checks
 * everything again; nothing changes until "Save changes".
 */
export function IssueEditForm({ issue, onDone }: { issue: Issue; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [applicationId, setApplicationId] = useState(String(issue.application.id));
  const [title, setTitle] = useState(issue.issue);
  const [description, setDescription] = useState(issue.description);
  const [steps, setSteps] = useState(issue.stepsToReproduce);
  const [expectedActual, setExpectedActual] = useState(issue.expectedActual);
  const [removeIds, setRemoveIds] = useState<string[]>([]);
  const [files, setFiles] = useState<File[]>([]);

  const applications = useQuery({
    queryKey: ['applications'],
    queryFn: () => api.get<{ data: Application[] }>('/applications'),
    staleTime: 300_000,
  });

  // The current application stays selectable even if it is no longer offered.
  const offered = (applications.data?.data ?? []).filter(
    (a) => a.active && a.id !== issue.application.id,
  );

  const save = useMutation({
    mutationFn: () => {
      const form = new FormData();
      if (applicationId !== String(issue.application.id)) form.set('applicationId', applicationId);
      form.set('issue', title.trim());
      form.set('description', description.trim());
      form.set('stepsToReproduce', steps.trim());
      form.set('expectedActual', expectedActual.trim());
      removeIds.forEach((id) => form.append('removeAttachmentIds', id));
      files.forEach((file) => form.append('attachments', file));
      return api.upload<Issue>(`/issues/${issue.id}`, form, 'PATCH');
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['issues'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      await queryClient.invalidateQueries({ queryKey: ['notifications'] });
      onDone();
    },
  });

  const errors = save.error instanceof ApiError ? save.error.fieldErrors : {};
  const kept = issue.attachments.length - removeIds.length;

  const toggleRemove = (id: string) =>
    setRemoveIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  return (
    <Panel title="Edit your report">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
        className="space-y-4"
      >
        {save.isError && (
          <Alert tone="error">
            {save.error instanceof ApiError ? save.error.message : 'Could not save those changes.'}
          </Alert>
        )}

        <Field label="Application" error={errors.applicationId} required>
          <select
            className={inputClass}
            value={applicationId}
            onChange={(event) => setApplicationId(event.target.value)}
          >
            <option value={issue.application.id}>{issue.application.name}</option>
            {offered.map((application) => (
              <option key={application.id} value={application.id}>
                {application.name}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Title" error={errors.issue} required>
          <input
            type="text"
            className={inputClass}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            minLength={3}
            maxLength={255}
            required
          />
        </Field>

        <Field label="What happened?" error={errors.description} required>
          <textarea
            className={inputClass}
            rows={4}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            minLength={3}
            required
          />
        </Field>

        <Field label="Steps to reproduce" error={errors.stepsToReproduce} required>
          <textarea
            className={inputClass}
            rows={4}
            value={steps}
            onChange={(event) => setSteps(event.target.value)}
            minLength={3}
            required
          />
        </Field>

        <Field label="Expected and actual result" error={errors.expectedActual} required>
          <textarea
            className={inputClass}
            rows={3}
            value={expectedActual}
            onChange={(event) => setExpectedActual(event.target.value)}
            minLength={3}
            required
          />
        </Field>

        {issue.attachments.length > 0 && (
          <fieldset className="space-y-1">
            <legend className="text-sm font-semibold">Current files</legend>
            <ul className="divide-y divide-[#E3E8EB] rounded-xl border border-[#E3E8EB]">
              {issue.attachments.map((file) => {
                const removing = removeIds.includes(file.id);
                return (
                  <li key={file.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <span
                      className={`min-w-0 flex-1 truncate ${removing ? 'text-slate-400 line-through' : ''}`}
                    >
                      {file.originalName}{' '}
                      <span className="text-xs text-slate-500">{formatBytes(file.sizeBytes)}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleRemove(file.id)}
                      className={`rounded-full px-3 py-1 text-xs font-medium ${
                        removing ? 'text-slate-600 hover:bg-slate-100' : 'text-red-700 hover:bg-red-50'
                      } ${focusRing}`}
                    >
                      {removing ? 'Keep' : 'Remove'}
                    </button>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        )}

        <AttachmentPicker files={files} onChange={setFiles} existingCount={kept} label="Add files" />

        <div className="flex gap-2">
          <Button type="submit" variant="primary" size="sm" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save changes'}
          </Button>
          <Button type="button" size="sm" onClick={onDone} disabled={save.isPending}>
            Cancel
          </Button>
        </div>
      </form>
    </Panel>
  );
}
