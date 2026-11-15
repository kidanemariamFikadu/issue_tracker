import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import clsx from 'clsx';
import { api, query } from '../lib/api';
import { Button, Card, EmptyState, Spinner } from '../components/ui';
import { describe } from '../layout/NotificationBell';
import type { Notification, Paginated } from '../lib/types';

/** FR-5.2 - the dedicated page listing the full notification history. */
export function NotificationsPage() {
  const queryClient = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);

  const notifications = useQuery({
    queryKey: ['notifications', 'list', page, unreadOnly],
    queryFn: () =>
      api.get<Paginated<Notification> & { unreadCount: number }>(
        `/notifications${query({ page, perPage: 20, unread: unreadOnly })}`,
      ),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['notifications'] });

  const markRead = useMutation({
    mutationFn: (id: string) => api.patch<void>(`/notifications/${id}/read`),
    onSuccess: invalidate,
  });

  const markAll = useMutation({
    mutationFn: () => api.post<{ marked: number }>('/notifications/read-all'),
    onSuccess: invalidate,
  });

  const items = notifications.data?.data ?? [];
  const unread = notifications.data?.unreadCount ?? 0;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Notifications</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {unread > 0 ? `${unread} unread` : 'You are all caught up.'}
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            onClick={() => {
              setUnreadOnly((v) => !v);
              setPage(1);
            }}
          >
            {unreadOnly ? 'Show all' : 'Unread only'}
          </Button>
          {unread > 0 && (
            <Button
              size="sm"
              variant="primary"
              onClick={() => markAll.mutate()}
              disabled={markAll.isPending}
            >
              Mark all as read
            </Button>
          )}
        </div>
      </div>

      <Card className="overflow-hidden">
        {notifications.isLoading ? (
          <Spinner label="Loading notifications" />
        ) : items.length === 0 ? (
          <EmptyState title={unreadOnly ? 'Nothing unread' : 'No notifications yet'}>
            You will hear about issues you report, are assigned, or follow.
          </EmptyState>
        ) : (
          <>
            <ul className="-mx-4 divide-y divide-slate-100">
              {items.map((notification) => (
                <li
                  key={notification.id}
                  className={clsx(
                    'flex items-start gap-3 px-4 py-3',
                    !notification.readAt && 'bg-brand-50/40',
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-slate-800">
                      <Link
                        to={`/issues/${notification.data.issueId}`}
                        className="font-mono text-xs font-semibold text-brand-700 hover:underline"
                        onClick={() => {
                          if (!notification.readAt) markRead.mutate(notification.id);
                        }}
                      >
                        {notification.data.issueNumber}
                      </Link>{' '}
                      {describe(notification)}
                    </p>
                    <p className="mt-0.5 text-sm text-slate-600">{notification.data.title}</p>
                    {notification.data.excerpt && (
                      <p className="mt-1 border-l-2 border-slate-200 pl-2 text-xs italic text-slate-500">
                        {notification.data.excerpt}
                      </p>
                    )}
                    <p className="mt-1 text-xs text-slate-400">
                      {notification.data.application} ·{' '}
                      <time
                        dateTime={notification.createdAt}
                        title={format(new Date(notification.createdAt), 'PPpp')}
                      >
                        {formatDistanceToNow(new Date(notification.createdAt), {
                          addSuffix: true,
                        })}
                      </time>
                    </p>
                  </div>

                  {!notification.readAt && (
                    <button
                      type="button"
                      onClick={() => markRead.mutate(notification.id)}
                      className="shrink-0 rounded px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100"
                    >
                      Mark read
                    </button>
                  )}
                </li>
              ))}
            </ul>

            <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500">
              <span>
                Page {notifications.data!.meta.page} of {notifications.data!.meta.lastPage}
              </span>
              <div className="flex gap-2">
                <Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  Previous
                </Button>
                <Button
                  size="sm"
                  disabled={page >= notifications.data!.meta.lastPage}
                  onClick={() => setPage(page + 1)}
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
