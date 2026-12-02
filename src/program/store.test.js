import { beforeEach, describe, expect, it } from 'vitest';
import { fakeAdapter, loadProgram } from '../test/program.js';
import { setAdapter } from '../data/repository.js';
import { programKey, queryClient } from '../data/queryClient.js';
import {
  detectableGyms,
  getGym,
  getProgram,
  holdWeeks,
  indoorGyms,
  platesAt,
  refreshProgram,
  saveProgram,
} from './store.js';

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

/** A promise to resolve by hand, to control when a request finishes. */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const base = (extra = {}) => ({ exercises: [], workouts: [], gyms: [], ownPlates: [], trainingMode: 'indoor', ...extra });

describe('loading and saving', () => {
  beforeEach(() => {
    localStorage.clear();
    queryClient.clear();
  });

  it('a save shows at once and stays after the server confirms it', async () => {
    setAdapter(fakeAdapter(), 'user:1');
    refreshProgram();
    const saving = saveProgram({ ...getProgram(), holdWeeks: 4 });
    expect(holdWeeks()).toBe(4);
    await saving;
    expect(holdWeeks()).toBe(4);
    expect(JSON.parse(localStorage.getItem('puntti.program.v1:user:1')).holdWeeks).toBe(4);
  });

  it('a fetch that started before a save cannot put the old program back', async () => {
    const slowGet = deferred();
    setAdapter(fakeAdapter({ getProgram: () => slowGet.promise }), 'user:1');
    const loading = refreshProgram();
    await saveProgram({ ...getProgram(), holdWeeks: 5 });
    slowGet.resolve(base({ holdWeeks: 1 })); // the server's answer from before the save
    await loading;
    expect(holdWeeks()).toBe(5);
  });

  it('a failed save rolls back to the last program the server confirmed', async () => {
    const first = deferred();
    const second = deferred();
    const answers = [first, second];
    setAdapter(fakeAdapter({ getProgram: async () => base({ holdWeeks: 1 }), saveProgram: () => answers.shift().promise }), 'user:1');
    await refreshProgram();
    const a = saveProgram({ ...getProgram(), holdWeeks: 2 });
    const b = saveProgram({ ...getProgram(), holdWeeks: 3 });
    expect(holdWeeks()).toBe(3);
    first.reject(new Error('A failed'));
    await expect(a).rejects.toThrow('A failed');
    expect(holdWeeks()).toBe(3); // B is still on its way: keep showing it
    await Promise.resolve();
    second.reject(new Error('B failed'));
    await expect(b).rejects.toThrow('B failed');
    expect(holdWeeks()).toBe(1); // neither reached the server
  });

  it('saves of one account run one after another', async () => {
    const order = [];
    const first = deferred();
    setAdapter(
      fakeAdapter({
        saveProgram: async (p) => {
          order.push(`start ${p.holdWeeks}`);
          if (p.holdWeeks === 2) await first.promise;
          order.push(`end ${p.holdWeeks}`);
          return p;
        },
      }),
      'user:1',
    );
    refreshProgram();
    const a = saveProgram({ ...getProgram(), holdWeeks: 2 });
    const b = saveProgram({ ...getProgram(), holdWeeks: 3 });
    await Promise.resolve();
    first.resolve();
    await Promise.all([a, b]);
    expect(order).toEqual(['start 2', 'end 2', 'start 3', 'end 3']);
    expect(holdWeeks()).toBe(3);
  });

  it('logging out during a save writes nothing into the next account', async () => {
    const slowSave = deferred();
    setAdapter(fakeAdapter({ saveProgram: () => slowSave.promise }), 'user:A');
    refreshProgram();
    const saving = saveProgram({ ...getProgram(), holdWeeks: 7 });
    setAdapter(fakeAdapter(), 'user:B');
    refreshProgram();
    slowSave.resolve(base({ holdWeeks: 7 }));
    await saving;
    expect(holdWeeks()).not.toBe(7);
    expect(localStorage.getItem('puntti.program.v1:user:B')).toBeNull();
    expect(localStorage.getItem('puntti.program.v1:user:A')).toBeNull(); // A is no longer on screen
    expect(queryClient.getQueryData(programKey('user:A')).holdWeeks).toBe(7);
  });

  it('a failed save after an account switch does not roll anything back in the new account', async () => {
    const slowSave = deferred();
    setAdapter(fakeAdapter({ saveProgram: () => slowSave.promise }), 'user:A');
    refreshProgram();
    const saving = saveProgram({ ...getProgram(), holdWeeks: 7 });
    setAdapter(fakeAdapter(), 'user:B');
    refreshProgram();
    await saveProgram({ ...getProgram(), holdWeeks: 9 });
    slowSave.reject(new Error('offline'));
    await expect(saving).rejects.toThrow('offline');
    expect(holdWeeks()).toBe(9);
  });
});

describe('normalize: exercises used at both places', () => {
  const ex = (id, place, extra = {}) => ({ id, name: id, place, kind: 'machine', sets: 3, step: 1, ...extra });
  const workout = (id, place, ids) => ({ id, name: id, place, slots: ids.map((x) => ({ options: [x] })) });

  it('moves an exercise used only at the other place', async () => {
    setAdapter(fakeAdapter(), 'user:1');
    await saveProgram(base({ exercises: [ex('squat', 'outdoor')], workouts: [workout('in', 'indoor', ['squat'])] }));
    expect(getProgram().exercises).toEqual([expect.objectContaining({ id: 'squat', place: 'indoor' })]);
  });

  it('copies an exercise used at both places and points the workout at the copy', async () => {
    setAdapter(fakeAdapter(), 'user:1');
    await saveProgram(
      base({
        exercises: [ex('squat', 'outdoor', { progression: { increase: 2 } })],
        workouts: [workout('out', 'outdoor', ['squat']), workout('in', 'indoor', ['squat'])],
      }),
    );
    const copy = getProgram().exercises.find((e) => e.id === 'squat_indoor');
    expect(copy).toMatchObject({ place: 'indoor' });
    expect(copy.progression).toBeUndefined();
    expect(getProgram().workouts.find((w) => w.id === 'in').slots[0].options).toEqual(['squat_indoor']);
  });

  it('reuses an earlier copy that is still a usable copy', async () => {
    setAdapter(fakeAdapter(), 'user:1');
    await saveProgram(
      base({
        exercises: [ex('squat', 'outdoor'), ex('squat_indoor', 'indoor', { name: 'Squat (gym)' })],
        workouts: [workout('out', 'outdoor', ['squat']), workout('in', 'indoor', ['squat'])],
      }),
    );
    expect(getProgram().exercises).toHaveLength(2);
    expect(getProgram().workouts.find((w) => w.id === 'in').slots[0].options).toEqual(['squat_indoor']);
  });

  it('does not reuse an archived copy: a fresh one is made', async () => {
    setAdapter(fakeAdapter(), 'user:1');
    await saveProgram(
      base({
        exercises: [ex('squat', 'outdoor'), ex('squat_indoor', 'indoor', { archived: true })],
        workouts: [workout('out', 'outdoor', ['squat']), workout('in', 'indoor', ['squat'])],
      }),
    );
    const used = getProgram().workouts.find((w) => w.id === 'in').slots[0].options[0];
    expect(used).toBe('squat_indoor_2');
    expect(getProgram().exercises.find((e) => e.id === used)).toMatchObject({ place: 'indoor' });
    expect(getProgram().exercises.find((e) => e.id === used).archived).toBeUndefined();
  });

  it('does not reuse a "copy" that was moved outdoors', async () => {
    setAdapter(fakeAdapter(), 'user:1');
    await saveProgram(
      base({
        exercises: [ex('squat', 'outdoor'), ex('squat_indoor', 'outdoor')],
        workouts: [workout('out', 'outdoor', ['squat', 'squat_indoor']), workout('in', 'indoor', ['squat'])],
      }),
    );
    const used = getProgram().workouts.find((w) => w.id === 'in').slots[0].options[0];
    expect(getProgram().exercises.find((e) => e.id === used).place).toBe('indoor');
  });
});
