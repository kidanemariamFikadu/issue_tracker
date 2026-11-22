import { describe, expect, it } from 'vitest';
import { csvCell, csvRow, paginated } from './http.js';

/**
 * FR-4.5 - any cell starting with =, +, - or @ is escaped so a spreadsheet does
 * not run it as a formula. This is the regression guard for GAP-11.
 */
describe('csvCell', () => {
  it('quotes ordinary values', () => {
    expect(csvCell('Open')).toBe('"Open"');
  });

  it('renders null and undefined as empty', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });

  it('escapes embedded quotes', () => {
    expect(csvCell('He said "no"')).toBe('"He said ""no"""');
  });

  it.each([
    ['=1+1', '"\'=1+1"'],
    ['+1', '"\'+1"'],
    ['-1', '"\'-1"'],
    ['@SUM(A1)', '"\'@SUM(A1)"'],
    // Only double quotes are doubled in CSV; a single quote needs no escaping.
    ['=cmd|\' /C calc\'!A0', '"\'=cmd|\' /C calc\'!A0"'],
  ])('neutralises %s', (input, expected) => {
    expect(csvCell(input)).toBe(expected);
  });

  it('also neutralises leading whitespace that Excel strips before parsing', () => {
    expect(csvCell('\t=1+1')).toBe('"\'\t=1+1"');
    expect(csvCell('\r=1+1')).toBe('"\'\r=1+1"');
  });

  it('neutralises a leading newline and a formula char after leading spaces', () => {
    expect(csvCell('\n=1+1')).toBe('"\'\n=1+1"');
    expect(csvCell(' =cmd')).toBe('"\' =cmd"');
    expect(csvCell('   @SUM(A1)')).toBe('"\'   @SUM(A1)"');
    expect(csvCell('  plain')).toBe('"  plain"');
  });

  it('leaves a formula-looking value in the middle of text alone', () => {
    expect(csvCell('total =1+1')).toBe('"total =1+1"');
  });
});

describe('csvRow', () => {
  it('joins cells with commas', () => {
    expect(csvRow(['IR-00001', 'Crash', null])).toBe('"IR-00001","Crash",');
  });
});

describe('paginated', () => {
  it('computes the last page', () => {
    expect(paginated([], 95, 1, 10).meta.lastPage).toBe(10);
    expect(paginated([], 100, 1, 10).meta.lastPage).toBe(10);
    expect(paginated([], 101, 1, 10).meta.lastPage).toBe(11);
  });

  it('reports at least one page when there is nothing', () => {
    expect(paginated([], 0, 1, 10).meta.lastPage).toBe(1);
  });
});
