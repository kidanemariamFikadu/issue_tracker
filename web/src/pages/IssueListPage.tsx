import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import clsx from 'clsx';
import { api, query } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import {
  Button,
  Card,
  EmptyState,
  IssueLink,
  PriorityBadge,
  Spinner,
  StatusBadge,
  inputClass,
} from '../components/ui';
import type {
  Application,
  Category,
  IssueListItem,
  NamedRef,
  Paginated,
} from '../lib/types';
import { PRIORITY_LABELS, STATUS_LABELS } from '../lib/types';

type SortKey = 'issueNumber' | 'issue' | 'status' | 'priority' | 'createdAt' | 'updatedAt';

const COLUMNS: { key: SortKey | null; label: string; className?: string }[] = [
  { key: 'issueNumber', label: 'Issue' },
  { key: 'issue', label: 'Title' },
  { key: null, label: 'Application' },
  { key: null, label: 'Category' },
  { key: 'priority', label: 'Priority' },
  { key: 'status', label: 'Status' },
  { key: null, label: 'Assignee' },
  { key: 'createdAt', label: 'Created' },
];

/**
 * FR-4.1 .. FR-4.5 - search, filter, quick toggles, sortable columns and
 * pagination. Every piece of that state lives in the URL, so a view can be
 * bookmarked or shared (FR-4.4).
 */
export function IssueListPage() {
  const [params, setParams] = useSearchParams();
  const { can } = useAuth();

  const get = (key: string) => params.get(key) ?? '';
  const sort = (params.get('sort') ?? 'createdAt') as SortKey;
  const direction = (params.get('direction') ?? 'desc') as 'asc' | 'desc';
  const page = Number(params.get('page') ?? '1');
  const perPage = Number(params.get('perPage') ?? '10');

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, value);
    }
    // Any change other than paging returns to the first page.
    if (!('page' in changes)) next.delete('page');
    setParams(next, { replace: true });
  };

  const requestQuery = query({
    search: get('search'),
    applicationId: get('applicationId'),
    categoryId: get('categoryId'),
    priority: get('priority'),
    status: get('status'),
    assignedTo: get('assignedTo'),
    mine: get('mine'),
    assignedToMe: get('assignedToMe'),
    sort,
    direction,
    page,
    perPage,
  });

  const issues = useQuery({
    queryKey: ['issues', requestQuery],
    queryFn: () => api.get<Paginated<IssueListItem>>(`/issues${requestQuery}`),
  });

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

  const people = useQuery({
    queryKey: ['users', 'lookup'],
    queryFn: () => api.get<{ data: NamedRef[] }>('/users/lookup'),
    staleTime: 300_000,
  });

  const toggleSort = (key: SortKey) => {
    if (sort === key) {
      update({ direction: direction === 'asc' ? 'desc' : 'asc' });
    } else {
      update({ sort: key, direction: key === 'issue' ? 'asc' : 'desc' });
    }
  };

  const activeFilters = ['applicationId', 'categoryId', 'priority', 'status', 'assignedTo', 'search']
    .filter((key) => get(key))
    .length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Issues</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {issues.data ? `${issues.data.meta.total} matching` : 'Loading…'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* FR-4.5 - admins export the current filtered result set. */}
          {can('issue.export') && (
            <a
              href={`${import.meta.env.VITE_API_URL ?? '/api'}/issues/export${requestQuery}`}
              className="inline-flex items-center rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Export CSV
            </a>
          )}
          {can('issue.create') && (
            <Link
              to="/issues/new"
              className="inline-flex items-center rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
            >
              New issue
            </Link>
          )}
        </div>
      </div>

      {/* FR-4.3 - quick toggles. */}
      <div className="flex flex-wrap gap-2">
        <Toggle
          active={get('mine') === 'true'}
          onClick={() => update({ mine: get('mine') === 'true' ? null : 'true' })}
        >
          My issues
        </Toggle>
        {can('issue.filter.assigned') && (
          <Toggle
            active={get('assignedToMe') === 'true'}
            onClick={() => update({ assignedToMe: get('assignedToMe') === 'true' ? null : 'true' })}
          >
            Assigned to me
          </Toggle>
        )}
        <Toggle
          active={get('status') === 'open'}
          onClick={() => update({ status: get('status') === 'open' ? null : 'open' })}
        >
          Open only
        </Toggle>
        {activeFilters > 0 && (
          <button
            type="button"
            onClick={() => setParams(new URLSearchParams(), { replace: true })}
            className="rounded-full px-3 py-1.5 text-sm text-slate-500 hover:bg-slate-100"
          >
            Clear filters
          </button>
        )}
      </div>

      {/* FR-4.1 / FR-4.2 - search and filters. */}
      <Card>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="lg:col-span-2">
            <span className="mb-1 block text-xs font-medium text-slate-600">Search</span>
            <input
              type="search"
              className={inputClass}
              placeholder="Issue number, title, description or comments"
              defaultValue={get('search')}
              onChange={(event) => {
                const value = event.target.value;
                window.clearTimeout(searchTimer);
                searchTimer = window.setTimeout(() => update({ search: value }), 350);
              }}
            />
          </label>

          <Select
            label="Application"
            value={get('applicationId')}
            onChange={(value) => update({ applicationId: value })}
            options={(applications.data?.data ?? []).map((a) => ({
              value: String(a.id),
              label: a.name,
            }))}
          />
          <Select
            label="Category"
            value={get('categoryId')}
            onChange={(value) => update({ categoryId: value })}
            options={(categories.data?.data ?? []).map((c) => ({
              value: String(c.id),
              label: c.name,
            }))}
          />
          <Select
            label="Priority"
            value={get('priority')}
            onChange={(value) => update({ priority: value })}
            options={Object.entries(PRIORITY_LABELS).map(([value, label]) => ({ value, label }))}
          />
          <Select
            label="Status"
            value={get('status')}
            onChange={(value) => update({ status: value })}
            options={Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label }))}
          />
          <Select
            label="Assignee"
            value={get('assignedTo')}
            onChange={(value) => update({ assignedTo: value })}
            options={(people.data?.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
          />
        </div>
      </Card>

      {/* The list itself. */}
      <Card className="overflow-hidden">
        {issues.isLoading ? (
          <Spinner label="Loading issues" />
        ) : !issues.data || issues.data.data.length === 0 ? (
          <EmptyState title="No issues match this view">
            Try clearing a filter, or widening your search.
          </EmptyState>
        ) : (
          <>
            <div className="table-scroll">
              <table className="w-full min-w-[56rem] text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                    {COLUMNS.map((column) => (
                      <th key={column.label} className="pb-2 pr-3 font-medium">
                        {column.key ? (
                          <button
                            type="button"
                            onClick={() => toggleSort(column.key!)}
                            className="inline-flex items-center gap-1 hover:text-slate-800"
                          >
                            {column.label}
                            <span
                              className={clsx(
                                'text-[0.6rem]',
                                sort === column.key ? 'text-brand-600' : 'text-slate-300',
                              )}
                            >
                              {sort === column.key ? (direction === 'asc' ? '▲' : '▼') : '▲'}
                            </span>
                          </button>
                        ) : (
                          column.label
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {issues.data.data.map((issue) => (
                    <tr key={issue.id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 align-top">
                        <IssueLink id={issue.id} issueNumber={issue.issueNumber} />
                      </td>
                      <td className="max-w-sm py-2.5 pr-3 align-top">
                        <Link to={`/issues/${issue.id}`} className="hover:underline">
                          {issue.issue}
                        </Link>
                        <span className="mt-0.5 flex items-center gap-2 text-xs text-slate-400">
                          {issue._count.comments > 0 && <span>{issue._count.comments} comments</span>}
                          {issue._count.attachments > 0 && (
                            <span>{issue._count.attachments} files</span>
                          )}
                          {issue.duplicateOfId && <span className="text-slate-500">duplicate</span>}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 align-top text-slate-600">
                        {issue.application.name}
                      </td>
                      <td className="py-2.5 pr-3 align-top text-slate-600">
                        {issue.category?.name ?? <span className="text-slate-400">—</span>}
                      </td>
                      <td className="py-2.5 pr-3 align-top">
                        <PriorityBadge priority={issue.priority} />
                      </td>
                      <td className="py-2.5 pr-3 align-top">
                        <StatusBadge status={issue.status} />
                      </td>
                      <td className="py-2.5 pr-3 align-top text-slate-600">
                        {issue.assignee?.name ?? <span className="text-amber-700">Unassigned</span>}
                      </td>
                      <td className="py-2.5 align-top text-xs text-slate-500">
                        {formatDistanceToNow(new Date(issue.createdAt), { addSuffix: true })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* FR-4.4 - pagination with a configurable page size. */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span>Rows per page</span>
                <select
                  className="rounded border border-slate-300 px-1.5 py-1 text-xs"
                  value={perPage}
                  onChange={(event) => update({ perPage: event.target.value, page: '1' })}
                >
                  {[10, 25, 50, 100].map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
                <span>
                  Page {issues.data.meta.page} of {issues.data.meta.lastPage} ·{' '}
                  {issues.data.meta.total} issues
                </span>
              </div>

              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => update({ page: String(page - 1) })}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  disabled={page >= issues.data.meta.lastPage}
                  onClick={() => update({ page: String(page + 1) })}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

let searchTimer = 0;

function Toggle({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={clsx(
        'rounded-full px-3 py-1.5 text-sm font-medium transition',
        active
          ? 'bg-brand-600 text-white'
          : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
      )}
    >
      {children}
    </button>
  );
}

function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <label>
      <span className="mb-1 block text-xs font-medium text-slate-600">{label}</span>
      <select
        className={inputClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Any</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
