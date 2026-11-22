import { describe, expect, it } from 'vitest';
import { booleanParam } from './params.js';

describe('booleanParam', () => {
  const schema = booleanParam().optional();

  it.each([
    ['true', true],
    ['TRUE', true],
    ['1', true],
    ['yes', true],
    ['false', false],
    ['0', false],
    ['no', false],
    ['', false],
    [true, true],
    [false, false],
    [undefined, undefined],
  ])('maps %j to %j', (input, expected) => {
    expect(schema.parse(input)).toBe(expected);
  });

  it('rejects anything else', () => {
    for (const bad of ['maybe', '2', 'null', ['true'], {}]) {
      expect(schema.safeParse(bad).success).toBe(false);
    }
  });
});
