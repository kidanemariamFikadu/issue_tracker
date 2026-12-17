import { describe, expect, it } from 'vitest';
import { issueListLink } from './issue-links';

describe('issueListLink (FR-6.1, FR-6.7)', () => {
  it('is the plain list with nothing to filter by', () => {
    expect(issueListLink({})).toBe('/issues');
  });
  it('carries the application, the period and the status', () => {
    expect(issueListLink({ applicationId: 3, createdSince: '2026-11-28T00:00:00.000Z', status: 'done' })).toBe(
      '/issues?applicationId=3&createdFrom=2026-11-28&status=done',
    );
  });
  it('keeps the application on the queue link', () => {
    expect(issueListLink({ queue: 'assigned', applicationId: 3 })).toBe('/issues?assignedToMe=true&applicationId=3');
    expect(issueListLink({ queue: 'reported' })).toBe('/issues?mine=true');
  });
});
