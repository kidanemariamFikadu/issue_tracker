import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import clsx from 'clsx';
import { Alert, Button, inputClass } from './ui';
import { fieldLabel, focusRing } from './design';
import type { BulkResult, Category, NamedRef, Priority, IssueStatus } from '../lib/types';
import { PRIORITY_LABELS, STATUS_LABELS } from '../lib/types';

/**
 * FR-2.9 - bulk triage. The bar only offers the fields the role may set; the
 * server checks each issue again anyway, and anything it refuses comes back in
 * `skipped` with a reason, which is shown rather than swallowed.
 */
export function BulkTriageBar({
  selected,
  onClear,
  onKeep,
  onResult,
}: {
  selected: string[];
  onClear: () => void;
  /** Narrows the selection to the issues the server refused. */
  onKeep: (ids: string[]) => void;
  /**
   * The outcome is reported upwards rather than shown here, because a fully
   * successful change clears the selection and unmounts this bar — which would
   * take the confirmation with it.
   */
  onResult: (result: BulkResult) => void;
}) {
  const { can } = useAuth();
  const queryClient = useQueryClient();

  const [priority, setPriority] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [status, setStatus] = useState('');
  const [closeReason, setCloseReason] = useState('not_a_bug');
  const [assignedTo, setAssignedTo] = useState('');
  const [result, setResult] = useState<BulkResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.get<{ data: Category[] }>('/categories'),
    staleTime: 300_000,
  });

  const assignees = useQuery({
    queryKey: ['assignees'],
    queryFn: () => api.get<{ data: NamedRef[] }>('/admin/assignees'),
    enabled: can('issue.assign'),
    staleTime: 300_000,
  });

  const apply = useMutation({
    mutationFn: () =>
      api.post<BulkResult>('/issues/bulk', {
        issueIds: selected,
        ...(priority ? { priority: priority as Priority } : {}),
        ...(categoryId ? { categoryId: categoryId === 'none' ? null : Number(categoryId) } : {}),
        ...(status ? { status: status as IssueStatus } : {}),
        ...(status === 'closed' ? { closeReason } : {}),
        ...(assignedTo
          ? { assignedTo: assignedTo === 'none' ? null : assignedTo }
          : {}),
      }),
    onSuccess: async (outcome) => {
      setResult(outcome);
      onResult(outcome);
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['issues'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      await queryClient.invalidateQueries({ queryKey: ['notifications'] });
      // Narrow the selection to whatever the server refused, so those issues
      // can be dealt with without hunting for them again.
      if (outcome.skipped.length === 0) onClear();
      else onKeep(outcome.skipped.map((row) => row.id));
    },
    onError: (caught) =>
      setError(caught instanceof ApiError ? caught.message : 'That change did not go through.'),
  });

  const nothingChosen = !priority && !categoryId && !status && !assignedTo;

  return (
    <div className="sticky bottom-4 z-10 rounded-[18px] border border-[#E3E8EB] bg-white p-4 shadow-lg">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-1">
          <p className="text-sm font-semibold text-slate-900">
            {selected.length} selected
          </p>
          <button
            type="button"
            onClick={() => {
              setResult(null);
              setError(null);
              onClear();
            }}
            className={clsx('rounded text-xs text-slate-500 hover:underline', focusRing)}
          >
            Clear selection
          </button>
        </div>

        <label className="min-w-[8rem]">
          <span className={fieldLabel}>Priority</span>
          <select
            className={inputClass}
            value={priority}
            onChange={(event) => setPriority(event.target.value)}
          >
            <option value="">Leave as is</option>
            {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <label className="min-w-[9rem]">
          <span className={fieldLabel}>Category</span>
          <select
            className={inputClass}
            value={categoryId}
            onChange={(event) => setCategoryId(event.target.value)}
          >
            <option value="">Leave as is</option>
            <option value="none">Clear it</option>
            {(categories.data?.data ?? [])
              .filter((c) => c.active)
              .map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
          </select>
        </label>

        <label className="min-w-[9rem]">
          <span className={fieldLabel}>Status</span>
          <select
            className={inputClass}
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">Leave as is</option>
            {Object.entries(STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>

        {status === 'closed' && (
          <label className="min-w-[9rem]">
            <span className={fieldLabel}>Close reason</span>
            <select
              className={inputClass}
              value={closeReason}
              onChange={(event) => setCloseReason(event.target.value)}
            >
              <option value="not_a_bug">Not a bug</option>
              <option value="other">Other</option>
            </select>
          </label>
        )}

        {/* FR-2.2 - assignment inside a bulk change is still admin-only. */}
        {can('issue.assign') && (
          <label className="min-w-[10rem]">
            <span className={fieldLabel}>Assignee</span>
            <select
              className={inputClass}
              value={assignedTo}
              onChange={(event) => setAssignedTo(event.target.value)}
            >
              <option value="">Leave as is</option>
              <option value="none">Unassign</option>
              {(assignees.data?.data ?? []).map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <Button
          variant="primary"
          onClick={() => {
            setResult(null);
            apply.mutate();
          }}
          disabled={apply.isPending || nothingChosen}
        >
          {apply.isPending ? 'Applying…' : `Apply to ${selected.length}`}
        </Button>
      </div>

      {status === 'closed' && (
        <p className="mt-2 text-xs text-slate-500">
          Duplicates are closed one at a time, from the issue page, so each names its original.
        </p>
      )}

      {error && (
        <div className="mt-3">
          <Alert tone="error">{error}</Alert>
        </div>
      )}

      {/* FR-2.9 - a partial result is never silently partial. */}
      {result && (
        <div className="mt-3">
          {result.skipped.length === 0 ? (
            <Alert tone="success">
              Updated all {result.summary.applied} issues.
            </Alert>
          ) : (
            <Alert
              tone="warning"
              title={`Updated ${result.summary.applied} of ${result.summary.requested}`}
            >
              <ul className="mt-1 space-y-0.5">
                {result.skipped.map((row) => (
                  <li key={row.id}>
                    <span className="font-mono text-xs font-semibold">
                      {row.issueNumber ?? 'Unknown issue'}
                    </span>{' '}
                    — {row.reason}
                  </li>
                ))}
              </ul>
            </Alert>
          )}
        </div>
      )}
    </div>
  );
}
