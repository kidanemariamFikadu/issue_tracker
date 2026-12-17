import { pastWorkingDayDeadline } from '../../domain/holidays.js';
import type { Bucket } from '../dashboard/summary.js';

/**
 * FR-7.4 .. FR-7.6 - the arithmetic behind the response, reopen and backlog
 * reports. Pure, so the rules are unit-tested without a database.
 */

/** Linear-interpolated percentile, the same as PostgreSQL's percentile_cont. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (sorted.length - 1) * p;
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  if (lower === upper) return sorted[lower]!;
  return sorted[lower]! + (sorted[upper]! - sorted[lower]!) * (rank - lower);
}

export type Timing = {
  /** Issues that reached the milestone. */
  reached: number;
  /** Issues still waiting for it. */
  pending: number;
  medianHours: number | null;
  p90Hours: number | null;
};

export function summariseTiming(hours: number[], pending: number): Timing {
  return {
    reached: hours.length,
    pending,
    medianHours: percentile(hours, 0.5),
    p90Hours: percentile(hours, 0.9),
  };
}

export const hoursBetween = (from: Date, to: Date) =>
  Math.max(0, (to.getTime() - from.getTime()) / 3_600_000);

/**
 * The share of issues that got their first response inside the FR-7.3 working
 * day. Counted the way the triage report counts: an issue is late once a whole
 * working day has passed, so one still waiting inside its first working day is
 * left out of the share rather than counted against anyone.
 */
export function respondedInTime(
  issues: { createdAt: Date; firstResponseAt: Date | null }[],
  now: Date,
): { within: number; late: number; pct: number | null } {
  let within = 0;
  let late = 0;
  for (const issue of issues) {
    if (issue.firstResponseAt) {
      if (!pastWorkingDayDeadline(issue.createdAt, issue.firstResponseAt, 1)) within += 1;
      else late += 1;
    } else if (pastWorkingDayDeadline(issue.createdAt, now, 1)) {
      late += 1;
    }
  }
  const total = within + late;
  return { within, late, pct: total === 0 ? null : Math.round((within / total) * 100) };
}

/* ---- backlog ------------------------------------------------------------- */

export type StatusEvent = { at: Date; from: string | null; to: string };

export type BacklogIssue = {
  createdAt: Date;
  currentStatus: string;
  /** Status changes, oldest first (including the creation event). */
  events: StatusEvent[];
};

const IN_BACKLOG = new Set(['open', 'in_progress']);
export const inBacklog = (status: string | null | undefined) =>
  status != null && IN_BACKLOG.has(status);

/**
 * The status an issue had at an instant, rebuilt from its history. An issue
 * with no recorded changes is counted by its current status; one that did not
 * exist yet has none.
 */
export function statusAt(issue: BacklogIssue, at: Date): string | null {
  if (issue.createdAt.getTime() > at.getTime()) return null;
  if (issue.events.length === 0) return issue.currentStatus;
  let status: string | null = null;
  for (const event of issue.events) {
    if (event.at.getTime() <= at.getTime()) status = event.to;
    else break;
  }
  // Before its first recorded change the issue had the status that change left.
  return status ?? issue.events[0]!.from ?? 'open';
}

export type BacklogStep = {
  start: Date;
  end: Date;
  /** Issues in Open or In Progress at the end of the step. */
  backlog: number;
  created: number;
  /** Moved out of the backlog to Resolved or Closed during the step. */
  left: number;
  /** Came back into it by being reopened during the step. */
  returned: number;
  net: number;
};

export function backlogSeries(issues: BacklogIssue[], buckets: Bucket[]): BacklogStep[] {
  const steps: BacklogStep[] = [];
  let previous = buckets.length
    ? issues.filter((i) => inBacklog(statusAt(i, new Date(buckets[0]!.start.getTime() - 1)))).length
    : 0;

  for (const bucket of buckets) {
    const lastInstant = new Date(bucket.end.getTime() - 1);
    const backlog = issues.filter((i) => inBacklog(statusAt(i, lastInstant))).length;
    const inStep = (d: Date) =>
      d.getTime() >= bucket.start.getTime() && d.getTime() < bucket.end.getTime();

    let created = 0;
    let left = 0;
    let returned = 0;
    for (const issue of issues) {
      if (inStep(issue.createdAt)) created += 1;
      for (const event of issue.events) {
        if (!inStep(event.at) || event.from === null) continue;
        if (inBacklog(event.from) && !inBacklog(event.to)) left += 1;
        else if (!inBacklog(event.from) && inBacklog(event.to)) returned += 1;
      }
    }
    steps.push({
      start: bucket.start,
      end: bucket.end,
      backlog,
      created,
      left,
      returned,
      net: backlog - previous,
    });
    previous = backlog;
  }
  return steps;
}

/* ---- reopen -------------------------------------------------------------- */

export type ResolutionRow = {
  issueId: string;
  resolvedAt: Date;
  resolverId: string | null;
  /** The next status change after this resolution, if any. */
  next: { to: string; actorId: string | null } | null;
  /** The issue's creator, for telling a reporter's reopen from staff's. */
  issueCreatorId: string | null;
};

export const wasReopened = (r: ResolutionRow) => r.next?.to === 'open';

/**
 * Reopened by the reporter: the issue's own creator, or the external reporter
 * through the module (which records no actor). Anyone else is staff.
 */
export function reopenedByReporter(r: ResolutionRow): boolean {
  if (!wasReopened(r)) return false;
  return r.next!.actorId === null || r.next!.actorId === r.issueCreatorId;
}

export function reopenRate(resolutions: number, reopened: number): number | null {
  return resolutions === 0 ? null : Math.round((reopened / resolutions) * 1000) / 10;
}
