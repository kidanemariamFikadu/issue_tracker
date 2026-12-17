import type { AccountNotification, AnyNotification, Notification } from './types';
import { isIncidentNotification } from './incidents';

/** An event about a user account (administrators only), not about an issue or incident. */
export function isAccountNotification(n: AnyNotification): n is AccountNotification {
  return n.type.startsWith('account.');
}

/** Everything that is neither an incident nor an account event is about an issue. */
export function isIssueNotification(n: AnyNotification): n is Notification {
  return !isIncidentNotification(n) && !isAccountNotification(n);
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
