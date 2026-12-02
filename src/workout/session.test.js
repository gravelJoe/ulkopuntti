import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProgram } from '../test/program.js';
import { sessionReducer, stepWeight, toSavedSession } from './session.js';

// Bar 20 kg. Gym: one pair of 10s. Own: one pair of 1.25s.
// Plan "up" from 40 by 2.5 → 42.5: loadable only with own plates (20 + 2×11.25).
// Without them the most the gym can load is 40.
const plan = (extra = {}) => ({ action: 'up', base: 40, increase: 2.5, rounded: 42.5, cantLoadMore: false, ...extra });

function session({ weight = 42.5, sets = [false, false] } = {}) {
  return {
    workoutId: 'w',
    place: 'indoor',
    gymId: 'g',
    withoutOwnPlates: false,
    progression: true,
    slots: [
      {
        options: ['bench', 'row'],
        selected: 'bench',
        weight: { bench: weight, row: 30 },
        sets: { bench: sets, row: [false, false] },
        bar: { bench: 'bar', row: null },
        plan: { bench: plan(), row: plan({ base: 30, rounded: 30 }) },
        outcome: { bench: null, row: null },
      },
    ],
  };
}

const forget = (s) => sessionReducer(s, { type: 'setWithoutOwnPlates', value: true });

beforeEach(() =>
  loadProgram({
    exercises: [
      { id: 'bench', name: 'Bench', place: 'indoor', kind: 'barbell', sets: 2, step: 1, progression: { increase: 2.5 } },
      { id: 'row', name: 'Row', place: 'indoor', kind: 'machine', sets: 2, step: 5, progression: { increase: 2.5 } },
    ],
    ownPlates: [{ weight: 1.25, pairs: 1 }],
    gyms: [{ id: 'g', name: 'Gym', withOwnPlates: true, plates: [{ weight: 10, pairs: 1 }], bars: [{ id: 'bar', name: 'Olympic', weight: 20 }, { id: 'ez', name: 'EZ bar', weight: 10 }] }],
  }),
);

describe('setWithoutOwnPlates', () => {
  it('re-rounds a planned weight with only the gym plates', () => {
    const next = forget(session());
    expect(next.withoutOwnPlates).toBe(true);
    expect(next.slots[0].weight.bench).toBe(40);
    expect(next.slots[0].plan.bench).toMatchObject({ rounded: 40, cantLoadMore: true });
  });

  it('turning own plates back on restores the planned weight', () => {
    const back = sessionReducer(forget(session()), { type: 'setWithoutOwnPlates', value: false });
    expect(back.slots[0].weight.bench).toBe(42.5);
    expect(back.slots[0].plan.bench).toMatchObject({ rounded: 42.5, cantLoadMore: false });
  });

  it('keeps a weight the user typed in', () => {
    expect(forget(session({ weight: 41 })).slots[0].weight.bench).toBe(41);
  });

  it('leaves an exercise with a set done alone', () => {
    const next = forget(session({ sets: [true, false] }));
    expect(next.slots[0].weight.bench).toBe(42.5);
    expect(next.slots[0].plan.bench.rounded).toBe(42.5);
  });

  it('a bar change after leaving own plates at home rounds with the gym plates only', () => {
    // EZ bar 10 kg: gym's 10s alone reach at most 30 kg; with the own 1.25s, 32.5 kg.
    const next = sessionReducer(forget(session()), { type: 'setBar', slot: 0, barId: 'ez' });
    expect(next.slots[0].plan.bench).toMatchObject({ rounded: 30, cantLoadMore: true });
    expect(next.slots[0].weight.bench).toBe(30);
  });

  it('a bar change with own plates along rounds with them', () => {
    const next = sessionReducer(session(), { type: 'setBar', slot: 0, barId: 'ez' });
    expect(next.slots[0].plan.bench).toMatchObject({ rounded: 32.5, cantLoadMore: true });
  });

  it('leaves machine exercises alone', () => {
    const before = session();
    const next = forget(before);
    expect(next.slots[0].weight.row).toBe(30);
    expect(next.slots[0].plan.row).toBe(before.slots[0].plan.row);
  });
});

describe('toggleSet: results without a set done', () => {
  const tick = (s, index) => sessionReducer(s, { type: 'toggleSet', slot: 0, index });
  const outcomeOf = (s) => s.slots[0].outcome.bench;

  it('ticking every set chooses Go up; un-ticking them all clears it again', () => {
    let s = tick(tick(session(), 0), 1);
    expect(outcomeOf(s)).toBe('success');
    s = tick(tick(s, 0), 1);
    expect(outcomeOf(s)).toBeNull();
  });

  it('un-ticking one set keeps the result', () => {
    const s = tick(tick(tick(session(), 0), 1), 0);
    expect(outcomeOf(s)).toBe('success');
  });

  it('a Go down stays with no set done', () => {
    let s = sessionReducer(session({ sets: [true, false] }), { type: 'setOutcome', slot: 0, outcome: 'fail' });
    expect(outcomeOf(s)).toBe('fail');
    s = tick(s, 0);
    expect(outcomeOf(s)).toBe('fail');
  });
});

describe('toSavedSession', () => {
  const withSaveId = () => sessionReducer(null, { type: 'load', session: session({ sets: [true, true] }) });

  it('uses the same id every time the same workout is saved', () => {
    const s = withSaveId();
    expect(s.saveId).toBeTruthy();
    expect(toSavedSession(s).id).toBe(s.saveId);
    expect(toSavedSession(s).id).toBe(toSavedSession(s).id);
  });

  it('keeps a zero-set exercise only when it is a Go down', () => {
    const base = session();
    const withOutcome = (value) => ({ ...base, slots: [{ ...base.slots[0], outcome: { bench: value, row: null } }] });
    expect(toSavedSession(withOutcome('fail')).exercises).toHaveLength(1);
    expect(toSavedSession(withOutcome('success')).exercises).toHaveLength(0);
    expect(toSavedSession(withOutcome('neutral')).exercises).toHaveLength(0);
  });
});

describe('stepWeight', () => {
  it('on the grid: one step up or down', () => {
    expect(stepWeight(60, 5, 1)).toBe(65);
    expect(stepWeight(60, 5, -1)).toBe(55);
    expect(stepWeight(62.5, 2.5, 1)).toBe(65);
  });

  it('a suggested weight off the grid moves to the grid, not by a whole step', () => {
    expect(stepWeight(62.5, 5, 1)).toBe(65);
    expect(stepWeight(62.5, 5, -1)).toBe(60);
    expect(stepWeight(61.25, 2.5, 1)).toBe(62.5);
    expect(stepWeight(61.25, 2.5, -1)).toBe(60);
  });

  it('decimal steps without float drift, and never below 0', () => {
    expect(stepWeight(0.3, 0.1, 1)).toBe(0.4);
    expect(stepWeight(2, 5, -1)).toBe(0);
    expect(stepWeight(0, 5, -1)).toBe(0);
  });
});
