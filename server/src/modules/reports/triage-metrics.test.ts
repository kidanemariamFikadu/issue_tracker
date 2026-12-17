import { describe, expect, it } from 'vitest';
import { triagedAt, triagedShare, type TriageHistory } from './triage-metrics.js';

/** G3 / FR-7.3. 2026-11-16 is a Monday, 11-21 a Saturday, 11-22 a Sunday. */

const at = (date: string, time = '09:00') => new Date(`${date}T${time}:00Z`);

const issue = (over: Partial<TriageHistory> = {}): TriageHistory => ({
  createdAt: at('2026-11-16'),
  priority: 'not_set',
  assignedTo: null,
  events: [],
  ...over,
});

const priority = (when: Date, from: string, to: string) => ({ at: when, field: 'priority', from, to });
const assignee = (when: Date, from: string | null, to: string | null) => ({ at: when, field: 'assignee', from, to });

/** Triaged at the given instant: both set together. */
const triaged = (createdAt: Date, when: Date) =>
  issue({
    createdAt,
    priority: 'high',
    assignedTo: 'u1',
    events: [priority(when, 'not_set', 'high'), assignee(when, null, 'u1')],
  });

describe('triagedAt', () => {
  it('is the moment the second of the two was given', () => {
    const history = issue({
      priority: 'low',
      assignedTo: 'u1',
      events: [priority(at('2026-11-16', '10:00'), 'not_set', 'low'), assignee(at('2026-11-18'), null, 'u1')],
    });
    expect(triagedAt(history)).toEqual(at('2026-11-18'));
  });

  it('is null with only one of the two', () => {
    expect(triagedAt(issue({ priority: 'low', events: [priority(at('2026-11-16'), 'not_set', 'low')] }))).toBeNull();
    expect(triagedAt(issue({ assignedTo: 'u1', events: [assignee(at('2026-11-16'), null, 'u1')] }))).toBeNull();
  });

  it('needs both at the same time', () => {
    const history = issue({
      priority: 'low',
      events: [
        assignee(at('2026-11-16', '10:00'), null, 'u1'),
        assignee(at('2026-11-16', '11:00'), 'u1', null),
        priority(at('2026-11-16', '12:00'), 'not_set', 'low'),
      ],
    });
    expect(triagedAt(history)).toBeNull();
  });

  it('keeps the first time, even if undone later', () => {
    const history = issue({
      events: [
        priority(at('2026-11-16', '10:00'), 'not_set', 'low'),
        assignee(at('2026-11-16', '11:00'), null, 'u1'),
        assignee(at('2026-11-19'), 'u1', null),
      ],
    });
    expect(triagedAt(history)).toEqual(at('2026-11-16', '11:00'));
  });

  it('takes a value with no recorded change as set at creation', () => {
    expect(triagedAt(issue({ priority: 'high', assignedTo: 'u1' }))).toEqual(at('2026-11-16'));
    const later = issue({ priority: 'high', assignedTo: 'u1', events: [assignee(at('2026-11-17'), null, 'u1')] });
    expect(triagedAt(later)).toEqual(at('2026-11-17'));
  });
});

describe('triagedShare', () => {
  it('counts within, late and pending, leaving pending out of the share', () => {
    const now = at('2026-11-18', '12:00');
    const result = triagedShare(
      [
        triaged(at('2026-11-16'), at('2026-11-16', '23:00')), // within
        triaged(at('2026-11-16'), at('2026-11-18')), // late: a whole working day (Tuesday) passed (Q26)
        issue({ createdAt: at('2026-11-16') }), // overdue: late
        issue({ createdAt: at('2026-11-18') }), // pending
        triaged(at('2026-11-18'), at('2026-11-18', '10:00')), // within
      ],
      now,
    );
    expect(result).toEqual({ within: 2, late: 2, pending: 1, pct: 50 });
  });

  it('does not count a Sunday against anyone', () => {
    const result = triagedShare([triaged(at('2026-11-21'), at('2026-11-22'))], at('2026-11-23'));
    expect(result.within).toBe(1);
  });

  it('has no share when there is nothing to judge', () => {
    expect(triagedShare([], at('2026-11-18')).pct).toBeNull();
    expect(triagedShare([issue({ createdAt: at('2026-11-18') })], at('2026-11-18', '12:00'))).toEqual({
      within: 0,
      late: 0,
      pending: 1,
      pct: null,
    });
  });
});
