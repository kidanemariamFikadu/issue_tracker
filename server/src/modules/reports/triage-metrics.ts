import { pastWorkingDayDeadline } from '../../domain/holidays.js';

/**
 * G3 / FR-7.3 - the share of new issues that got both a priority and an assignee
 * within one working day, rebuilt from the change history. Pure.
 */

export type TriageEvent = { at: Date; field: string; from: string | null; to: string | null };

export type TriageHistory = {
  createdAt: Date;
  /** The values the issue has now. */
  priority: string;
  assignedTo: string | null;
  /** Priority and assignee changes, oldest first. */
  events: TriageEvent[];
};

const hasPriority = (value: string | null) => value !== null && value !== 'not_set';

/** The first moment the issue had both a priority and an assignee; null if it never did. */
export function triagedAt(issue: TriageHistory): Date | null {
  // At creation a field had what its first change moved away from, and with no
  // recorded change, what it has now.
  const initial = (field: string, current: string | null) => {
    const first = issue.events.find((e) => e.field === field);
    return first ? first.from : current;
  };
  let priority = initial('priority', issue.priority);
  let assignee = initial('assignee', issue.assignedTo);
  if (hasPriority(priority) && assignee !== null) return issue.createdAt;

  for (const event of issue.events) {
    if (event.field === 'priority') priority = event.to;
    else if (event.field === 'assignee') assignee = event.to;
    if (hasPriority(priority) && assignee !== null) return event.at;
  }
  return null;
}

export type TriagedShare = {
  within: number;
  late: number;
  /** Not yet triaged and not yet overdue: in neither figure above, nor the share. */
  pending: number;
  pct: number | null;
};

/**
 * "Within one working day" is the rule of the overdue list beside it: late once
 * a whole working day has passed after the day of filing (Q26,
 * `pastWorkingDayDeadline`).
 */
export function triagedShare(issues: TriageHistory[], now: Date): TriagedShare {
  let within = 0;
  let late = 0;
  let pending = 0;
  for (const issue of issues) {
    const done = triagedAt(issue);
    if (pastWorkingDayDeadline(issue.createdAt, done ?? now, 1)) late += 1;
    else if (done) within += 1;
    else pending += 1;
  }
  const total = within + late;
  return { within, late, pending, pct: total === 0 ? null : Math.round((within / total) * 100) };
}
