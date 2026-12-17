import { describe, expect, it } from 'vitest';
import { RESPONSE_TARGETS, answeredWithinTarget, pastResponseTarget } from './response-targets.js';

/** FR-7.4a. 2026-11-16 is a Monday, 11-21 a Saturday, 11-22 a Sunday. */

const eat = (local: string) => new Date(`${local}:00+03:00`);

describe('first-response targets (FR-7.4a)', () => {
  it('gives each priority its target, and Not set the medium one', () => {
    expect(RESPONSE_TARGETS.high).toEqual({ unit: 'working_hours', value: 4 });
    expect(RESPONSE_TARGETS.medium).toEqual({ unit: 'working_days', value: 1 });
    expect(RESPONSE_TARGETS.low).toEqual({ unit: 'working_days', value: 3 });
    expect(RESPONSE_TARGETS.not_set).toEqual(RESPONSE_TARGETS.medium);
  });

  it('holds high priority to 4 working hours, the fourth hour included', () => {
    const filed = eat('2026-11-20T15:30'); // Friday: 2h left, then Saturday from 08:30
    expect(pastResponseTarget('high', filed, eat('2026-11-21T10:30'))).toBe(false);
    expect(pastResponseTarget('high', filed, eat('2026-11-21T10:31'))).toBe(true);
  });

  it('does not run the high-priority clock on a Saturday afternoon or a Sunday', () => {
    const filed = eat('2026-11-21T14:00');
    expect(pastResponseTarget('high', filed, eat('2026-11-23T12:30'))).toBe(false);
    expect(pastResponseTarget('high', filed, eat('2026-11-23T13:31'))).toBe(true);
  });

  it('gives medium and Not set until the end of the next working day', () => {
    const friday = eat('2026-11-20T10:00');
    for (const priority of ['medium', 'not_set'] as const) {
      // Saturday is the next working day.
      expect(pastResponseTarget(priority, friday, eat('2026-11-21T16:00'))).toBe(false);
      expect(pastResponseTarget(priority, friday, eat('2026-11-23T09:00'))).toBe(true);
    }
    // Filed on a Saturday: Sunday adds nothing, so Monday is the next working day.
    expect(pastResponseTarget('medium', eat('2026-11-21T10:00'), eat('2026-11-23T17:00'))).toBe(false);
    expect(pastResponseTarget('medium', eat('2026-11-21T10:00'), eat('2026-11-24T09:00'))).toBe(true);
  });

  it('gives low until the end of the third working day after filing', () => {
    const thursday = eat('2026-11-19T10:00');
    expect(pastResponseTarget('low', thursday, eat('2026-11-23T17:00'))).toBe(false);
    expect(pastResponseTarget('low', thursday, eat('2026-11-24T09:00'))).toBe(true);
  });

  it('leaves an unanswered issue still inside its target out of the share', () => {
    const createdAt = eat('2026-11-16T09:00');
    const result = answeredWithinTarget(
      [
        { priority: 'high', createdAt, firstResponseAt: eat('2026-11-16T10:00') }, // within
        { priority: 'high', createdAt, firstResponseAt: eat('2026-11-16T16:00') }, // late
        { priority: 'high', createdAt, firstResponseAt: null }, // waited too long: late
        { priority: 'medium', createdAt, firstResponseAt: null }, // pending
        { priority: 'low', createdAt, firstResponseAt: null }, // pending
      ],
      eat('2026-11-16T16:00'),
    );
    expect(result).toEqual({ within: 1, late: 2, pending: 2, pct: 33 });
  });

  it('has no share when nothing is answered or overdue', () => {
    const createdAt = eat('2026-11-16T09:00');
    expect(answeredWithinTarget([{ priority: 'high', createdAt, firstResponseAt: null }], createdAt)).toEqual({
      within: 0,
      late: 0,
      pending: 1,
      pct: null,
    });
  });
});

describe('day targets around days off (FR-7.4a)', () => {
  it('gives a Sunday filing no extra working day', () => {
    const sunday = eat('2026-11-22T10:00');
    expect(pastResponseTarget('medium', sunday, eat('2026-11-23T20:00'))).toBe(false);
    expect(pastResponseTarget('medium', sunday, eat('2026-11-24T09:00'))).toBe(true);
    expect(pastResponseTarget('low', sunday, eat('2026-11-25T20:00'))).toBe(false);
    expect(pastResponseTarget('low', sunday, eat('2026-11-26T09:00'))).toBe(true);
  });

  it('counts an answer on the Sunday after a Saturday deadline as late', () => {
    expect(pastResponseTarget('medium', eat('2026-11-20T10:00'), eat('2026-11-22T10:00'))).toBe(true);
  });
});
