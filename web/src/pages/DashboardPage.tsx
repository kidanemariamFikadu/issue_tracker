import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import { api } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import {
  Card,
  EmptyState,
  IssueLink,
  PriorityBadge,
  Spinner,
  StatusBadge,
} from '../components/ui';
import type { IssueListItem, IssueStatus } from '../lib/types';
import { STATUS_LABELS } from '../lib/types';

type Dashboard = {
  window: { days: number; since: string };
  createdLastSevenDays: number;
  byStatus: Record<IssueStatus, number>;
  recent: IssueListItem[];
};

/** FR-6.1 / FR-6.2 - the landing dashboard. */
export function DashboardPage() {
  const { session } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.get<Dashboard>('/dashboard'),
  });

  if (isLoading) return <Spinner label="Loading your dashboard" />;
  if (!data) return null;

  const statuses: IssueStatus[] = ['open', 'in_progress', 'resolved', 'closed'];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">
          Good to see you, {session!.user.name.split(' ')[0]}
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Issues created in the last {data.window.days} days, since{' '}
          {format(new Date(data.window.since), 'd MMM yyyy')}.
        </p>
      </div>

      {/* FR-6.1 - the total, and counts by current status. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Link
          to="/issues"
          className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm transition hover:border-brand-300"
        >
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Created
          </p>
          <p className="mt-1 text-2xl font-semibold text-slate-900">
            {data.createdLastSevenDays}
          </p>
          <p className="text-xs text-slate-400">last 7 days</p>
        </Link>

        {statuses.map((status) => (
          <Link
            key={status}
            to={`/issues?status=${status}`}
            className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm transition hover:border-brand-300"
          >
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
              {STATUS_LABELS[status]}
            </p>
            <p className="mt-1 text-2xl font-semibold text-slate-900">{data.byStatus[status]}</p>
            <p className="text-xs text-slate-400">of those issues</p>
          </Link>
        ))}
      </div>

      {/* FR-6.2 - the 5 most recently created issues, with category, reporter and assignee. */}
      <Card
        title="Most recent issues"
        action={
          <Link to="/issues" className="text-xs font-medium text-brand-700 hover:underline">
            See all issues
          </Link>
        }
        className="overflow-hidden"
      >
        {data.recent.length === 0 ? (
          <EmptyState title="No issues yet">
            When someone files an issue it will show up here.
          </EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="w-full min-w-[46rem] text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="pb-2 pr-3 font-medium">Issue</th>
                  <th className="pb-2 pr-3 font-medium">Title</th>
                  <th className="pb-2 pr-3 font-medium">Category</th>
                  <th className="pb-2 pr-3 font-medium">Reporter</th>
                  <th className="pb-2 pr-3 font-medium">Assignee</th>
                  <th className="pb-2 pr-3 font-medium">Status</th>
                  <th className="pb-2 font-medium">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recent.map((issue) => (
                  <tr key={issue.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 align-top">
                      <IssueLink id={issue.id} issueNumber={issue.issueNumber} />
                    </td>
                    <td className="py-2.5 pr-3 align-top">
                      <Link to={`/issues/${issue.id}`} className="hover:underline">
                        {issue.issue}
                      </Link>
                      <span className="mt-0.5 block text-xs text-slate-400">
                        {issue.application.name}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 align-top text-slate-600">
                      {issue.category?.name ?? <span className="text-slate-400">—</span>}
                    </td>
                    <td className="py-2.5 pr-3 align-top text-slate-600">
                      {/* FR-12.5 - a module-filed issue has an external reporter, not staff. */}
                      {issue.creator?.name ?? issue.externalReporter?.name ?? 'Unknown'}
                      {issue.source === 'embed' && (
                        <span className="block text-xs text-violet-700">in-app</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 align-top text-slate-600">
                      {issue.assignee?.name ?? (
                        <span className="text-amber-700">Unassigned</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 align-top">
                      <div className="flex flex-wrap items-center gap-1">
                        <StatusBadge status={issue.status} />
                        <PriorityBadge priority={issue.priority} />
                      </div>
                    </td>
                    <td className="py-2.5 align-top text-xs text-slate-500">
                      {formatDistanceToNow(new Date(issue.createdAt), { addSuffix: true })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
