import { describe, expect, it } from 'vitest';
import { combinePlates } from './plates.js';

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
