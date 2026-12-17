import { describe, expect, it } from 'vitest';
import {
  EMPTY_FILTERS,
  buildReportQuery,
  inclusiveRangeText,
  parseIsoDay,
  presetRange,
  validateRange,
} from './report-range';

const now = new Date('2026-11-22T23:30:00Z');

describe('presetRange', () => {
  it('counts the last N days inclusive of today', () => {
    expect(presetRange('last7', now)).toEqual({ from: '2026-11-16', to: '2026-11-22' });
    expect(presetRange('last30', now)).toEqual({ from: '2026-10-24', to: '2026-11-22' });
    expect(presetRange('last90', now)).toEqual({ from: '2026-08-25', to: '2026-11-22' });
  });
  it('covers this month, last month and year to date', () => {
    expect(presetRange('thisMonth', now)).toEqual({ from: '2026-11-01', to: '2026-11-22' });
    expect(presetRange('lastMonth', now)).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(presetRange('ytd', now)).toEqual({ from: '2026-01-01', to: '2026-11-22' });
  });
  it('uses the UTC day, not the local one', () => {
    expect(presetRange('last7', new Date('2026-11-22T00:00:00Z')).to).toBe('2026-11-22');
    expect(presetRange('last7', new Date('2026-11-21T23:59:59Z')).to).toBe('2026-11-21');
  });
  it('handles leap years and year boundaries', () => {
    expect(presetRange('lastMonth', new Date('2028-03-10T12:00:00Z'))).toEqual({
      from: '2028-02-01',
      to: '2028-02-29',
    });
    expect(presetRange('lastMonth', new Date('2027-03-10T12:00:00Z')).to).toBe('2027-02-28');
    expect(presetRange('lastMonth', new Date('2027-01-05T12:00:00Z'))).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(presetRange('last7', new Date('2028-03-02T00:00:00Z')).from).toBe('2028-02-25');
  });
});

describe('validateRange', () => {
  it('accepts a good range, including a single day', () => {
    expect(validateRange('2026-11-01', '2026-11-20')).toBeNull();
    expect(validateRange('2026-11-01', '2026-11-01')).toBeNull();
  });
  it('needs both dates', () => {
    expect(validateRange('2026-11-01', '')).toBe('Choose an end date.');
    expect(validateRange('', '2026-11-01')).toBe('Choose a start date.');
    expect(validateRange('', '')).toBe('Choose a start and an end date.');
  });
  it('rejects a backwards range', () => {
    expect(validateRange('2026-11-20', '2026-11-01')).toBe('The end date is before the start date.');
  });
  it('rejects more than five years', () => {
    expect(validateRange('2020-01-01', '2024-12-31')).toBeNull();
    expect(validateRange('2000-01-01', '2026-01-01')).toBe('Choose a range of five years or less.');
  });
  it('rejects a date that does not exist', () => {
    expect(validateRange('2026-02-31', '2026-03-05')).toBe('The start date is not a real date.');
    expect(validateRange('2026-03-01', '2026-04-31')).toBe('The end date is not a real date.');
    expect(parseIsoDay('2028-02-29')).not.toBeNull();
    expect(parseIsoDay('2027-02-29')).toBeNull();
  });
});

describe('buildReportQuery', () => {
  it('omits empty values', () => {
    expect(buildReportQuery('response', EMPTY_FILTERS)).toBe('');
  });
  it('sends a custom range instead of the period', () => {
    const qs = buildReportQuery('backlog', {
      ...EMPTY_FILTERS,
      period: 'month',
      from: '2026-11-01',
      to: '2026-11-20',
      priority: 'high',
    });
    expect(qs).toBe('?from=2026-11-01&to=2026-11-20&priority=high');
  });
  it('sends the period for flow reports only', () => {
    expect(buildReportQuery('response', { ...EMPTY_FILTERS, period: 'year' })).toBe('?period=year');
    expect(buildReportQuery('general', { ...EMPTY_FILTERS, period: 'year' })).toBe('');
  });
  it('drops controls a report does not offer', () => {
    const f = { ...EMPTY_FILTERS, from: '2026-11-01', to: '2026-11-02', resolvedById: 'u1', granularity: 'week' as const };
    expect(buildReportQuery('triage', f)).toBe('?from=2026-11-01&to=2026-11-02');
    expect(buildReportQuery('reopens', f)).toBe('?from=2026-11-01&to=2026-11-02&resolvedById=u1');
    expect(buildReportQuery('general', f)).toBe('?from=2026-11-01&to=2026-11-02&granularity=week');
  });
});

describe('inclusiveRangeText', () => {
  it('shows the day before the exclusive end', () => {
    expect(inclusiveRangeText('2026-11-01T00:00:00.000Z', '2026-11-21T00:00:00.000Z')).toBe(
      '1 Nov 2026 – 20 Nov 2026',
    );
  });
});
