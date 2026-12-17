import { describe, expect, it } from 'vitest';
import { displayOrder, moveManual } from './manual-order.js';

const m = (id: number, sequence: number, title = `M${id}`) => ({ id, sequence, title });

describe('moveManual', () => {
  it('swaps neighbours when sequences have gaps', () => {
    const list = [m(1, 0), m(2, 10), m(3, 40)];
    expect(moveManual(list, 3, 'up')).toEqual([1, 3, 2]);
    expect(moveManual(list, 1, 'down')).toEqual([2, 1, 3]);
  });
  it('separates ties by the order the list shows (title)', () => {
    const list = [m(1, 5, 'B'), m(2, 5, 'A'), m(3, 5, 'C')];
    expect(displayOrder(list).map((x) => x.id)).toEqual([2, 1, 3]);
    expect(moveManual(list, 3, 'up')).toEqual([2, 3, 1]);
  });
  it('refuses to move past either end or an unknown manual', () => {
    const list = [m(1, 0), m(2, 1)];
    expect(moveManual(list, 1, 'up')).toBeNull();
    expect(moveManual(list, 2, 'down')).toBeNull();
    expect(moveManual(list, 9, 'up')).toBeNull();
  });
});
