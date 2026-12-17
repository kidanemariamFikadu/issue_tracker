import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { api, ApiError } from '../lib/api';
import {
  BOARD_COLUMNS,
  BOARD_PAGE_SIZE,
  boardNextPage,
  canDrop,
  mergeBoardPages,
  needsCloseReason,
  visibleColumns,
} from '../lib/board';
import type { IssueListItem, IssueStatus, Paginated } from '../lib/types';
import { STATUS_LABELS } from '../lib/types';
import { Alert, Button, EmptyState, IssueLink, PriorityBadge, Spinner, inputClass } from './ui';
import { focusRing } from './design';

type Move = { issue: IssueListItem; to: IssueStatus };

/**
 * The board view of the issue list. One column per status, filled by the same
 * GET /issues the table uses (so visibility and soft-delete filtering are the
 * server's). A drop is only offered where the server listed the move in
 * `availableTransitions`; PATCH /issues/:id/status re-checks it (FR-2.5).
 */
export function IssueBoard({ filters, statusFilter }: { filters: string; statusFilter: string }) {
  const queryClient = useQueryClient();
  const [dragging, setDragging] = useState<IssueListItem | null>(null);
  const [pending, setPending] = useState<Move | null>(null);
  const [reason, setReason] = useState('not_a_bug');
  const [error, setError] = useState<string | null>(null);

  const move = useMutation({
    mutationFn: (p: { id: string; status: IssueStatus; closeReason?: string }) =>
      api.patch(`/issues/${p.id}/status`, { status: p.status, closeReason: p.closeReason }),
    onSuccess: async () => {
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['issues'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      await queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (caught) =>
      setError(caught instanceof ApiError ? caught.message : 'That move did not go through.'),
  });

  const request = (issue: IssueListItem, to: IssueStatus) => {
    if (!canDrop(issue.status, to, issue.availableTransitions)) return;
    if (needsCloseReason(issue.status, to)) {
      setPending({ issue, to });
      return;
    }
    move.mutate({ id: issue.id, status: to });
  };

  const columns = visibleColumns(statusFilter);

  return (
    <div className="space-y-3">
      {error && (
        <Alert tone="error" title="Could not move that issue">
          {error}
        </Alert>
      )}
      {pending && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            move.mutate({ id: pending.issue.id, status: 'closed', closeReason: reason });
            setPending(null);
          }}
          className="flex flex-wrap items-end gap-2 rounded-xl border border-[#E3E8EB] bg-slate-50 p-3"
        >
          <label className="text-xs font-medium text-slate-600">
            Why is {pending.issue.issueNumber} being closed?
            <select
              className={`${inputClass} mt-1`}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            >
              <option value="not_a_bug">Not a bug</option>
              <option value="other">Other</option>
            </select>
          </label>
          <span className="basis-full text-xs text-slate-500">
            For a duplicate, open the issue and use “Close as duplicate”.
          </span>
          <Button type="submit" size="sm" variant="primary" disabled={move.isPending}>
            Close issue
          </Button>
          <Button type="button" size="sm" onClick={() => setPending(null)}>
            Cancel
          </Button>
        </form>
      )}
      <div
        className={clsx(
          'grid gap-3',
          columns.length === BOARD_COLUMNS.length
            ? 'grid-cols-1 md:grid-cols-2 xl:grid-cols-4'
            : columns.length > 1
              ? 'grid-cols-1 md:grid-cols-2'
              : 'grid-cols-1',
        )}
      >
        {columns.map((status) => (
          <Column
            key={status}
            status={status}
            filters={filters}
            dragging={dragging}
            onDragStart={setDragging}
            onDragEnd={() => setDragging(null)}
            onMove={request}
          />
        ))}
      </div>
    </div>
  );
}

function Column({
  status,
  filters,
  dragging,
  onDragStart,
  onDragEnd,
  onMove,
}: {
  status: IssueStatus;
  filters: string;
  dragging: IssueListItem | null;
  onDragStart: (issue: IssueListItem) => void;
  onDragEnd: () => void;
  onMove: (issue: IssueListItem, to: IssueStatus) => void;
}) {
  const [over, setOver] = useState(false);
  const separator = filters.includes('?') ? '&' : '?';
  // FR-4.6 - a column pages through the server's results a page at a time (the
  // server caps perPage at 100, so a bigger page is not the answer).
  const path = `/issues${filters}${separator}status=${status}&sort=updatedAt&direction=desc&perPage=${BOARD_PAGE_SIZE}`;
  const issues = useInfiniteQuery({
    queryKey: ['issues', 'board', status, filters],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.get<Paginated<IssueListItem>>(`${path}&page=${pageParam}`),
    getNextPageParam: (last) => boardNextPage(last.meta),
  });

  const accepts = dragging ? canDrop(dragging.status, status, dragging.availableTransitions) : false;
  const rows = mergeBoardPages(issues.data?.pages ?? []);
  const total = issues.data?.pages[0]?.meta.total ?? 0;

  return (
    <section
      aria-label={`${STATUS_LABELS[status]} issues`}
      onDragOver={(event) => {
        if (!accepts) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        if (dragging) onMove(dragging, status);
      }}
      className={clsx(
        'flex min-h-[12rem] flex-col rounded-2xl border bg-slate-50 p-2 transition',
        accepts ? 'border-dashed border-secondary' : 'border-[#E3E8EB]',
        over && 'bg-secondary-soft',
        dragging && !accepts && dragging.status !== status && 'opacity-60',
      )}
    >
      <h2 className="flex items-center justify-between px-2 py-1.5 text-sm font-semibold text-[#171717]">
        {STATUS_LABELS[status]}
        <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-slate-500">
          {issues.data ? total : '…'}
        </span>
      </h2>
      <div className="flex-1 space-y-2">
        {issues.isLoading ? (
          <Spinner />
        ) : issues.isError ? (
          <p className="px-2 py-3 text-sm text-red-700">Could not load this column.</p>
        ) : rows.length === 0 ? (
          <EmptyState title="Nothing here" />
        ) : (
          rows.map((issue) => (
            <Card
              key={issue.id}
              issue={issue}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
            />
          ))
        )}
      </div>
      {issues.hasNextPage && (
        <button
          type="button"
          onClick={() => void issues.fetchNextPage()}
          disabled={issues.isFetchingNextPage}
          className={clsx('mt-2 rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-white', focusRing)}
        >
          {issues.isFetchingNextPage
            ? 'Loading…'
            : `Show more (${Math.max(total - rows.length, 0)} left)`}
        </button>
      )}
    </section>
  );
}

function Card({
  issue,
  onDragStart,
  onDragEnd,
}: {
  issue: IssueListItem;
  onDragStart: (issue: IssueListItem) => void;
  onDragEnd: () => void;
}) {
  const targets = issue.availableTransitions;
  return (
    <article
      draggable={targets.length > 0}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', issue.issueNumber);
        onDragStart(issue);
      }}
      onDragEnd={onDragEnd}
      className={clsx(
        'rounded-xl border border-[#E3E8EB] bg-white p-3 shadow-sm',
        targets.length > 0 && 'cursor-grab active:cursor-grabbing',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <IssueLink id={issue.id} issueNumber={issue.issueNumber} />
        <PriorityBadge priority={issue.priority} />
      </div>
      <Link
        to={`/issues/${issue.id}`}
        className={clsx('mt-1 block text-sm font-medium text-[#171717] hover:underline', focusRing)}
      >
        {issue.issue}
      </Link>
      <p className="mt-1 text-xs text-slate-500">
        {issue.application.name}
        {issue.source === 'embed' ? ' · In-app' : ''} · {issue.assignee?.name ?? 'Unassigned'}
      </p>
    </article>
  );
}
