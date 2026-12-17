import { describe, expect, it } from 'vitest';
import {
  REOPEN_WINDOW_DAYS,
  availableTransitions,
  canTransition,
  checkCloseReason,
  type Actor,
} from './lifecycle.js';

/** FR-2.5 - the status lifecycle table, including the 14-day reopen window. */

const REPORTER_ID = 'reporter-1';
const reporter: Actor = { kind: 'user', role: 'user', userId: REPORTER_ID };
const otherReporter: Actor = { kind: 'user', role: 'user', userId: 'reporter-2' };
const developer: Actor = { kind: 'user', role: 'dev', userId: 'dev-1' };
const admin: Actor = { kind: 'user', role: 'admin', userId: 'admin-1' };
const system: Actor = { kind: 'system' };

const NOW = new Date('2026-11-15T12:00:00Z');
const daysBefore = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

const issue = (overrides: Partial<{ createdById: string; resolvedAt: Date | null }> = {}) => ({
  createdById: REPORTER_ID,
  resolvedAt: null,
  ...overrides,
});

describe('canTransition', () => {
  it('lets a developer or admin start work on an open issue', () => {
    for (const actor of [developer, admin]) {
      expect(
        canTransition({ from: 'open', to: 'in_progress', actor, issue: issue(), now: NOW }).ok,
      ).toBe(true);
    }
  });

  it('does not let a reporter start work', () => {
    const result = canTransition({
      from: 'open',
      to: 'in_progress',
      actor: reporter,
      issue: issue(),
      now: NOW,
    });
    expect(result.ok).toBe(false);
  });

  it('allows In Progress to Resolved for staff only', () => {
    expect(
      canTransition({ from: 'in_progress', to: 'resolved', actor: developer, issue: issue(), now: NOW })
        .ok,
    ).toBe(true);
    expect(
      canTransition({ from: 'in_progress', to: 'resolved', actor: reporter, issue: issue(), now: NOW })
        .ok,
    ).toBe(false);
  });

  it('rejects Open straight to Resolved', () => {
    const result = canTransition({
      from: 'open',
      to: 'resolved',
      actor: admin,
      issue: issue(),
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/cannot move/i);
  });

  it('rejects a transition to the same status', () => {
    expect(canTransition({ from: 'open', to: 'open', actor: admin, issue: issue(), now: NOW }).ok).toBe(
      false,
    );
  });

  describe('reopen window', () => {
    it('lets the reporter reopen inside the window', () => {
      const result = canTransition({
        from: 'resolved',
        to: 'open',
        actor: reporter,
        issue: issue({ resolvedAt: daysBefore(REOPEN_WINDOW_DAYS - 1) }),
        now: NOW,
      });
      expect(result.ok).toBe(true);
    });

    it('stops the reporter once the window has passed', () => {
      const result = canTransition({
        from: 'resolved',
        to: 'open',
        actor: reporter,
        issue: issue({ resolvedAt: daysBefore(REOPEN_WINDOW_DAYS + 1) }),
        now: NOW,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toMatch(/within 14 days/i);
    });

    it('does not let a different reporter reopen someone else’s issue', () => {
      const result = canTransition({
        from: 'resolved',
        to: 'open',
        actor: otherReporter,
        issue: issue({ resolvedAt: daysBefore(1) }),
        now: NOW,
      });
      expect(result.ok).toBe(false);
    });

    it('lets staff reopen regardless of the window', () => {
      expect(
        canTransition({
          from: 'resolved',
          to: 'open',
          actor: developer,
          issue: issue({ resolvedAt: daysBefore(400) }),
          now: NOW,
        }).ok,
      ).toBe(true);
    });
  });

  describe('auto-close', () => {
    it('lets the scheduler close a resolved issue', () => {
      expect(
        canTransition({
          from: 'resolved',
          to: 'closed',
          actor: system,
          issue: issue({ resolvedAt: daysBefore(15) }),
          now: NOW,
        }).ok,
      ).toBe(true);
    });

    it('does not let the scheduler make any other move', () => {
      expect(
        canTransition({ from: 'open', to: 'in_progress', actor: system, issue: issue(), now: NOW }).ok,
      ).toBe(false);
      expect(
        canTransition({ from: 'in_progress', to: 'resolved', actor: system, issue: issue(), now: NOW })
          .ok,
      ).toBe(false);
    });
  });
});

describe('availableTransitions', () => {
  it('offers a reporter nothing on an open issue', () => {
    expect(
      availableTransitions({ from: 'open', actor: reporter, issue: issue(), now: NOW }),
    ).toEqual([]);
  });

  it('offers a reporter the reopen while the window is open', () => {
    expect(
      availableTransitions({
        from: 'resolved',
        actor: reporter,
        issue: issue({ resolvedAt: daysBefore(2) }),
        now: NOW,
      }),
    ).toEqual(['open']);
  });

  it('offers a developer the forward moves on an open issue', () => {
    const moves = availableTransitions({
      from: 'open',
      actor: developer,
      issue: issue(),
      now: NOW,
    });
    expect(moves).toContain('in_progress');
    expect(moves).toContain('closed');
    expect(moves).not.toContain('resolved');
  });

  it('offers nothing on a closed issue', () => {
    expect(availableTransitions({ from: 'closed', actor: admin, issue: issue(), now: NOW })).toEqual(
      [],
    );
  });
});

describe('FR-2.8 / FR-2.6 - the reason that goes with a close', () => {
  it('is required unless the issue is already Resolved', () => {
    expect(checkCloseReason({ from: 'open', to: 'closed' }).ok).toBe(false);
    expect(checkCloseReason({ from: 'in_progress', to: 'closed' }).ok).toBe(false);
    expect(checkCloseReason({ from: 'resolved', to: 'closed' }).ok).toBe(true);
    expect(checkCloseReason({ from: 'open', to: 'closed', closeReason: 'not_a_bug' }).ok).toBe(true);
  });

  it('never accepts "duplicate", which names no original', () => {
    for (const from of ['open', 'in_progress', 'resolved'] as const) {
      expect(checkCloseReason({ from, to: 'closed', closeReason: 'duplicate' }).ok).toBe(false);
    }
  });

  it('asks nothing of other moves', () => {
    expect(checkCloseReason({ from: 'open', to: 'in_progress' }).ok).toBe(true);
  });
});
