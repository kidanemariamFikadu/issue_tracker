import { describe, expect, it } from 'vitest';
import { nextStamps, type ReviewState } from './review-stamps.js';

const T1 = new Date('2026-01-01T00:00:00Z');
const T2 = new Date('2026-02-02T00:00:00Z');

const base: ReviewState = {
  reviewed: true,
  calendarReviewed: false,
  interfaceStamp: { by: 'alice', at: T1 },
  calendarStamp: { by: null, at: null },
};

describe('nextStamps', () => {
  it('reviewing only the calendar leaves the interface reviewer and time alone', () => {
    const s = nextStamps(base, { reviewed: true, calendarReviewed: true }, 'bob', T2);
    expect(s.interfaceStamp).toEqual({ by: 'alice', at: T1 });
    expect(s.calendarStamp).toEqual({ by: 'bob', at: T2 });
  });
  it('reviewing only the interface leaves the calendar stamp alone', () => {
    const before: ReviewState = {
      reviewed: false,
      calendarReviewed: true,
      interfaceStamp: { by: null, at: null },
      calendarStamp: { by: 'carol', at: T1 },
    };
    const s = nextStamps(before, { reviewed: true, calendarReviewed: true }, 'bob', T2);
    expect(s.interfaceStamp).toEqual({ by: 'bob', at: T2 });
    expect(s.calendarStamp).toEqual({ by: 'carol', at: T1 });
  });
  it('un-reviewing clears only that stamp', () => {
    const s = nextStamps(
      { ...base, calendarReviewed: true, calendarStamp: { by: 'carol', at: T1 } },
      { reviewed: false, calendarReviewed: true },
      'bob',
      T2,
    );
    expect(s.interfaceStamp).toEqual({ by: null, at: null });
    expect(s.calendarStamp).toEqual({ by: 'carol', at: T1 });
  });
  it('repeating a review does not move the original reviewer or time', () => {
    const s = nextStamps(base, { reviewed: true, calendarReviewed: false }, 'bob', T2);
    expect(s.interfaceStamp).toEqual({ by: 'alice', at: T1 });
  });
});
