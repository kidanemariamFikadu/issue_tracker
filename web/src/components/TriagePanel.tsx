import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import { Button, Field, inputClass } from './ui';
import { Panel } from './design';
import type { Application, Category, Issue, NamedRef, Priority } from '../lib/types';
import { PRIORITY_HELP, PRIORITY_LABELS } from '../lib/types';

/**
 * FR-2.1 - developers and admins set category, application and priority.
 * FR-2.2 - only admins assign.
 * FR-2.6 - developers and admins close an issue as a duplicate.
 */
export function TriagePanel({
  issue,
  onError,
}: {
  issue: Issue;
  onError: (message: string) => void;
}) {
  const { can } = useAuth();
  const queryClient = useQueryClient();

  const [priority, setPriority] = useState<Priority>(issue.priority);
  const [categoryId, setCategoryId] = useState(issue.category ? String(issue.category.id) : '');
  const [applicationId, setApplicationId] = useState(String(issue.application.id));
  const [assignedTo, setAssignedTo] = useState(issue.assignee?.id ?? '');
  const [duplicateOf, setDuplicateOf] = useState('');
  const [showDuplicate, setShowDuplicate] = useState(false);

  const applications = useQuery({
    queryKey: ['applications'],
    queryFn: () => api.get<{ data: Application[] }>('/applications'),
    staleTime: 300_000,
  });

  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.get<{ data: Category[] }>('/categories'),
    staleTime: 300_000,
  });

  // FR-2.2 - active admins and developers only; the server returns exactly that set.
  const assignees = useQuery({
    queryKey: ['assignees'],
    queryFn: () => api.get<{ data: NamedRef[] }>('/admin/assignees'),
    enabled: can('issue.assign') || can('issue.triage'),
    staleTime: 300_000,
  });

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['issues'] });
    await queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };

  const fail = (caught: unknown) =>
    onError(caught instanceof ApiError ? caught.message : 'That change did not go through.');

  const triage = useMutation({
    mutationFn: () =>
      api.patch<Issue>(`/issues/${issue.id}/triage`, {
        priority,
        categoryId: categoryId ? Number(categoryId) : null,
        applicationId: Number(applicationId),
      }),
    onSuccess: invalidate,
    onError: fail,
  });

  const assign = useMutation({
    mutationFn: () =>
      api.patch<Issue>(`/issues/${issue.id}/assign`, { assignedTo: assignedTo || null }),
    onSuccess: invalidate,
    onError: fail,
  });

  const markDuplicate = useMutation({
    mutationFn: () =>
      api.post<Issue>(`/issues/${issue.id}/duplicate`, {
        originalIssueNumber: duplicateOf.trim(),
      }),
    onSuccess: async () => {
      setShowDuplicate(false);
      setDuplicateOf('');
      await invalidate();
    },
    onError: fail,
  });

  const triageDirty =
    priority !== issue.priority ||
    categoryId !== (issue.category ? String(issue.category.id) : '') ||
    applicationId !== String(issue.application.id);

  const assignable = issue.status === 'open' || issue.status === 'in_progress';

  return (
    <Panel title="Triage">
      <div className="space-y-4">
        {can('issue.triage') && (
          <>
            <Field label="Priority" hint={PRIORITY_HELP[priority]}>
              <select
                className={inputClass}
                value={priority}
                onChange={(event) => setPriority(event.target.value as Priority)}
              >
                {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Category">
              <select
                className={inputClass}
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
              >
                <option value="">Not set</option>
                {(categories.data?.data ?? [])
                  .filter((c) => c.active || String(c.id) === categoryId)
                  .map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
              </select>
            </Field>

            {/* FR-2.1 / FR-12.10 - a module-filed issue stays with the app it came from. */}
            <Field
              label="Application"
              hint={
                issue.source === 'embed'
                  ? 'Reported from inside this app, so it stays with it.'
                  : undefined
              }
            >
              <select
                className={inputClass}
                value={applicationId}
                onChange={(event) => setApplicationId(event.target.value)}
                disabled={issue.source === 'embed'}
              >
                {(applications.data?.data ?? [])
                  .filter((a) => a.active || String(a.id) === applicationId)
                  .map((application) => (
                    <option key={application.id} value={application.id}>
                      {application.name}
                    </option>
                  ))}
              </select>
            </Field>

            <Button
              variant="primary"
              size="sm"
              className="w-full"
              disabled={!triageDirty || triage.isPending}
              onClick={() => triage.mutate()}
            >
              {triage.isPending ? 'Saving…' : 'Save triage'}
            </Button>
          </>
        )}

        {/* FR-2.2 - assignment is an admin action. */}
        {can('issue.assign') && (
          <div className="space-y-2 border-t border-[#E3E8EB] pt-4">
            <Field
              label="Assignee"
              hint={
                assignable
                  ? 'Active developers and administrators only.'
                  : 'A resolved or closed issue cannot be reassigned.'
              }
            >
              <select
                className={inputClass}
                value={assignedTo}
                onChange={(event) => setAssignedTo(event.target.value)}
                disabled={!assignable}
              >
                <option value="">Unassigned</option>
                {(assignees.data?.data ?? []).map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </select>
            </Field>
            <Button
              size="sm"
              className="w-full"
              disabled={
                !assignable || assign.isPending || assignedTo === (issue.assignee?.id ?? '')
              }
              onClick={() => assign.mutate()}
            >
              {assign.isPending ? 'Assigning…' : 'Update assignee'}
            </Button>
          </div>
        )}

        {/* FR-2.6 - close as a duplicate of another issue number. */}
        {can('issue.close.duplicate') && issue.status !== 'closed' && (
          <div className="border-t border-[#E3E8EB] pt-4">
            {showDuplicate ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  markDuplicate.mutate();
                }}
                className="space-y-2"
              >
                <Field
                  label="Duplicate of"
                  hint="The original issue number, for example IR-00042. Its reporter will start following the original, if they can see it."
                >
                  <input
                    type="text"
                    className={inputClass}
                    placeholder="IR-00042"
                    value={duplicateOf}
                    onChange={(event) => setDuplicateOf(event.target.value)}
                    required
                  />
                </Field>
                <div className="flex gap-2">
                  <Button
                    type="submit"
                    size="sm"
                    variant="primary"
                    disabled={markDuplicate.isPending || duplicateOf.trim().length === 0}
                  >
                    Close as duplicate
                  </Button>
                  <Button type="button" size="sm" onClick={() => setShowDuplicate(false)}>
                    Cancel
                  </Button>
                </div>
              </form>
            ) : (
              <Button size="sm" className="w-full" onClick={() => setShowDuplicate(true)}>
                Close as duplicate
              </Button>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}
