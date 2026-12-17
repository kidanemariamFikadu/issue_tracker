import type { AccountNotification, AnyNotification, BackupNotification, Notification } from './types';
import { isIncidentNotification } from './incidents';

/** An event about a user account (administrators only), not about an issue or incident. */
export function isAccountNotification(n: AnyNotification): n is AccountNotification {
  return n.type.startsWith('account.');
}

/** A backup or restore-test event (administrators only). */
export function isBackupNotification(n: AnyNotification): n is BackupNotification {
  return n.type.startsWith('backup.');
}

/** Everything that is not an incident, account or backup event is about an issue. */
export function isIssueNotification(n: AnyNotification): n is Notification {
  return !isIncidentNotification(n) && !isAccountNotification(n) && !isBackupNotification(n);
}

/** Backup events lead to Settings > Backups. */
export const BACKUP_NOTIFICATION_PATH = '/settings/backups';

/** Shown where an issue or incident notification shows its number. */
export const BACKUP_NOTIFICATION_LABEL = 'Backup';

/** One sentence per kind of backup failure. */
export function describeBackup(n: BackupNotification): string {
  switch (n.data.failureKind) {
    case 'restore_test':
      return 'The restore test failed: the newest backup could not be restored and checked.';
    case 'overdue':
      return 'There has been no successful backup for more than 36 hours.';
    default:
      return 'The nightly backup failed.';
  }
}

/** The second line of a backup notification: what went wrong, as the server recorded it. */
export function backupSummary(n: BackupNotification): string {
  return n.data.summary;
}

/** Account events lead to the Users screen, where the account is listed. */
export const ACCOUNT_NOTIFICATION_PATH = '/settings/users';

/** Shown where an issue or incident notification shows its number. */
export const ACCOUNT_NOTIFICATION_LABEL = 'Account';

/** One sentence per account event, to follow the label. */
export function describeAccount(n: AccountNotification): string {
  const { accountName, actorName } = n.data;
  switch (n.type) {
    case 'account.recovered':
      return `${accountName} had their sign-in reset by ${actorName}: every second factor was removed and they were signed out everywhere. They must set a new password and enrol two-factor again.`;
    default:
      return `${accountName} changed.`;
  }
}

/** The second line of an account notification. */
export function accountSummary(n: AccountNotification): string {
  return `${n.data.accountName} <${n.data.accountEmail}>`;
}
