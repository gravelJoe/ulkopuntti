import { describe, expect, it } from 'vitest';
import { DateTime } from 'luxon';
import { planFor, planUpcoming, plannedWeight, roundPlan, weeklyHistory } from './progression.js';

// Weeks start on Monday. 2026-11-02 is a Monday.
const week = (n, day = 3) => DateTime.fromISO('2026-11-02T18:00:00').plus({ weeks: n, days: day - 1 });
const iso = (dt) => dt.toUTC().toISO();

/** One indoor session of squat; newest-first history is built by the caller. */
const squat = (n, weight, outcome, { day = 3, sets = [true, true, true] } = {}) => ({
  id: `s${n}-${day}`,
  place: 'indoor',
  finishedAt: iso(week(n, day)),
  exercises: [{ exerciseId: 'squat', weight, sets, ...(outcome ? { outcome } : {}) }],
});
const newestFirst = (...sessions) => sessions.sort((a, b) => (a.finishedAt < b.finishedAt ? 1 : -1));
const plan = (history, now, extra = {}) =>
  planFor({ exerciseId: 'squat', progression: { increase: 1 }, holdWeeks: 2, history: newestFirst(...history), now, ...extra });

// CUJ 2's gym: 20 kg bar, smallest plate 1.25 kg.
const GYM = {
  kind: 'barbell',
  bar: 20,
  plates: [20, 10, 5, 2.5, 1.25].map((weight) => ({ weight, pairs: 4 })),
};

describe('planFor: CUJ 2 (a Go down week steps back and holds)', () => {
  const w0 = squat(0, 60, 'fail');

  it('week 1: down from 60, rounded to 57.5 (heaviest loadable ≤ 59), hold 1 of 2', () => {
    const p = plan([w0], week(1));
    expect(p).toMatchObject({ base: 60, action: 'down', holdWeek: 1, reason: 'Hold 1 of 2', source: 'replay' });
    expect(roundPlan(p, 1, GYM).weight).toBe(57.5);
  });

  it('week 2: the Go up of week 1 is ignored while holding: 57.5 again, hold 2 of 2', () => {
    const p = plan([w0, squat(1, 57.5, 'success')], week(2));
    expect(p).toMatchObject({ base: 57.5, action: 'same', holdWeek: 2, reason: 'Hold 2 of 2' });
    expect(roundPlan(p, 1, GYM).weight).toBe(57.5);
  });

  it('week 3: the last hold week counts: up to 60 (smallest loadable ≥ 58.5)', () => {
    const p = plan([w0, squat(1, 57.5, 'success'), squat(2, 57.5, 'success')], week(3));
    expect(p).toMatchObject({ base: 57.5, action: 'up', holdWeek: 0, reason: 'Went up last time' });
    expect(roundPlan(p, 1, GYM)).toEqual({ weight: 60, cantLoadMore: false });
  });

  it('a Go down inside a hold starts the hold over', () => {
    const p = plan([w0, squat(1, 57.5, 'fail')], week(2));
    expect(p).toMatchObject({ base: 57.5, action: 'down', holdWeek: 1 });
  });
});

describe('planFor: other rules', () => {
  it('hold 0: the week after a Go down can go up again', () => {
    const p = plan([squat(0, 60, 'fail'), squat(1, 59, 'success')], week(2), { holdWeeks: 0 });
    expect(p).toMatchObject({ base: 59, action: 'up', holdWeek: 0 });
  });

  it('hold 1 behaves like no hold (no hold wording)', () => {
    const p = plan([squat(0, 60, 'fail'), squat(1, 59, 'success')], week(2), { holdWeeks: 1 });
    expect(p).toMatchObject({ action: 'up', reason: 'Went up last time' });
  });

  it('the latest session of a week decides it', () => {
    const p = plan([squat(0, 60, 'success', { day: 1 }), squat(0, 60, 'neutral', { day: 4 })], week(1));
    expect(p).toMatchObject({ action: 'same', reason: 'Repeated last time' });
  });

  it('already trained this week: same weight, no move inside the week', () => {
    const p = plan([squat(0, 60, 'success'), squat(1, 61, 'success', { day: 1 })], week(1, 4));
    expect(p).toMatchObject({ base: 61, action: 'same', sameWeek: true, source: 'sameWeek' });
  });

  it('weeks without training are skipped (no extra step, no hold progress)', () => {
    const p = plan([squat(0, 60, 'success')], week(5));
    expect(p).toMatchObject({ base: 60, action: 'up' });
  });

  it('a session dated in the future (wrong phone clock) is ignored', () => {
    const p = plan([squat(0, 60, 'success'), squat(9, 99, 'success')], week(1));
    expect(p).toMatchObject({ base: 60, action: 'up' });
  });

  it('a planned weight set in Settings after the latest session wins', () => {
    const p = plan([squat(0, 60, 'success')], week(1), {
      progression: { increase: 1, anchor: { weight: 50, at: iso(week(0, 5)) } },
    });
    expect(p).toMatchObject({ base: 50, action: 'same', source: 'anchor' });
  });

  it('an older Settings weight loses to a newer session', () => {
    const p = plan([squat(1, 60, 'success')], week(2), {
      progression: { increase: 1, anchor: { weight: 50, at: iso(week(0)) } },
    });
    expect(p.source).toBe('replay');
  });

  it('nothing counted yet: the latest lifted weight is the start, else the default', () => {
    expect(plan([squat(0, 42, null)], week(1))).toMatchObject({ base: 42, source: 'start' });
    expect(plan([squat(0, 42, null, { sets: [false] })], week(1)).source).toBe('start');
    expect(plan([], week(1)).base).toBeGreaterThan(0);
  });

  it('a zero-set Go down counts (a "couldn\'t lift it once" week)', () => {
    const p = plan([squat(0, 60, 'fail', { sets: [false, false, false] })], week(1));
    expect(p).toMatchObject({ base: 60, action: 'down' });
  });
});

describe('plannedWeight and roundPlan', () => {
  it('up adds the increase, down takes 1 kg, never below 0', () => {
    expect(plannedWeight({ base: 60, action: 'up' }, 2.5)).toBe(62.5);
    expect(plannedWeight({ base: 60, action: 'down' }, 2.5)).toBe(59);
    expect(plannedWeight({ base: 0.5, action: 'down' }, 2.5)).toBe(0);
  });

  it('down never goes below the bar', () => {
    expect(roundPlan({ base: 20.5, action: 'down' }, 1, GYM).weight).toBe(20);
    expect(roundPlan({ base: 15, action: 'down' }, 1, GYM).weight).toBe(20); // hand-edited below the bar
  });

  it("up that can't be loaded keeps the nearest weight and says so", () => {
    const small = { kind: 'barbell', bar: 20, plates: [{ weight: 10, pairs: 1 }] };
    expect(roundPlan({ base: 40, action: 'up' }, 2.5, small)).toEqual({ weight: 40, cantLoadMore: true });
  });

  it('machines round to the step', () => {
    expect(roundPlan({ base: 40, action: 'up' }, 1, { kind: 'machine', step: 5 }).weight).toBe(45);
  });

  it('no gym to round for: the planned weight as is', () => {
    expect(roundPlan({ base: 40, action: 'up' }, 1, null)).toEqual({ weight: 41, cantLoadMore: false });
  });
});

describe('planUpcoming and weeklyHistory', () => {
  it('planUpcoming: trained this week → the plan for next week', () => {
    const history = newestFirst(squat(0, 60, 'success'), squat(1, 61, 'success', { day: 1 }));
    const p = planUpcoming({ exerciseId: 'squat', progression: { increase: 1 }, holdWeeks: 2, history, now: week(1, 4) });
    expect(p).toMatchObject({ base: 61, action: 'up' });
  });

  it('weeklyHistory: one row per counted week, newest first, with its effect', () => {
    const history = newestFirst(squat(0, 60, 'fail'), squat(1, 57.5, 'success'), squat(1, 57.5, null, { day: 1 }));
    const rows = weeklyHistory({ exerciseId: 'squat', holdWeeks: 2, increase: 1, history, now: week(2) });
    expect(rows.map((r) => r.week)).toEqual(['2026-11-09', '2026-11-02']);
    expect(rows[0]).toMatchObject({ outcome: 'success', holdWeek: 1, extraSessions: 1 });
    expect(rows[0].effect).toMatchObject({ action: 'same', holdNext: 2 });
    expect(rows[1].effect).toMatchObject({ action: 'down', next: 59, change: -1, holdNext: 1 });
  });
});
