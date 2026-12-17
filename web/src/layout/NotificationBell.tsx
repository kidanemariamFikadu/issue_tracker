import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import clsx from 'clsx';
import { api } from '../lib/api';
import { C, card, focusRing } from '../components/design';
import type { AnyNotification } from '../lib/types';
import { describeIncident, incidentSummary, isIncidentNotification } from '../lib/incidents';
import {
  ACCOUNT_NOTIFICATION_LABEL,
  BACKUP_NOTIFICATION_LABEL,
  BACKUP_NOTIFICATION_PATH,
  backupSummary,
  describeBackup,
  isBackupNotification,
  ACCOUNT_NOTIFICATION_PATH,
  accountSummary,
  describeAccount,
  isAccountNotification,
} from '../lib/notification-kinds';

/** FR-5.2 - the header shows an unread count and a popup of recent notifications. */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data } = useQuery({
    queryKey: ['notifications', 'summary'],
    queryFn: () =>
      api.get<{ unreadCount: number; recent: AnyNotification[] }>('/notifications/summary'),
    refetchInterval: 60_000,
  });

  const markRead = useMutation({
    mutationFn: (id: string) => api.patch<void>(`/notifications/${id}/read`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const markAll = useMutation({
    mutationFn: () => api.post<{ marked: number }>('/notifications/read-all'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const unread = data?.unreadCount ?? 0;

  const openNotification = (notification: AnyNotification) => {
    setOpen(false);
    if (!notification.readAt) markRead.mutate(notification.id);
    navigate(notificationPath(notification));
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={clsx(
          'relative rounded-full p-2 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900',
          focusRing,
        )}
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
      >
        <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
          <path d="M10 2a6 6 0 0 0-6 6v3.586l-.707.707A1 1 0 0 0 4 14h12a1 1 0 0 0 .707-1.707L16 11.586V8a6 6 0 0 0-6-6ZM10 18a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 10 18Z" />
        </svg>
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid min-w-[1.1rem] place-items-center rounded-full bg-red-600 px-1 text-[0.65rem] font-bold leading-4 text-white">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} aria-hidden />
          <div
            className={clsx(card, 'absolute right-0 z-20 mt-2 w-80 overflow-hidden shadow-sm sm:w-96')}
          >
            <header className="flex items-center justify-between border-b border-[#E3E8EB] px-4 py-3">
              <h3 className="text-sm font-bold tracking-tight text-[#171717]">Notifications</h3>
              {unread > 0 && (
                <button
                  type="button"
                  onClick={() => markAll.mutate()}
                  disabled={markAll.isPending}
                  className={clsx(
                    'rounded text-xs font-medium hover:underline disabled:opacity-50',
                    focusRing,
                  )}
                  style={{ color: C.indigo }}
                >
                  Mark all as read
                </button>
              )}
            </header>

            <ul className="max-h-80 divide-y divide-[#E3E8EB] overflow-y-auto">
              {(data?.recent ?? []).length === 0 && (
                <li className="px-4 py-6 text-center text-sm text-slate-500">Nothing here yet.</li>
              )}
              {(data?.recent ?? []).map((notification) => (
                <li key={notification.id}>
                  <button
                    type="button"
                    onClick={() => openNotification(notification)}
                    className={clsx(
                      'block w-full px-4 py-3 text-left transition hover:bg-slate-50/70',
                      focusRing,
                      !notification.readAt && 'bg-secondary-soft',
                    )}
                  >
                    <p className="text-sm text-slate-800">
                      <span className="font-mono text-xs font-semibold" style={{ color: C.indigo }}>
                        {notificationNumber(notification)}
                      </span>{' '}
                      {describe(notification)}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-slate-500">
                      {notificationSummary(notification)}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {formatDistanceToNow(new Date(notification.createdAt), { addSuffix: true })}
                    </p>
                  </button>
                </li>
              ))}
            </ul>

            <footer className="border-t border-[#E3E8EB] px-4 py-2.5 text-center">
              <Link
                to="/notifications"
                onClick={() => setOpen(false)}
                className={clsx('rounded text-xs font-medium hover:underline', focusRing)}
                style={{ color: C.indigo }}
              >
                See all notifications
              </Link>
            </footer>
          </div>
        </>
      )}
    </div>
  );
}

/** Where a notification leads, and the number it is known by. */
export const notificationPath = (notification: AnyNotification) =>
  isIncidentNotification(notification)
    ? `/incidents/${notification.data.incidentId}`
    : isAccountNotification(notification)
      ? ACCOUNT_NOTIFICATION_PATH
      : isBackupNotification(notification)
        ? BACKUP_NOTIFICATION_PATH
        : `/issues/${notification.data.issueId}`;

export const notificationNumber = (notification: AnyNotification) =>
  isIncidentNotification(notification)
    ? notification.data.incidentNumber
    : isAccountNotification(notification)
      ? ACCOUNT_NOTIFICATION_LABEL
      : isBackupNotification(notification)
        ? BACKUP_NOTIFICATION_LABEL
        : notification.data.issueNumber;

/** The second line: the issue title, the incident's class and severity, or the account. */
export const notificationSummary = (notification: AnyNotification) =>
  isIncidentNotification(notification)
    ? incidentSummary(notification)
    : isAccountNotification(notification)
      ? accountSummary(notification)
      : isBackupNotification(notification)
        ? backupSummary(notification)
        : notification.data.title;

/** One sentence per event type from FR-5.1, FR-13.14 for incidents, and account events. */
export function describe(notification: AnyNotification): string {
  if (isIncidentNotification(notification)) return describeIncident(notification);
  if (isAccountNotification(notification)) return describeAccount(notification);
  if (isBackupNotification(notification)) return describeBackup(notification);
  const who = notification.data.actorName;
  switch (notification.type) {
    case 'issue.created':
      return `was reported by ${who}.`;
    case 'issue.assigned':
      return `was assigned by ${who}.`;
    case 'issue.updated':
      return notification.data.duplicateOf
        ? `was closed by ${who} as a duplicate of ${notification.data.duplicateOf}.`
        : `was updated by ${who}.`;
    case 'comment.added':
      return `has a new comment from ${who}.`;
    case 'issue.resolved':
      return `was resolved by ${who}.`;
    case 'issue.reopened':
      return `was reopened by ${who}.`;
    default:
      return `changed.`;
  }
}
