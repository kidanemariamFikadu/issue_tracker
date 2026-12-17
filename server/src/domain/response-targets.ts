import type { Priority } from '@prisma/client';
import { pastWorkingDayDeadline, workingTimeBetween } from './holidays.js';

/**
 * FR-7.4a (Q18, Q24) - the first-response target of an issue, by priority, and
 * the only place that decides whether it was kept. What counts as working time
 * and as a working day is holidays.ts. Targets are measured and shown; nothing
 * escalates.
 */

export type ResponseTarget = { unit: 'working_hours' | 'working_days'; value: number };

const MEDIUM: ResponseTarget = { unit: 'working_days', value: 1 };

export const RESPONSE_TARGETS: Record<Priority, ResponseTarget> = {
  high: { unit: 'working_hours', value: 4 },
  medium: MEDIUM,
  low: { unit: 'working_days', value: 3 },
  // Q24 - an issue not yet given a priority takes the medium target.
  not_set: MEDIUM,
};

/**
 * Whether more than the target has passed between filing and `at`. A target of N
 * working days runs to the end of the Nth working day after the day of filing,
 * as the incident acknowledgement targets do (FR-13.18). This is one day more
 * lenient than the FR-7.4 one-working-day share (flow-metrics.ts).
 */
export function pastResponseTarget(priority: Priority, createdAt: Date, at: Date): boolean {
  const target = RESPONSE_TARGETS[priority];
  return target.unit === 'working_hours'
    ? workingTimeBetween(createdAt, at) > target.value * 3_600_000
    : pastWorkingDayDeadline(createdAt, at, target.value);
}

export type WithinTarget = {
  within: number;
  late: number;
  /** Unanswered and still inside the target: in neither figure above, nor the share. */
  pending: number;
  pct: number | null;
};

/** FR-7.4a - the share answered within target, each issue against its priority's. */
export function answeredWithinTarget(
  issues: { priority: Priority; createdAt: Date; firstResponseAt: Date | null }[],
  now: Date,
): WithinTarget {
  let within = 0;
  let late = 0;
  let pending = 0;
  for (const issue of issues) {
    if (pastResponseTarget(issue.priority, issue.createdAt, issue.firstResponseAt ?? now)) late += 1;
    else if (issue.firstResponseAt) within += 1;
    else pending += 1;
  }
  const total = within + late;
  return { within, late, pending, pct: total === 0 ? null : Math.round((within / total) * 100) };
}
