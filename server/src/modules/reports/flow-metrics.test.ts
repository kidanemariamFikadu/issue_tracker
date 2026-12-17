import { describe, expect, it } from 'vitest';
import {
  backlogSeries,
  percentile,
  reopenRate,
  reopenedByReporter,
  respondedInTime,
  statusAt,
  summariseTiming,
  wasReopened,
  type BacklogIssue,
  type ResolutionRow,
} from './flow-metrics.js';
import { windowFor } from '../dashboard/summary.js';

const d = (iso: string) => new Date(iso);

describe('percentile (matches percentile_cont)', () => {
  it('interpolates and handles the edges', () => {
    expect(percentile([], 0.5)).toBeNull();
    expect(percentile([7], 0.9)).toBe(7);
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(percentile([10, 20, 30, 40, 50], 0.9)).toBeCloseTo(46);
    expect(percentile([5, 1, 3], 0.5)).toBe(3);
  });

  it('summarises reached and pending', () => {
    expect(summariseTiming([2, 4, 6], 2)).toEqual({
      reached: 3,
      pending: 2,
      medianHours: 4,
      p90Hours: 5.6,
    });
    expect(summariseTiming([], 3)).toEqual({
      reached: 0,
      pending: 3,
      medianHours: null,
      p90Hours: null,
    });
  });
});

describe('responded within one working day (FR-7.3)', () => {
  // 2026-11-23 is a Monday.
  const monday = d('2026-11-23T09:00:00Z');

  it('counts an answer on the same or the next working day as within, a day later as late (Q26)', () => {
    const r = respondedInTime(
      [
        { createdAt: monday, firstResponseAt: d('2026-11-23T15:00:00Z') },
        { createdAt: monday, firstResponseAt: d('2026-11-25T09:00:00Z') },
      ],
      d('2026-11-30T00:00:00Z'),
    );
    expect(r).toEqual({ within: 1, late: 1, pct: 50 });
  });

  it('leaves out an unanswered issue still inside its first working day, counts an overdue one', () => {
    const noReply = [{ createdAt: monday, firstResponseAt: null }];
    expect(respondedInTime(noReply, d('2026-11-23T18:00:00Z')).pct).toBeNull();
    expect(respondedInTime(noReply, d('2026-11-25T09:00:00Z'))).toEqual({
      within: 0,
      late: 1,
      pct: 0,
    });
  });

  it('counts Saturday as a working day, and Sunday as none (Q24)', () => {
    // Filed on a Friday, answered on Monday: Saturday is a whole working day between.
    const saturday = respondedInTime(
      [{ createdAt: d('2026-11-20T16:00:00Z'), firstResponseAt: d('2026-11-23T10:00:00Z') }],
      d('2026-11-30T00:00:00Z'),
    );
    expect(saturday).toMatchObject({ within: 0, late: 1 });
    // Filed on a Saturday, answered on Monday: only Sunday lies between, and it is no working day.
    const sunday = respondedInTime(
      [{ createdAt: d('2026-11-21T16:00:00Z'), firstResponseAt: d('2026-11-23T10:00:00Z') }],
      d('2026-11-30T00:00:00Z'),
    );
    expect(sunday).toMatchObject({ within: 1, late: 0 });
  });
});

describe('statusAt and the backlog series', () => {
  const issue = (
    createdAt: string,
    events: [string, string | null, string][],
    current = 'open',
  ): BacklogIssue => ({
    createdAt: d(createdAt),
    currentStatus: current,
    events: events.map(([at, from, to]) => ({ at: d(at), from, to })),
  });

  it('rebuilds the status on a past instant, and has none before creation', () => {
    const i = issue('2026-11-10T10:00:00Z', [
      ['2026-11-10T10:00:00Z', null, 'open'],
      ['2026-11-12T10:00:00Z', 'open', 'resolved'],
      ['2026-11-14T10:00:00Z', 'resolved', 'open'],
    ]);
    expect(statusAt(i, d('2026-11-09T00:00:00Z'))).toBeNull();
    expect(statusAt(i, d('2026-11-11T00:00:00Z'))).toBe('open');
    expect(statusAt(i, d('2026-11-13T00:00:00Z'))).toBe('resolved');
    expect(statusAt(i, d('2026-11-15T00:00:00Z'))).toBe('open');
  });

  it('counts an issue with no history by its current status', () => {
    expect(statusAt(issue('2026-11-01T00:00:00Z', [], 'closed'), d('2026-11-20T00:00:00Z'))).toBe(
      'closed',
    );
  });

  it('adds created, left and returned, and the net change reconciles with the backlog', () => {
    const now = d('2026-11-22T12:00:00Z');
    const win = windowFor('week', now); // 16..22 Nov
    const issues = [
      // open the whole week
      issue('2026-11-01T00:00:00Z', [['2026-11-01T00:00:00Z', null, 'open']]),
      // created on the 17th, resolved on the 19th
      issue(
        '2026-11-17T08:00:00Z',
        [
          ['2026-11-17T08:00:00Z', null, 'open'],
          ['2026-11-19T08:00:00Z', 'open', 'resolved'],
        ],
        'resolved',
      ),
      // resolved before the week, reopened on the 21st
      issue('2026-11-05T00:00:00Z', [
        ['2026-11-05T00:00:00Z', null, 'open'],
        ['2026-11-10T00:00:00Z', 'open', 'resolved'],
        ['2026-11-21T08:00:00Z', 'resolved', 'open'],
      ]),
    ];
    const steps = backlogSeries(issues, win.buckets);
    expect(steps).toHaveLength(7);
    expect(steps[0]!.backlog).toBe(1); // 16th: only the long-open one
    expect(steps[1]!.created).toBe(1); // 17th
    expect(steps[1]!.backlog).toBe(2);
    expect(steps[3]!.left).toBe(1); // 19th
    expect(steps[3]!.backlog).toBe(1);
    expect(steps[5]!.returned).toBe(1); // 21st
    expect(steps[6]!.backlog).toBe(2);
    for (const s of steps) expect(s.net).toBe(s.created + s.returned - s.left);
    // Each step's net is the change in backlog, so they add up to last minus start.
    expect(steps.reduce((n, s) => n + s.net, 0)).toBe(steps[6]!.backlog - 1);
  });
});

describe('reopen classification (FR-7.5)', () => {
  const row = (next: ResolutionRow['next'], creator: string | null = 'u1'): ResolutionRow => ({
    issueId: 'i',
    resolvedAt: new Date(),
    resolverId: 'dev',
    next,
    issueCreatorId: creator,
  });

  it('a reopen is only a move back to Open; an automatic close or no change is not', () => {
    expect(wasReopened(row({ to: 'open', actorId: 'u1' }))).toBe(true);
    expect(wasReopened(row({ to: 'closed', actorId: null }))).toBe(false);
    expect(wasReopened(row(null))).toBe(false);
  });

  it('tells the reporter from staff, and counts the module (no actor) as the reporter', () => {
    expect(reopenedByReporter(row({ to: 'open', actorId: 'u1' }))).toBe(true);
    expect(reopenedByReporter(row({ to: 'open', actorId: null }, null))).toBe(true);
    expect(reopenedByReporter(row({ to: 'open', actorId: 'admin' }))).toBe(false);
    expect(reopenedByReporter(row({ to: 'closed', actorId: 'u1' }))).toBe(false);
  });

  it('rates to one decimal and has none for no resolutions', () => {
    expect(reopenRate(0, 0)).toBeNull();
    expect(reopenRate(3, 1)).toBe(33.3);
    expect(reopenRate(8, 2)).toBe(25);
  });
});
