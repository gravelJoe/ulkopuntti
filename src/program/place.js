// Where the user is training right now: 'outdoor' or 'indoor'.
//
// Settings → "Where do you train?":
//   Outdoor / Indoor → always that place; location is never requested.
//   Both             → once per app launch the phone is located (on the
//                      device only) and matched against the user's indoor gyms.
// Indoors we also need to know WHICH gym (plates, bars, weights are per gym):
// one gym → that one; several → GPS if they have locations, else the
// workout screen asks.

import { useSyncExternalStore } from 'react';
import { currentScope } from '../data/repository.js';
import { distanceMeters, getPosition } from '../utils/geo.js';
import { detectableGyms, indoorGyms, programLoaded, subscribeProgram, trainingMode } from './store.js';

const key = () => `puntti.place.v1:${currentScope()}`;

function readLast() {
  try {
    return localStorage.getItem(key()) === 'indoor' ? 'indoor' : 'outdoor';
  } catch {
    return 'outdoor';
  }
}

// source: 'last' (not checked yet) | 'setting' | 'detected' | 'unavailable' | 'no-gyms' | 'chosen'
// gymId: the indoor gym we're at, or null if unknown (the workout screen then asks).
let state = { place: 'outdoor', source: 'last', gym: null, gymId: null };
const listeners = new Set();

function setState(patch) {
  state = { ...state, ...patch };
  try {
    localStorage.setItem(key(), state.place);
  } catch {
    /* ignore */
  }
  listeners.forEach((fn) => fn());
}

export const getPlaceState = () => state;

export function subscribePlace(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** { place, source, gym, gymId } — re-renders on change. */
export function usePlace() {
  return useSyncExternalStore(subscribePlace, getPlaceState);
}

// Each detection run has a generation. Anything newer — a reset, the user
// picking a gym, a new run — bumps it, and an older run then writes nothing
// (its GPS answer can arrive seconds later, e.g. after logging out).
let generation = 0;
let launchDetection = null;
let basis = null; // what the last run went by: see programBasis()

/** The program facts detection depends on, per account. */
const programBasis = () => ({
  scope: currentScope(),
  key: JSON.stringify([trainingMode(), indoorGyms().map((g) => [g.id, g.lat, g.lon, g.radius, g.autoDetect])]),
});

/** After adding a gym "here", or picking one on the workout screen. A running detection can't override it. */
export function markAtGym(gymId, name, source = 'detected') {
  generation++;
  launchDetection = Promise.resolve('indoor');
  basis = programBasis();
  setState({ place: 'indoor', source, gym: name, gymId });
}

/** Dev panel: pretend to be outdoors (until the next reload / launch detection). */
export function markOutdoor() {
  generation++;
  launchDetection = Promise.resolve('outdoor');
  setState({ place: 'outdoor', source: 'chosen', gym: null, gymId: null });
}

/** Works out the place (and indoor gym) once per launch and per account. */
export function detectPlaceOnLaunch() {
  launchDetection ??= detect(++generation);
  return launchDetection;
}

/** Account or setting changed: start over. */
export function resetPlace() {
  generation++;
  launchDetection = null;
  basis = null;
  state = { place: readLast(), source: 'last', gym: null, gymId: null };
  listeners.forEach((fn) => fn());
}

// The program changed the facts a finished or running detection went by:
// the training mode was changed, or the real program arrived after
// detection gave up waiting for it (first login on a slow network). Work
// the place out again. An account switch is left to auth.js (resetPlace).
subscribeProgram(() => {
  if (!basis) return;
  const now = programBasis();
  if (now.scope !== basis.scope || now.key === basis.key) return;
  resetPlace();
  detectPlaceOnLaunch();
});

/** The gym (with a saved location) we're inside, or null. Throws if location is unavailable. */
async function nearestGym(gyms) {
  const here = await getPosition(5000);
  return (
    gyms
      .map((g) => ({ g, d: distanceMeters(here, g) }))
      .filter(({ g, d }) => d <= g.radius)
      .sort((a, b) => a.d - b.d)[0]?.g ?? null
  );
}

async function detect(run) {
  await programLoaded();
  if (run !== generation) return state.place;
  basis = programBasis();
  // From here on, a newer run or the user's own choice wins: write nothing then.
  const set = (patch) => run === generation && setState(patch);
  const mode = trainingMode();
  const gyms = indoorGyms();
  const locatable = detectableGyms(); // a location, and detection not turned off

  if (mode === 'outdoor') {
    set({ place: 'outdoor', source: 'setting', gym: null, gymId: null });
    return state.place;
  }

  if (mode === 'indoor') {
    // Always indoors — only the gym needs working out.
    if (gyms.length === 1) {
      set({ place: 'indoor', source: 'setting', gym: gyms[0].name, gymId: gyms[0].id });
    } else {
      set({ place: 'indoor', source: 'setting', gym: null, gymId: null });
      if (locatable.length) {
        try {
          const g = await nearestGym(locatable);
          if (g) set({ gym: g.name, gymId: g.id, source: 'detected' });
        } catch {
          /* unknown — the workout screen will ask */
        }
      }
    }
    return state.place;
  }

  // 'both': indoors only if we're at one of the gyms.
  if (locatable.length === 0) {
    set({ place: 'outdoor', source: 'no-gyms', gym: null, gymId: null });
    return state.place;
  }
  try {
    const g = await nearestGym(locatable);
    set(g ? { place: 'indoor', source: 'detected', gym: g.name, gymId: g.id } : { place: 'outdoor', source: 'detected', gym: null, gymId: null });
  } catch {
    set({ source: 'unavailable', gym: null, gymId: null }); // keep the last known place
  }
  return state.place;
}
