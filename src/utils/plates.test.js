import { describe, expect, it } from 'vitest';
import { combinePlates, isUsableCtx, loadableAtLeast, loadableAtMost, loadableNearest, solvePlates } from './plates.js';

const byWeight = (list) => list.slice().sort((a, b) => b.weight - a.weight);

describe('combinePlates', () => {
  it('joins different weights', () => {
    expect(byWeight(combinePlates([{ weight: 20, pairs: 2 }], [{ weight: 1.25, pairs: 1 }]))).toEqual([
      { weight: 20, pairs: 2 },
      { weight: 1.25, pairs: 1 },
    ]);
  });

  it('adds pairs of the same weight', () => {
    expect(combinePlates([{ weight: 2.5, pairs: 2 }], [{ weight: 2.5, pairs: 1 }])).toEqual([{ weight: 2.5, pairs: 3 }]);
  });

  it('caps a weight at 30 pairs', () => {
    expect(combinePlates([{ weight: 5, pairs: 25 }], [{ weight: 5, pairs: 10 }])).toEqual([{ weight: 5, pairs: 30 }]);
  });

  it('drops empty entries', () => {
    expect(combinePlates([{ weight: 10, pairs: 0 }], [{ weight: 5, pairs: -1 }, { weight: 2.5, pairs: 1 }])).toEqual([
      { weight: 2.5, pairs: 1 },
    ]);
  });

  it('handles empty lists', () => {
    expect(combinePlates([], [])).toEqual([]);
    expect(combinePlates([{ weight: 20, pairs: 1 }], [])).toEqual([{ weight: 20, pairs: 1 }]);
  });
});

const set = (...pairs) => pairs.map(([weight, n]) => ({ weight, pairs: n }));

describe('solvePlates', () => {
  it('uses the fewest plates, not the greedy pick', () => {
    // 50 per side: 25+25 (2 plates) beats greedy 20+20+10 (3 plates).
    expect(solvePlates(120, 20, set([25, 2], [20, 2], [10, 1]))).toMatchObject({ exact: true, perSide: [25, 25] });
  });

  it('the bar alone is exact; below the bar is too light', () => {
    expect(solvePlates(20, 20, set([10, 1]))).toMatchObject({ exact: true, perSide: [] });
    expect(solvePlates(15, 20, set([10, 1]))).toMatchObject({ exact: false, tooLight: true, higher: 20 });
  });

  it('a total that would need an odd 50 g split is not exact', () => {
    // 20.05 kg: 25 g per side can't be loaded.
    expect(solvePlates(20.05, 20, set([1.25, 2])).exact).toBe(false);
  });

  it('not loadable: the nearest totals on both sides', () => {
    expect(solvePlates(43, 20, set([10, 1], [1.25, 1]))).toMatchObject({ exact: false, lower: 42.5, higher: null });
    expect(solvePlates(41, 20, set([10, 1], [1.25, 1]))).toMatchObject({ lower: 40, higher: 42.5 });
  });

  it('ignores plates with no pairs', () => {
    expect(solvePlates(40, 20, set([10, 0], [5, 2]))).toMatchObject({ exact: true, perSide: [5, 5] });
  });
});

describe('loadable weights', () => {
  const gym = { kind: 'barbell', bar: 20, plates: set([10, 2], [2.5, 1]) };

  it('at least / at most / nearest on a barbell', () => {
    expect(loadableAtLeast(41, gym)).toBe(45);
    expect(loadableAtMost(44, gym)).toBe(40);
    expect(loadableNearest(43, gym)).toBe(45);
    expect(loadableNearest(42.5, gym)).toBe(40); // a tie goes to the lower one
  });

  it('below the bar: at least is the bar, at most is nothing', () => {
    expect(loadableAtLeast(10, gym)).toBe(20);
    expect(loadableAtMost(10, gym)).toBeNull();
  });

  it('above everything available: nothing higher', () => {
    expect(loadableAtLeast(100, gym)).toBeNull();
    expect(loadableAtMost(100, gym)).toBe(65);
  });

  it('a bar off the 50 g grid keeps its real weight', () => {
    const odd = { kind: 'barbell', bar: 7.33, plates: set([5, 1]) };
    expect(loadableAtLeast(10, odd)).toBe(17.33);
  });

  it('machines move in steps from 0', () => {
    const m = { kind: 'machine', step: 2.5 };
    expect(loadableAtLeast(41, m)).toBe(42.5);
    expect(loadableAtMost(41, m)).toBe(40);
    expect(loadableAtMost(-1, m)).toBeNull();
  });

  it('isUsableCtx: needs a step, or a bar with some plates', () => {
    expect(isUsableCtx({ kind: 'machine', step: 0 })).toBe(false);
    expect(isUsableCtx({ kind: 'barbell', bar: 20, plates: set([10, 0]) })).toBe(false);
    expect(isUsableCtx(gym)).toBe(true);
    expect(isUsableCtx(null)).toBe(false);
  });
});
