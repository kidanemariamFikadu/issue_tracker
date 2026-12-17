import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import {
  Alert,
  Button,
  PriorityBadge,
  Spinner,
  StatusBadge,
  inputClass,
} from '../components/ui';
import { Page, Panel, focusRing } from '../components/design';
import { AttachmentList } from '../components/AttachmentList';
import { CommentThread } from '../components/CommentThread';
import { IssueEditForm } from '../components/IssueEditForm';
import { IssueHistory } from '../components/IssueHistory';
import { LinkedIncidentsPanel } from '../components/incidents/LinkedIncidentsPanel';
import { TriagePanel } from '../components/TriagePanel';
import type { Issue, IssueStatus } from '../lib/types';
import { STATUS_LABELS } from '../lib/types';
import type { Comment } from '../lib/types';
import { buildGallery } from '../lib/attachment-gallery';
import { closeReasonLabel, reporterIssuesLink } from '../lib/issue-list-filters';

const PLATFORM_LABELS = { web: 'Web', android: 'Android', ios: 'iOS' } as const;

/** FR-3.3 - the full record, its attachments, the comment thread and the history. */
export function IssueDetailPage() {
  const { id = '' } = useParams();
  const { can, session } = useAuth();
  /** FR-1.5 - the edit screen is ?edit=1, so it can be linked to and closed by going back. */
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  /** Set when an issue filed from an incident could not be linked back to it (FR-13.11). */
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  const [actionError, setActionError] = useState<string | null>(null);

  const issueQuery = useQuery({
    queryKey: ['issues', id],
    queryFn: () => api.get<Issue>(`/issues/${id}`),
  });

  // FR-1.7 - the viewer steps through every file of the issue, comment files included.
  // Same query (and cache) as the thread itself.
  const commentsQuery = useQuery({
    queryKey: ['issues', id, 'comments'],
    queryFn: () => api.get<{ data: Comment[] }>(`/issues/${id}/comments`),
  });
  const gallery = buildGallery(issueQuery.data?.attachments ?? [], commentsQuery.data?.data ?? []);

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['issues'] });
    await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    await queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };

  const onError = (caught: unknown) =>
    setActionError(caught instanceof ApiError ? caught.message : 'That action did not go through.');

  // FR-2.5 - every status move goes through the server's lifecycle check.
  const changeStatus = useMutation({
    mutationFn: (payload: { status: IssueStatus; closeReason?: string }) =>
      api.patch<Issue>(`/issues/${id}/status`, payload),
    onSuccess: async () => {
      setActionError(null);
      await invalidate();
    },
    onError,
  });

  // FR-8.5 - an admin deletes an issue, or puts a deleted one back.
  const remove = useMutation({
    mutationFn: () => api.delete<unknown>(`/issues/${id}`),
    onSuccess: async () => {
      await invalidate();
      navigate('/issues?deleted=true');
    },
    onError,
  });

  const restore = useMutation({
    mutationFn: () => api.post<unknown>(`/issues/${id}/restore`),
    onSuccess: async () => {
      setActionError(null);
      await invalidate();
    },
    onError,
  });

  // FR-3.5 - follow or unfollow.
  const follow = useMutation({
    mutationFn: (next: boolean) =>
      next ? api.put<unknown>(`/issues/${id}/follow`) : api.delete<unknown>(`/issues/${id}/follow`),
    onSuccess: invalidate,
    onError,
  });

  if (issueQuery.isLoading) return <Spinner label="Loading issue" />;

  if (issueQuery.isError) {
    return (
      <Alert tone="error" title="Cannot open this issue">
        {issueQuery.error instanceof ApiError
          ? issueQuery.error.message
          : 'Something went wrong loading it.'}
      </Alert>
    );
  }

  const issue = issueQuery.data!;
  const mayEdit = issue.canEdit && !issue.isDeleted;
  const editing = mayEdit && params.get('edit') === '1';
  const stopEditing = () =>
    setParams(
      (current) => {
        current.delete('edit');
        return current;
      },
      { replace: true },
    );

  return (
    <Page>
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 max-w-3xl">
          <div className="flex items-center gap-2">
            <Link to="/issues" className={`rounded text-sm text-slate-500 hover:underline ${focusRing}`}>
              Issues
            </Link>
            <span className="text-slate-300">/</span>
            <span className="font-mono text-sm font-semibold text-slate-500">
              {issue.issueNumber}
            </span>
          </div>
          <h1 className="mt-2 text-3xl font-bold leading-[1.1] tracking-tight sm:text-[2.25rem]">{issue.issue}</h1>
          <p className="mt-3 text-[15px] text-slate-500">
            {issue.application.name} · reported by{' '}
            {issue.creator?.name ?? issue.externalReporter?.name ?? 'Unknown'}
            {issue.source === 'embed' && ' from inside the app'}{' '}
            <time dateTime={issue.createdAt} title={format(new Date(issue.createdAt), 'PPpp')}>
              {formatDistanceToNow(new Date(issue.createdAt), { addSuffix: true })}
            </time>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge status={issue.status} />
          <PriorityBadge priority={issue.priority} />
          {can('issue.follow') && (
            <Button
              size="sm"
              onClick={() => follow.mutate(!issue.isFollowing)}
              disabled={follow.isPending}
            >
              {issue.isFollowing ? 'Following' : 'Follow'}
            </Button>
          )}
        </div>
      </div>

      {actionError && <Alert tone="error">{actionError}</Alert>}
      {notice && <Alert tone="warning">{notice}</Alert>}

      {/* FR-8.5 - a deleted issue is still readable by an admin, clearly marked. */}
      {issue.isDeleted && (
        <Alert tone="warning" title="This issue is deleted">
          It is hidden from every list, count, search and report. Its number is kept and will
          never be reused.
          <div className="mt-2">
            <Button
              size="sm"
              variant="primary"
              onClick={() => restore.mutate()}
              disabled={restore.isPending}
            >
              {restore.isPending ? 'Restoring…' : 'Restore this issue'}
            </Button>
          </div>
        </Alert>
      )}

      {/* FR-2.6 - a duplicate links to its original, and the original lists its duplicates. */}
      {issue.original && (
        <Alert tone="info" title="Closed as a duplicate">
          This was closed as a duplicate of{' '}
          <Link
            to={`/issues/${issue.original.id}`}
            className="font-mono font-semibold hover:underline"
          >
            {issue.original.issueNumber}
          </Link>{' '}
          — {issue.original.issue}
          {issue.original.isDeleted && ' (deleted)'}
        </Alert>
      )}
      {issue.duplicates.length > 0 && (
        <Alert tone="info" title={`${issue.duplicates.length} duplicate(s) point here`}>
          <ul className="mt-1 space-y-0.5">
            {issue.duplicates.map((duplicate) => (
              <li key={duplicate.id}>
                <Link
                  to={`/issues/${duplicate.id}`}
                  className="font-mono text-xs font-semibold hover:underline"
                >
                  {duplicate.issueNumber}
                </Link>{' '}
                {duplicate.issue}
                {duplicate.isDeleted && <span className="text-slate-500"> (deleted)</span>}
              </li>
            ))}
          </ul>
        </Alert>
      )}

      {/* FR-2.5 - the reporter's reopen window, while it is open to them. */}
      {issue.status === 'resolved' && issue.isCreator && issue.resolvedAt && (
        <Alert tone="success" title="This issue is marked resolved">
          If it is not actually fixed, you can reopen it within {issue.reopenWindowDays} days of
          resolution — until {format(
            new Date(
              new Date(issue.resolvedAt).getTime() + issue.reopenWindowDays * 86_400_000,
            ),
            'd MMM yyyy',
          )}
          . After that it closes automatically.
        </Alert>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        {/* The record and the thread */}
        <div className="space-y-5 lg:col-span-2">
          {editing ? (
            <IssueEditForm key={issue.id} issue={issue} onDone={stopEditing} />
          ) : (
          <Panel title="Details">
            <dl className="space-y-4 text-sm">
              <div>
                <dt className="font-semibold">What happened</dt>
                <dd className="mt-1 whitespace-pre-wrap text-slate-700">{issue.description}</dd>
              </div>
              <div>
                <dt className="font-semibold">Steps to reproduce</dt>
                <dd className="mt-1 whitespace-pre-wrap text-slate-700">
                  {issue.stepsToReproduce}
                </dd>
              </div>
              <div>
                <dt className="font-semibold">Expected and actual result</dt>
                <dd className="mt-1 whitespace-pre-wrap text-slate-700">{issue.expectedActual}</dd>
              </div>
            </dl>
          </Panel>
          )}

          {/* FR-12.6 / FR-12.11 - what the app sent, and who reported it. */}
          {issue.source === 'embed' && (
            <Panel title="Reported from the app">
              <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                <Detail
                  label="Reporter"
                  value={
                    // FR-4.2 - developers and admins can open this reporter's whole history.
                    issue.externalReporter && can('issue.view.all') ? (
                      <Link
                        to={reporterIssuesLink(issue.externalReporter.id)}
                        className={`rounded text-secondary underline ${focusRing}`}
                      >
                        {issue.externalReporter.name}
                      </Link>
                    ) : (
                      (issue.externalReporter?.name ?? 'Unknown')
                    )
                  }
                />
                {issue.externalReporter?.externalUserId && (
                  <Detail
                    label="User ID in the app"
                    value={
                      <code className="font-mono text-xs">
                        {issue.externalReporter.externalUserId}
                      </code>
                    }
                  />
                )}
                {/* Only developers and admins receive these fields at all. */}
                {issue.externalReporter?.email && (
                  <Detail label="Email" value={issue.externalReporter.email} />
                )}
                {issue.externalReporter?.phone && (
                  <Detail label="Phone" value={issue.externalReporter.phone} />
                )}
                {issue.clientContext?.appVersion && (
                  <Detail label="App version" value={issue.clientContext.appVersion} />
                )}
                {issue.clientContext?.platform && (
                  <Detail label="Platform" value={PLATFORM_LABELS[issue.clientContext.platform]} />
                )}
                {issue.clientContext?.osVersion && (
                  <Detail label="Operating system version" value={issue.clientContext.osVersion} />
                )}
                {issue.clientContext?.deviceModel && (
                  <Detail label="Device" value={issue.clientContext.deviceModel} />
                )}
                {issue.clientContext?.screen && (
                  <Detail
                    label="Screen"
                    value={<code className="font-mono text-xs">{issue.clientContext.screen}</code>}
                  />
                )}
                {issue.clientContext?.language && (
                  <Detail label="Language" value={issue.clientContext.language} />
                )}
              </dl>
              <p className="mt-3 text-xs text-slate-500">
                The app sent this automatically. The reporter cannot edit it.
              </p>
            </Panel>
          )}

          {!editing && issue.attachments.length > 0 && (
            <Panel title={`Attachments (${issue.attachments.length})`}>
              <AttachmentList attachments={issue.attachments} gallery={gallery} />
            </Panel>
          )}

          <Panel title="Comments">
            <CommentThread
              issueId={issue.id}
              isModuleFiled={issue.source === 'embed'}
              gallery={gallery}
            />
          </Panel>

          {/* NFR-5 - the change history. */}
          <Panel title="History">
            <IssueHistory issueId={issue.id} />
          </Panel>
        </div>

        {/* Triage, assignment and the status actions */}
        <div className="space-y-5">
          <Panel title="Status">
            <div className="space-y-3">
              <dl className="space-y-2 text-sm">
                <Row label="Status" value={<StatusBadge status={issue.status} />} />
                <Row label="Priority" value={<PriorityBadge priority={issue.priority} />} />
                <Row label="Assignee" value={issue.assignee?.name ?? 'Unassigned'} />
                <Row label="Category" value={issue.category?.name ?? 'Not set'} />
                {issue.resolvedAt && (
                  <Row
                    label="Resolved"
                    value={`${format(new Date(issue.resolvedAt), 'd MMM yyyy')}${
                      issue.resolver ? ` by ${issue.resolver.name}` : ''
                    }`}
                  />
                )}
                {issue.status === 'closed' && closeReasonLabel(issue.closeReason) && (
                  <Row label="Close reason" value={closeReasonLabel(issue.closeReason)} />
                )}
                {issue.agent && (
                  <Row
                    label="Lersha agent"
                    value={
                      <>
                        {[issue.agent.firstName, issue.agent.middleName, issue.agent.lastName]
                          .filter(Boolean)
                          .join(' ')}
                        {issue.agent.phone && (
                          <span className="block text-xs text-slate-500">{issue.agent.phone}</span>
                        )}
                      </>
                    }
                  />
                )}
              </dl>

              {/* FR-2.5 - only the transitions the server says this viewer may make. */}
              {issue.availableTransitions.length > 0 && (
                <div className="space-y-2 border-t border-[#E3E8EB] pt-3">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                    Move this issue
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {issue.availableTransitions.map((status) => (
                      <StatusAction
                        key={status}
                        status={status}
                        current={issue.status}
                        pending={changeStatus.isPending}
                        onSubmit={(closeReason) =>
                          changeStatus.mutate({ status, ...(closeReason ? { closeReason } : {}) })
                        }
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </Panel>

          {/* FR-2.1, FR-2.2, FR-2.6 - developer and admin controls. */}
          {(can('issue.triage') || can('issue.assign')) && !issue.isDeleted && (
            <TriagePanel key={issue.application.id} issue={issue} onError={setActionError} />
          )}

          {/* FR-13.11 - only the incidents this viewer can see; nothing otherwise. */}
          <LinkedIncidentsPanel issueId={issue.id} />

          {/* FR-8.5 - deletion is an admin action, and reversible. */}
          {can('issue.delete') && !issue.isDeleted && (
            <Panel title="Delete this issue">
              <p className="text-sm text-slate-600">
                It disappears from lists, counts, search and reports, and the deletion is
                recorded in the history. An administrator can restore it afterwards, and its
                number is never reused.
              </p>
              <Button
                variant="danger"
                size="sm"
                className="mt-3"
                disabled={remove.isPending}
                onClick={() => {
                  if (
                    window.confirm(
                      `Delete ${issue.issueNumber}? It can be restored from the Deleted view.`,
                    )
                  ) {
                    remove.mutate();
                  }
                }}
              >
                {remove.isPending ? 'Deleting…' : 'Delete issue'}
              </Button>
            </Panel>
          )}

          {/* FR-1.5 - the reporter can edit their own issue while it is open. */}
          {mayEdit &&
            !editing &&
            session && (
              <Panel title="Your report">
                <p className="text-sm text-slate-600">
                  You reported this, so you can still correct the details or add files while it is{' '}
                  {STATUS_LABELS[issue.status].toLowerCase()}.
                </p>
                <Link
                  to={`/issues/${issue.id}?edit=1`}
                  className={`mt-3 inline-flex items-center rounded-full border border-[#E3E8EB] bg-white px-3.5 py-1.5 text-sm font-medium text-slate-700 hover:border-slate-300 hover:text-slate-900 ${focusRing}`}
                >
                  Edit this issue
                </Link>
              </Panel>
            )}
        </div>
      </div>
    </Page>
  );
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-0.5 font-semibold">{value}</dd>
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right font-semibold">{value}</dd>
    </div>
  );
}

/**
 * A single transition button. Closing from Open or In Progress asks why, since
 * FR-2.5 distinguishes "duplicate or not a bug" from an ordinary close.
 */
function StatusAction({
  status,
  current,
  pending,
  onSubmit,
}: {
  status: IssueStatus;
  current: IssueStatus;
  pending: boolean;
  onSubmit: (closeReason?: string) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('not_a_bug');

  const needsReason = status === 'closed' && current !== 'resolved';
  const label =
    status === 'in_progress'
      ? 'Start work'
      : status === 'resolved'
        ? 'Mark resolved'
        : status === 'closed'
          ? 'Close'
          : current === 'resolved'
            ? 'Reopen'
            : 'Move to Open';

  if (needsReason && asking) {
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(reason);
          setAsking(false);
        }}
        className="w-full space-y-2 rounded-xl border border-[#E3E8EB] bg-slate-50 p-3"
      >
        <label className="block text-xs font-medium text-slate-600">
          Why is this being closed?
          <select
            className={`${inputClass} mt-1`}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          >
            <option value="not_a_bug">Not a bug</option>
            <option value="other">Other</option>
          </select>
          <span className="mt-1 block font-normal">
            For a duplicate, use “Close as duplicate” under Triage, which links the original.
          </span>
        </label>
        <div className="flex gap-2">
          <Button type="submit" size="sm" variant="primary" disabled={pending}>
            Close issue
          </Button>
          <Button type="button" size="sm" onClick={() => setAsking(false)}>
            Cancel
          </Button>
        </div>
      </form>
    );
  }

  return (
    <Button
      size="sm"
      variant={status === 'resolved' ? 'primary' : 'secondary'}
      disabled={pending}
      onClick={() => (needsReason ? setAsking(true) : onSubmit())}
    >
      {label}
    </Button>
  );
}
