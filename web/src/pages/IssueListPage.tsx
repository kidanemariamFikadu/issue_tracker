import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import clsx from 'clsx';
import { api, query } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import {
  Alert,
  Button,
  EmptyState,
  IssueLink,
  PriorityBadge,
  Spinner,
  StatusBadge,
  inputClass,
} from '../components/ui';
import type {
  Application,
  BulkResult,
  Category,
  IssueListItem,
  NamedRef,
  Paginated,
} from '../lib/types';
import { PRIORITY_LABELS, STATUS_LABELS } from '../lib/types';
import { BulkTriageBar } from '../components/BulkTriageBar';
import {
  Page,
  PageHeader,
  Panel,
  Pill,
  Segmented,
  fieldLabel,
  focusRing,
  table,
} from '../components/design';
import { IssueBoard } from '../components/IssueBoard';
import { viewOf } from '../lib/board';
import { sourceSelectChanges, sourceSelectValue } from '../lib/issue-list-filters';

type SortKey =
  | 'issueNumber'
  | 'issue'
  | 'status'
  | 'priority'
  | 'createdAt'
  | 'updatedAt'
  | 'application'
  | 'category'
  | 'source'
  | 'assignee';

const COLUMNS: { key: SortKey | null; label: string; className?: string }[] = [
  { key: 'issueNumber', label: 'Issue' },
  { key: 'issue', label: 'Title' },
  { key: 'application', label: 'Application' },
  { key: 'source', label: 'Source' },
  { key: 'category', label: 'Category' },
  { key: 'priority', label: 'Priority' },
  { key: 'status', label: 'Status' },
  { key: 'assignee', label: 'Assignee' },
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
  const queryClient = useQueryClient();

  /** FR-2.9 - the current bulk selection, cleared whenever the view changes. */
  const [selected, setSelected] = useState<string[]>([]);
  /** Held here so a fully successful change still reports itself after the bar goes. */
  const [bulkResult, setBulkResult] = useState<BulkResult | null>(null);

  const get = (key: string) => params.get(key) ?? '';
  // FR-4.4 - the search box shows what the URL says: typing waits a moment, then writes the
  // URL; a cleared or changed URL (Clear filters, Back) writes the box.
  const [searchText, setSearchText] = useState(get('search'));
  const urlSearch = get('search');
  useEffect(() => setSearchText(urlSearch), [urlSearch]);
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
    createdFrom: get('createdFrom'),
    createdTo: get('createdTo'),
    source: get('source'),
    sourceApplicationId: get('sourceApplicationId'),
    externalReporterId: get('externalReporterId'),
    mine: get('mine'),
    assignedToMe: get('assignedToMe'),
    deleted: get('deleted'),
    sort,
    direction,
    page,
    perPage,
  });

  const showingDeleted = get('deleted') === 'true';
  /** The board is the default; ?view=table keeps the table (URL param, so it can be shared). Deleted issues stay in the table, which can restore them. */
  const view = showingDeleted ? 'table' : viewOf(params.get('view'));
  /** What every board column shares: the filters, not the sort, page size or status. */
  const boardFilters = query({
    search: get('search'),
    applicationId: get('applicationId'),
    categoryId: get('categoryId'),
    priority: get('priority'),
    assignedTo: get('assignedTo'),
    createdFrom: get('createdFrom'),
    createdTo: get('createdTo'),
    source: get('source'),
    sourceApplicationId: get('sourceApplicationId'),
    externalReporterId: get('externalReporterId'),
    mine: get('mine'),
    assignedToMe: get('assignedToMe'),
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

  // A change of filter, page or sort invalidates whatever was ticked.
  useEffect(() => setSelected([]), [requestQuery]);

  /** FR-8.5 - restore a deleted issue. */
  const restore = useMutation({
    mutationFn: (id: string) => api.post<unknown>(`/issues/${id}/restore`),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['issues'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  const rows = issues.data?.data ?? [];
  const allOnPageSelected = rows.length > 0 && rows.every((row) => selected.includes(row.id));

  const toggleRow = (id: string) =>
    setSelected((current) =>
      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    );

  const toggleAllOnPage = () =>
    setSelected((current) =>
      allOnPageSelected
        ? current.filter((id) => !rows.some((row) => row.id === id))
        : [...new Set([...current, ...rows.map((row) => row.id)])],
    );

  const canBulk = can('issue.bulk') && !showingDeleted;

  const toggleSort = (key: SortKey) => {
    if (sort === key) {
      update({ direction: direction === 'asc' ? 'desc' : 'asc' });
    } else {
      update({
        sort: key,
        direction: ['issue', 'application', 'category', 'source', 'assignee'].includes(key) ? 'asc' : 'desc',
      });
    }
  };

  const activeFilters = [
    'applicationId',
    'categoryId',
    'priority',
    'status',
    'assignedTo',
    'search',
    'source',
    'sourceApplicationId',
    'externalReporterId',
    'createdFrom',
    'createdTo',
    'mine',
    'assignedToMe',
  ].filter((key) => get(key)).length;

  return (
    <Page>
      <PageHeader
        title={showingDeleted ? 'Deleted issues' : 'Issues'}
        subtitle={
          <>
            {issues.data ? `${issues.data.meta.total} matching` : 'Loading…'}
            {showingDeleted && ' · hidden from every other view, and from reports'}
          </>
        }
        actions={
          <>
            {!showingDeleted && (
              <Segmented
                label="View"
                value={view}
                options={[
                  { value: 'table', label: 'Table' },
                  { value: 'board', label: 'Board' },
                ]}
                onChange={(next) => update({ view: next === 'table' ? 'table' : null })}
              />
            )}
            {/* FR-4.5 - admins export the current filtered result set. */}
            {can('issue.export') && (
              <a
                href={`${import.meta.env.VITE_API_URL ?? '/api'}/issues/export${requestQuery}`}
                className={clsx(
                  'inline-flex items-center rounded-full border border-[#E3E8EB] bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:border-slate-300 hover:text-slate-900',
                  focusRing,
                )}
              >
                Export CSV
              </a>
            )}
          </>
        }
      />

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
        {/* FR-8.5 - admins can look at what has been deleted, and put it back. */}
        {can('issue.delete') && (
          <Toggle
            active={showingDeleted}
            onClick={() => update({ deleted: showingDeleted ? null : 'true' })}
          >
            Deleted
          </Toggle>
        )}
        {get('externalReporterId') && (
          <span className="rounded-full bg-violet-50 px-3 py-1.5 text-xs font-medium text-violet-700">
            One reporter's issues
          </span>
        )}
        {activeFilters > 0 && (
          <button
            type="button"
            onClick={() => {
              window.clearTimeout(searchTimer);
              setSearchText('');
              setParams(view === 'table' && !showingDeleted ? new URLSearchParams({ view: 'table' }) : new URLSearchParams(), {
                replace: true,
              });
            }}
            className={clsx(
              'rounded-full px-3.5 py-2 text-sm text-slate-500 transition hover:bg-slate-100 hover:text-slate-900',
              focusRing,
            )}
          >
            Clear filters
          </button>
        )}
      </div>

      {/* FR-2.9 - the outcome of the last bulk change, including what it skipped. */}
      {bulkResult && (
        <Alert
          tone={bulkResult.skipped.length === 0 ? 'success' : 'warning'}
          title={
            bulkResult.skipped.length === 0
              ? `Updated all ${bulkResult.summary.applied} issues`
              : `Updated ${bulkResult.summary.applied} of ${bulkResult.summary.requested}`
          }
        >
          {bulkResult.skipped.length > 0 && (
            <ul className="mt-1 space-y-0.5">
              {bulkResult.skipped.map((row) => (
                <li key={row.id}>
                  <span className="font-mono text-xs font-semibold">
                    {row.issueNumber ?? 'Unknown issue'}
                  </span>{' '}
                  — {row.reason}
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={() => setBulkResult(null)}
            className="mt-1 text-xs font-medium underline"
          >
            Dismiss
          </button>
        </Alert>
      )}

      {/* FR-4.1 / FR-4.2 - search and filters. */}
      <Panel>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="lg:col-span-2">
            <span className={fieldLabel}>Search</span>
            <input
              type="search"
              className={inputClass}
              placeholder="Issue number, title, description or comments"
              value={searchText}
              onChange={(event) => {
                const value = event.target.value;
                setSearchText(value);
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
            options={[
              ...Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label })),
              { value: 'done', label: 'Done (resolved or closed)' },
            ]}
          />
          <Select
            label="Assignee"
            value={get('assignedTo')}
            onChange={(value) => update({ assignedTo: value })}
            options={(people.data?.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
          />
          {/* FR-4.2 - filter by where the issue came from. */}
          <Select
            label="Source"
            value={sourceSelectValue(get('source'), get('sourceApplicationId'))}
            onChange={(value) => update(sourceSelectChanges(value))}
            options={[
              { value: 'staff', label: 'Filed by staff' },
              { value: 'embed', label: 'From any app' },
              ...(applications.data?.data ?? [])
                .filter((a) => a.hasModule)
                .map((a) => ({ value: `app:${a.id}`, label: `From ${a.name}` })),
            ]}
          />
          {/* FR-6.1 - the filing dates, both included, in UTC days. */}
          {(['createdFrom', 'createdTo'] as const).map((key) => (
            <label key={key}>
              <span className={fieldLabel}>{key === 'createdFrom' ? 'Created from' : 'Created to'}</span>
              <input
                type="date"
                className={inputClass}
                value={get(key)}
                onChange={(event) => update({ [key]: event.target.value })}
              />
            </label>
          ))}
        </div>
      </Panel>

      {/* The list itself. */}
      {view === 'board' ? (
        <IssueBoard filters={boardFilters} statusFilter={get('status')} />
      ) : (
      <Panel>
        {issues.isLoading ? (
          <Spinner label="Loading issues" />
        ) : !issues.data || issues.data.data.length === 0 ? (
          <EmptyState title="No issues match this view">
            Try clearing a filter, or widening your search.
          </EmptyState>
        ) : (
          <>
            <div className={table.wrap}>
              <table className="w-full min-w-[56rem] text-sm">
                <thead>
                  <tr className={table.head}>
                    {canBulk && (
                      <th className="w-8 pb-2 pr-2 font-semibold">
                        <input
                          type="checkbox"
                          className={clsx('h-4 w-4 rounded border-slate-300', focusRing)}
                          checked={allOnPageSelected}
                          onChange={toggleAllOnPage}
                          aria-label="Select every issue on this page"
                        />
                      </th>
                    )}
                    {COLUMNS.map((column) => (
                      <th key={column.label} className={table.headCell}>
                        {column.key ? (
                          <button
                            type="button"
                            onClick={() => toggleSort(column.key!)}
                            className={clsx('inline-flex items-center gap-1 uppercase tracking-[0.08em] hover:text-slate-900', focusRing)}
                          >
                            {column.label}
                            <span
                              className={clsx(
                                'text-[0.6rem]',
                                sort === column.key ? 'text-[#171717]' : 'text-slate-300',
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
                    {showingDeleted && <th className="pb-2 font-semibold">Restore</th>}
                  </tr>
                </thead>
                <tbody className={table.body}>
                  {issues.data.data.map((issue) => (
                    <tr
                      key={issue.id}
                      className={clsx(
                        table.row,
                        selected.includes(issue.id) && 'bg-slate-50',
                      )}
                    >
                      {canBulk && (
                        <td className="py-3 pr-2 align-top">
                          <input
                            type="checkbox"
                            className={clsx('mt-0.5 h-4 w-4 rounded border-slate-300', focusRing)}
                            checked={selected.includes(issue.id)}
                            onChange={() => toggleRow(issue.id)}
                            aria-label={`Select ${issue.issueNumber}`}
                          />
                        </td>
                      )}
                      <td className={clsx(table.cell, 'whitespace-nowrap')}>
                        <IssueLink id={issue.id} issueNumber={issue.issueNumber} />
                      </td>
                      <td className={clsx(table.cell, 'max-w-sm')}>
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
                      <td className={clsx(table.cell, 'text-slate-600')}>
                        {issue.application.name}
                      </td>
                      {/* FR-4.2 - staff-filed, or from inside a registered app. */}
                      <td className={clsx(table.cell, 'whitespace-nowrap')}>
                        {issue.source === 'embed' ? (
                          <span className="inline-flex items-center rounded-full bg-violet-50 px-2.5 py-0.5 text-xs font-semibold text-violet-700 ring-1 ring-inset ring-violet-200">
                            In-app
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">Staff</span>
                        )}
                      </td>
                      <td className={clsx(table.cell, 'text-slate-600')}>
                        {issue.category?.name ?? <span className="text-slate-400">—</span>}
                      </td>
                      <td className={table.cell}>
                        <PriorityBadge priority={issue.priority} />
                      </td>
                      <td className={table.cell}>
                        <StatusBadge status={issue.status} />
                      </td>
                      <td className={clsx(table.cell, 'text-slate-600')}>
                        {issue.assignee?.name ?? <span className="text-amber-700">Unassigned</span>}
                      </td>
                      <td className="whitespace-nowrap py-3 align-top text-xs text-slate-500">
                        {formatDistanceToNow(new Date(issue.createdAt), { addSuffix: true })}
                      </td>
                      {showingDeleted && (
                        <td className="py-3 align-top">
                          <Button
                            size="sm"
                            onClick={() => restore.mutate(issue.id)}
                            disabled={restore.isPending}
                          >
                            Restore
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* FR-4.4 - pagination with a configurable page size. */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#E3E8EB] pt-4">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span>Rows per page</span>
                <select
                  className={clsx('rounded-full border border-[#E3E8EB] bg-white px-2.5 py-1 text-xs', focusRing)}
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
      </Panel>
      )}

      {/* FR-2.9 - appears only once something is ticked. */}
      {view === 'table' && canBulk && selected.length > 0 && (
        <BulkTriageBar
          selected={selected}
          onClear={() => setSelected([])}
          onKeep={setSelected}
          onResult={setBulkResult}
        />
      )}
    </Page>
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
    <Pill onClick={onClick} aria-pressed={active} active={active}>
      {children}
    </Pill>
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
      <span className={fieldLabel}>{label}</span>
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
