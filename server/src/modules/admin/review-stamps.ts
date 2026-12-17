/**
 * FR-8.6 / FR-12.12 - who checked a language, and when, kept apart for the
 * interface text and for the calendar (month names). A reviewer who checked the
 * buttons has not necessarily checked the calendar, so ticking one never
 * rewrites, clears or claims the other, and a call that leaves a flag as it was
 * leaves its reviewer and time alone too.
 */
export type Stamp = { by: string | null; at: Date | null };

export type ReviewState = {
  reviewed: boolean;
  /** Either month list reviewed. */
  calendarReviewed: boolean;
  interfaceStamp: Stamp;
  calendarStamp: Stamp;
};

const NONE: Stamp = { by: null, at: null };

function restamp(was: boolean, now: boolean, old: Stamp, actor: string, at: Date): Stamp {
  if (!now) return NONE;
  if (was) return old; // already reviewed: keep the original reviewer and time
  return { by: actor, at };
}

/** The new stamps after a review call (or an edit, which only ever clears). */
export function nextStamps(before: ReviewState, after: Pick<ReviewState, 'reviewed' | 'calendarReviewed'>, actor: string, at: Date) {
  return {
    interfaceStamp: restamp(before.reviewed, after.reviewed, before.interfaceStamp, actor, at),
    calendarStamp: restamp(before.calendarReviewed, after.calendarReviewed, before.calendarStamp, actor, at),
  };
}
