import { describe, expect, it } from 'vitest';
import { planBulkChange } from './bulk-plan.js';

const cur = { priority: 'low', categoryId: 3, status: 'open', assignedTo: null } as const;

describe('FR-2.9 - a bulk change that changes nothing', () => {
  it('is reported as no change when every value already matches', () => {
    expect(planBulkChange(cur, { priority: 'low', categoryId: 3, status: 'open', assignedTo: null }).noChange).toBe(true);
  });
  it('is a change when any one value differs', () => {
    expect(planBulkChange(cur, { priority: 'high' })).toMatchObject({ noChange: false, priority: true });
    expect(planBulkChange(cur, { categoryId: null })).toMatchObject({ noChange: false, category: true });
    expect(planBulkChange(cur, { assignedTo: 'u1' })).toMatchObject({ noChange: false, assignee: true });
  });
});

describe('FR-2.2 - assignment is judged against the status after the change', () => {
  const closed = { ...cur, status: 'closed' } as const;
  it('allows reopening and assigning in one call', () => {
    const plan = planBulkChange(closed, { status: 'open', assignedTo: 'u1' });
    expect(plan.statusAfter).toBe('open');
    expect(plan.assignmentBlocked).toBe(false);
  });
  it('still refuses assigning a closed issue that stays closed', () => {
    expect(planBulkChange(closed, { assignedTo: 'u1' }).assignmentBlocked).toBe(true);
  });
  it('refuses assigning an issue that is being resolved in the same call', () => {
    expect(planBulkChange(cur, { status: 'resolved', assignedTo: 'u1' }).assignmentBlocked).toBe(true);
  });
});
