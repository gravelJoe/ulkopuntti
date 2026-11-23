import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProgram } from '../test/program.js';
import { detectableGyms, getGym, indoorGyms, platesAt } from './store.js';

vi.mock('../data/repository.js', async (importOriginal) => ({
  ...(await importOriginal()),
  putProgram: vi.fn(async (p) => p), // echo: the store keeps what it sent
  cacheProgram: vi.fn(),
}));

const GYM_PLATES = [{ weight: 20, pairs: 2 }, { weight: 2.5, pairs: 1 }];
const OWN = [{ weight: 2.5, pairs: 1 }, { weight: 1.25, pairs: 2 }];
const gym = (id, extra = {}) => ({ id, name: id, plates: GYM_PLATES, bars: [], ...extra });
const sorted = (list) => list.slice().sort((a, b) => b.weight - a.weight);

describe('platesAt', () => {
  beforeEach(() =>
    loadProgram({
      ownPlates: OWN,
      gyms: [gym('plain'), gym('mine', { withOwnPlates: true })],
    }),
  );

  it("uses only the gym's plates when own plates are off", () => {
    expect(platesAt(getGym('plain'))).toEqual(GYM_PLATES);
  });

  it('adds own plates to the gym plates when they are on', () => {
    expect(sorted(platesAt(getGym('mine')))).toEqual([
      { weight: 20, pairs: 2 },
      { weight: 2.5, pairs: 2 },
      { weight: 1.25, pairs: 2 },
    ]);
  });

  it('leaves own plates out with withoutOwn', () => {
    expect(platesAt(getGym('mine'), { withoutOwn: true })).toEqual(GYM_PLATES);
  });

  it('has no plates without a gym', () => {
    expect(platesAt(null)).toEqual([]);
  });
});

describe('gym defaults and detectableGyms', () => {
  beforeEach(() =>
    loadProgram({
      gyms: [
        gym('noLocation'),
        gym('detected', { lat: 60.2, lon: 25.0 }),
        gym('off', { lat: 60.3, lon: 25.1, autoDetect: false }),
        gym('legacy', { plateSource: 'own' }),
      ],
    }),
  );

  it('only gyms with a location and detection on can be picked by GPS', () => {
    expect(detectableGyms().map((g) => g.id)).toEqual(['detected']);
  });

  it('defaults: detection on, own plates off; an old plateSource is dropped, not migrated', () => {
    const legacy = indoorGyms().find((g) => g.id === 'legacy');
    expect(legacy.autoDetect).toBe(true);
    expect(legacy.withOwnPlates).toBe(false);
    expect('plateSource' in legacy).toBe(false);
  });
});
