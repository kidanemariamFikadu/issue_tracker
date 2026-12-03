import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import clsx from 'clsx';
import { api, query } from '../lib/api';
import { Button, EmptyState, Spinner } from '../components/ui';
import { C, Page, PageHeader, Panel, Pill, focusRing } from '../components/design';
import { describe, notificationNumber, notificationPath } from '../layout/NotificationBell';
import { incidentSummary, isIncidentNotification } from '../lib/incidents';
import type { AnyNotification, Paginated } from '../lib/types';

/** FR-5.2 - the dedicated page listing the full notification history. */
export function NotificationsPage() {
  const queryClient = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);

  const notifications = useQuery({
    queryKey: ['notifications', 'list', page, unreadOnly],
    queryFn: () =>
      api.get<Paginated<AnyNotification> & { unreadCount: number }>(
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
    <Page>
      <PageHeader
        title="Notifications"
        subtitle={unread > 0 ? `${unread} unread` : 'You are all caught up.'}
        actions={
          <>
            <Pill
              active={unreadOnly}
              onClick={() => {
                setUnreadOnly((v) => !v);
                setPage(1);
              }}
            >
              {unreadOnly ? 'Show all' : 'Unread only'}
            </Pill>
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
          </>
        }
      />

      <Panel>
        {notifications.isLoading ? (
          <Spinner label="Loading notifications" />
        ) : items.length === 0 ? (
          <EmptyState title={unreadOnly ? 'Nothing unread' : 'No notifications yet'}>
            You will hear about issues you report, are assigned, or follow, and incidents you are
            involved in.
          </EmptyState>
        ) : (
          <>
            <ul className="-mx-5 divide-y divide-[#E3E8EB]">
              {items.map((notification) => (
                <li
                  key={notification.id}
                  className={clsx(
                    'flex items-start gap-3 px-5 py-3.5 transition hover:bg-slate-50/70',
                    !notification.readAt && 'bg-secondary-soft',
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-slate-800">
                      <Link
                        to={notificationPath(notification)}
                        className={clsx(
                          'rounded font-mono text-xs font-semibold hover:underline',
                          focusRing,
                        )}
                        style={{ color: C.indigo }}
                        onClick={() => {
                          if (!notification.readAt) markRead.mutate(notification.id);
                        }}
                      >
                        {notificationNumber(notification)}
                      </Link>{' '}
                      {describe(notification)}
                    </p>
                    <p className="mt-0.5 text-sm text-slate-600">
                      {isIncidentNotification(notification)
                        ? incidentSummary(notification)
                        : notification.data.title}
                    </p>
                    {!isIncidentNotification(notification) && notification.data.excerpt && (
                      <p className="mt-1 border-l-2 border-[#E3E8EB] pl-2 text-xs italic text-slate-500">
                        {notification.data.excerpt}
                      </p>
                    )}
                    <p className="mt-1 text-xs text-slate-400">
                      {!isIncidentNotification(notification) &&
                        `${notification.data.application} · `}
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
                      className={clsx(
                        'shrink-0 rounded-full border border-[#E3E8EB] bg-white px-3 py-1 text-xs font-medium text-slate-600 transition hover:border-slate-300 hover:text-slate-900',
                        focusRing,
                      )}
                    >
                      Mark read
                    </button>
                  )}
                </li>
              ))}
            </ul>

            <div className="mt-4 flex items-center justify-between border-t border-[#E3E8EB] pt-3 text-xs text-slate-500">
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
      </Panel>
    </Page>
  );
}
