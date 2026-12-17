import { describe, expect, it } from 'vitest';
import { isReporterEvent } from './history.js';

const row = (oldValue: string | null, newValue: string | null, actorId: string | null = null, field = 'status') => ({
  actorId,
  field,
  oldValue,
  newValue,
});

describe('isReporterEvent', () => {
  it('reads the module filing as the reporter', () =>
    expect(isReporterEvent(row(null, 'open'), 'embed')).toBe(true));
  it('reads a module reopen as the reporter', () => {
    expect(isReporterEvent(row('resolved', 'open'), 'embed')).toBe(true);
    expect(isReporterEvent(row('closed', 'open'), 'embed')).toBe(true);
  });
  it('leaves the scheduler auto-close as the system', () =>
    expect(isReporterEvent(row('resolved', 'closed'), 'embed')).toBe(false));
  it('never names a reporter when a person acted or the issue has none', () => {
    expect(isReporterEvent(row('resolved', 'open', 'user-1'), 'embed')).toBe(false);
    expect(isReporterEvent(row(null, 'open'), 'staff')).toBe(false);
    expect(isReporterEvent(row(null, 'x', null, 'priority'), 'embed')).toBe(false);
  });
});
