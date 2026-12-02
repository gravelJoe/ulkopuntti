// Pure logic for an in-progress workout: building it (with prefilled
// weights), updating it, and turning it into a saved session.
// All sets of an exercise use the same weight.

import { DEFAULT_WEIGHT } from '../config/workouts.js';
import { exerciseSets, getGym, holdWeeks, isBarbell, progressionOf } from '../program/store.js';
import { getSessionHistory, isGuest, lastWeightsFrom, recentSessionsFrom } from '../data/repository.js';
import { isHeldWeek, planFor, planUpcoming, plannedWeight, roundPlan } from './progression.js';
import { ctxFor } from './rounding.js';
import { isUsableCtx } from '../utils/plates.js';
import { DateTime } from 'luxon';
import { nowISO } from '../utils/dates.js';

export const slotOptions = (slot) => slot.options ?? slot.choice ?? [slot.exercise];

export function clampWeight(kg) {
  return Math.min(999, Math.max(0, Math.round(kg * 100) / 100));
}

/**
 * The next weight up (dir 1) or down (dir -1) on the step grid (multiples of
 * `step`). A weight off the grid, such as a suggested 62.5 kg with a 5 kg step,
 * moves to the nearest grid weight in that direction (65 or 60), so − and +
 * don't keep the odd half.
 */
export function stepWeight(kg, step, dir) {
  if (!(step > 0)) return clampWeight(kg);
  const steps = kg / step;
  const onGrid = Math.abs(steps - Math.round(steps)) < 1e-6;
  const index = onGrid ? Math.round(steps) + dir : dir > 0 ? Math.ceil(steps) : Math.floor(steps);
  return clampWeight(index * step);
}

const emptySets = (exerciseId) => Array(exerciseSets(exerciseId)).fill(false);
const mapOptions = (options, fn) => Object.fromEntries(options.map((id) => [id, fn(id)]));

/**
 * In-progress shape:
 * {
 *   workoutId, startedAt,
 *   saveId,               // id of the saved session: the same on every save attempt
 *   slots: [{
 *     options: ['multifit', 'row'],      // one entry for fixed exercises
 *     selected: 'multifit',
 *     weight:     { multifit: 40, row: 35 },
 *     sets:       { multifit: [true, false, …×5], row: [...] },
 *     lastWeight: { multifit: 40 | null, row: null },
 *     bar:        { multifit: null, row: null },          // barbell: bar id
 *     plan:       { multifit: Plan | null, … },           // indoor progression
 *     outcome:    { multifit: 'success'|'neutral'|'fail'|null, … },
 *     recent:     { multifit: [{ finishedAt, gymId, weight, done, total, outcome }], … }, // last 3 sessions, any gym
 *     noPlanOffline: false,                               // offline with no history cache
 *   }],
 *   progression: true,   // indoor session of a logged-in user (plans + result buttons)
 *   withoutOwnPlates: false, // own plates left at home today: round with the gym's plates only
 * }
 *
 * Plan = planFor() result + { increase, planned, rounded, cantLoadMore, offline }.
 * Drafts saved before progression existed have no plan/outcome/progression
 * fields; they read as "no plan" and work as before.
 */
/** The bar to start with: the one used last time at this gym (by name), else the gym's first bar. */
function initialBar(gym, lastBar) {
  const bars = gym?.bars ?? [];
  return (lastBar && bars.find((b) => b.name === lastBar.name)) ?? bars[0] ?? null;
}

/** Indoor session of a logged-in user: plans, result buttons, no auto-save. */
export const isProgressive = (state) => state?.progression ?? (state?.place === 'indoor' && !isGuest());

/** The plan for one exercise, rounded for this gym and bar (null if it has no progression). */
function makePlan(exerciseId, history, gymId, barId, offline, now, upcoming = false) {
  const settings = progressionOf(exerciseId);
  if (!settings) return null;
  const plan = (upcoming ? planUpcoming : planFor)({ exerciseId, progression: settings, holdWeeks: holdWeeks(), history, now });
  const ctx = ctxFor(exerciseId, gymId, barId);
  const { weight, cantLoadMore } = roundPlan(plan, settings.increase, ctx);
  return {
    ...plan,
    increase: settings.increase,
    planned: plannedWeight(plan, settings.increase),
    rounded: weight,
    cantLoadMore,
    offline,
    unrounded: !isUsableCtx(ctx), // no gym, bar or plates to round against
  };
}

/**
 * The plan for an exercise's next session, exactly as the workout card would
 * show it: the bar used last time at this gym (by name, else the gym's first),
 * then planFor + rounding. Shared by createSession and History → By exercise.
 * indoorHistory: indoor sessions, newest first. Returns { plan, barId }.
 * upcoming: plan the week after the newest trained week (History view) instead
 * of the next session (workout card, which repeats this week's weight).
 */
export function planNextTime(exerciseId, indoorHistory, gymId, lastBar, { offline = false, now = DateTime.now(), upcoming = false } = {}) {
  const barId = isBarbell(exerciseId) ? initialBar(getGym(gymId), lastBar)?.id ?? null : null;
  return { plan: makePlan(exerciseId, indoorHistory, gymId, barId, offline, now, upcoming), barId };
}

/** gymId: indoor gym (weights, bars and plates are per gym); null outdoors or if unknown. */
export async function createSession(workout, gymId = null) {
  const place = workout.place ?? 'outdoor';
  const history = await getSessionHistory();
  const { sessions } = history;
  // A server error is treated like offline: plans come from this phone's copy.
  const offline = history.offline || Boolean(history.error);
  const found = lastWeightsFrom(sessions, place, place === 'indoor' ? gymId : null);
  const last = (id) => found[id]?.weight ?? null;
  const gym = place === 'indoor' ? getGym(gymId) : null;
  const progression = place === 'indoor' && !isGuest();
  // Offline with no cached history: no plans this time; weights start at the default.
  const noPlanOffline = progression && sessions === null;
  const indoorHistory = progression && sessions ? sessions.filter((s) => s.place === 'indoor') : [];
  const now = DateTime.now();

  return {
    workoutId: workout.id,
    place,
    gymId: place === 'indoor' ? gymId : null,
    withoutOwnPlates: false,
    startedAt: nowISO(),
    saveId: newId(), // the saved session's id (same on every save attempt)
    progression,
    slots: workout.slots.map((slot) => {
      const options = slotOptions(slot);
      // Barbell exercises: chosen bar id (per exercise), null otherwise.
      const bar = mapOptions(options, (id) => (isBarbell(id) ? initialBar(gym, found[id]?.bar)?.id ?? null : null));
      const plan = mapOptions(options, (id) =>
        progression && sessions ? planNextTime(id, indoorHistory, gymId, found[id]?.bar, { offline, now }).plan : null,
      );
      return {
        options,
        selected: options[0],
        weight: mapOptions(options, (id) => plan[id]?.rounded ?? (noPlanOffline ? DEFAULT_WEIGHT : last(id) ?? DEFAULT_WEIGHT)),
        sets: mapOptions(options, emptySets),
        lastWeight: mapOptions(options, last),
        bar,
        plan,
        outcome: mapOptions(options, () => null),
        // Last 3 sessions at this place, any gym (none for guests): the History bar and "Last time".
        recent: mapOptions(options, (id) => (isGuest() ? [] : recentSessionsFrom(sessions, id, place))),
        noPlanOffline,
      };
    }),
  };
}

function updateSlot(state, slotIndex, fn) {
  return { ...state, slots: state.slots.map((slot, i) => (i === slotIndex ? fn(slot) : slot)) };
}

export function sessionReducer(state, action) {
  switch (action.type) {
    case 'load':
      // Older drafts have no saveId: give them one now, so every save of this workout uses it.
      return action.session && !action.session.saveId ? { ...action.session, saveId: newId() } : action.session;

    case 'select':
      return updateSlot(state, action.slot, (slot) => ({ ...slot, selected: action.exerciseId }));

    case 'setBar':
      return updateSlot(state, action.slot, (slot) => {
        const id = slot.selected;
        const next = { ...slot, bar: { ...(slot.bar ?? {}), [id]: action.barId } };
        // Re-round the planned weight for the new bar — only before any set is
        // done, and only if the weight is still the one the plan gave (keep hand-edits).
        const plan = slot.plan?.[id];
        if (plan?.base == null || slot.sets[id].some(Boolean)) return next;
        const r = roundPlan(plan, plan.increase, ctxFor(id, state.gymId, action.barId, { withoutOwn: state.withoutOwnPlates }));
        return {
          ...next,
          weight: slot.weight[id] === plan.rounded ? { ...slot.weight, [id]: r.weight } : slot.weight,
          plan: { ...slot.plan, [id]: { ...plan, rounded: r.weight, cantLoadMore: r.cantLoadMore } },
        };
      });

    case 'setOutcome':
      return updateSlot(state, action.slot, (slot) => ({
        ...slot,
        outcome: { ...(slot.outcome ?? {}), [slot.selected]: action.outcome },
      }));

    case 'setWithoutOwnPlates': {
      // Own plates in or out: re-round every barbell plan that has no set done
      // yet. Same rule as a bar change: the weight follows only if it is still
      // the one the plan gave (hand-edited weights are kept).
      const withoutOwn = action.value;
      return {
        ...state,
        withoutOwnPlates: withoutOwn,
        slots: state.slots.map((slot) => {
          let { weight, plan } = slot;
          for (const id of slot.options) {
            const p = plan?.[id];
            if (!isBarbell(id) || p?.base == null || slot.sets[id].some(Boolean)) continue;
            const r = roundPlan(p, p.increase, ctxFor(id, state.gymId, slot.bar?.[id] ?? null, { withoutOwn }));
            if (weight[id] === p.rounded) weight = { ...weight, [id]: r.weight };
            plan = { ...plan, [id]: { ...p, rounded: r.weight, cantLoadMore: r.cantLoadMore } };
          }
          return weight === slot.weight && plan === slot.plan ? slot : { ...slot, weight, plan };
        }),
      };
    }

    case 'setWeight':
      return updateSlot(state, action.slot, (slot) => ({
        ...slot,
        weight: { ...slot.weight, [slot.selected]: action.weight },
      }));

    case 'toggleSet':
      return updateSlot(state, action.slot, (slot) => {
        const id = slot.selected;
        const sets = slot.sets[id].map((done, i) => (i === action.index ? !done : done));
        const next = { ...slot, sets: { ...slot.sets, [id]: sets } };
        // All sets done and no result chosen yet → Go up, or Keep in a held week
        // (it can still be changed). Un-ticking a set leaves the result as it
        // is, except that with no set left done only a Go down stays: a Go up
        // or Repeat for a weight that wasn't lifted must not move next week.
        if (isProgressive(state) && sets.every(Boolean) && !slot.outcome?.[id]) {
          const held = isHeldWeek(slot.plan?.[id]?.holdWeek, slot.plan?.[id]?.holdWeeks);
          next.outcome = { ...(slot.outcome ?? {}), [id]: held ? 'neutral' : 'success' };
        } else if (!sets.some(Boolean) && slot.outcome?.[id] && slot.outcome[id] !== 'fail') {
          next.outcome = { ...slot.outcome, [id]: null };
        }
        return next;
      });

    default:
      return state;
  }
}

/** { done, total } across the selected exercise of every slot. */
export function progress(state) {
  let done = 0;
  let total = 0;
  for (const slot of state.slots) {
    const sets = slot.sets[slot.selected];
    total += sets.length;
    done += sets.filter(Boolean).length;
  }
  return { done, total };
}

/** Anything to save: a set ticked or a result chosen. */
export function hasProgress(state) {
  return progress(state).done > 0 || state.slots.some((slot) => Boolean(slot.outcome?.[slot.selected]));
}

/** Exercise ids that have some (not all) sets ticked but no result chosen. */
export function missingOutcomes(state) {
  if (!isProgressive(state)) return [];
  return state.slots
    .filter((slot) => {
      const sets = slot.sets[slot.selected];
      return sets.some(Boolean) && !sets.every(Boolean) && !slot.outcome?.[slot.selected];
    })
    .map((slot) => slot.selected);
}

/** The first set that isn't done yet: { slot, index }, or null when all are done. */
export function nextSet(state) {
  for (let s = 0; s < state.slots.length; s++) {
    const index = state.slots[s].sets[state.slots[s].selected].indexOf(false);
    if (index >= 0) return { slot: s, index };
  }
  return null;
}

function newId() {
  // crypto.randomUUID needs HTTPS; plain-HTTP LAN dev doesn't have it.
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * The saved shape:
 * { id, workoutId, place, gymId, startedAt, finishedAt,
 *   exercises: [{ exerciseId, weight, sets: [true, true, …], bar?, outcome? }] }
 * Exercises with no sets done are left out (so they don't affect prefill),
 * except a Go down without lifting it once (the only result that counts
 * without a set). The id is the session's saveId when it has one, so saving
 * the same workout again (a retry, or a re-tick during a slow save) updates
 * the same entry instead of adding a second one.
 */
export function toSavedSession(state) {
  return {
    id: state.saveId ?? newId(),
    workoutId: state.workoutId,
    place: state.place ?? 'outdoor',
    gymId: state.gymId ?? null,
    startedAt: state.startedAt,
    finishedAt: nowISO(),
    exercises: state.slots
      .map((slot) => {
        const bar = getGym(state.gymId)?.bars.find((b) => b.id === slot.bar?.[slot.selected]);
        let outcome = slot.outcome?.[slot.selected] ?? null;
        // In a held week Go up and Keep have the same effect: save it as Keep.
        const plan = slot.plan?.[slot.selected];
        if (outcome === 'success' && isHeldWeek(plan?.holdWeek, plan?.holdWeeks)) outcome = 'neutral';
        return {
          exerciseId: slot.selected,
          weight: slot.weight[slot.selected],
          sets: slot.sets[slot.selected],
          ...(bar ? { bar: { name: bar.name, weight: bar.weight } } : {}),
          ...(outcome ? { outcome } : {}),
        };
      })
      .filter((ex) => ex.sets.some(Boolean) || ex.outcome === 'fail'),
  };
}
