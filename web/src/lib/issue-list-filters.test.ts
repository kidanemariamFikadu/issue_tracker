import { describe, expect, it } from 'vitest';
import {
  closeReasonLabel,
  reporterIssuesLink,
  sourceSelectChanges,
  sourceSelectValue,
} from './issue-list-filters';

describe('reporterIssuesLink', () => {
  it('puts the reporter in the URL so the view can be shared', () =>
    expect(reporterIssuesLink('abc-123')).toBe('/issues?externalReporterId=abc-123'));
});

describe('source select', () => {
  it('reads the two parameters as one choice', () => {
    expect(sourceSelectValue('', '')).toBe('');
    expect(sourceSelectValue('staff', '')).toBe('staff');
    expect(sourceSelectValue('embed', '')).toBe('embed');
    expect(sourceSelectValue('embed', '7')).toBe('app:7');
    expect(sourceSelectValue('junk', '')).toBe('');
  });
  it('writes a choice as the two parameters, clearing the other', () => {
    expect(sourceSelectChanges('app:7')).toEqual({ source: null, sourceApplicationId: '7' });
    expect(sourceSelectChanges('staff')).toEqual({ source: 'staff', sourceApplicationId: null });
    expect(sourceSelectChanges('')).toEqual({ source: null, sourceApplicationId: null });
    expect(sourceSelectChanges('app:x')).toEqual({ source: null, sourceApplicationId: null });
  });
});

describe('closeReasonLabel', () => {
  it('names every reason, including the scheduler auto-close', () => {
    expect(closeReasonLabel('duplicate')).toBe('Duplicate');
    expect(closeReasonLabel('not_a_bug')).toBe('Not a bug');
    expect(closeReasonLabel('other')).toBe('Other');
    expect(closeReasonLabel('resolved_timeout')).toMatch(/automatically/);
  });
  it('is null when there is none', () => {
    expect(closeReasonLabel(null)).toBeNull();
    expect(closeReasonLabel(undefined)).toBeNull();
  });
});
