// Test helpers: an in-memory "server" adapter, and loading a program into the
// real store through it.
import { setAdapter } from '../data/repository.js';
import { saveProgram } from '../program/store.js';

/** A logged-in adapter that echoes what it is sent. Override any method. */
export function fakeAdapter(overrides = {}) {
  return {
    isGuest: false,
    getProgram: async () => null,
    saveProgram: async (p) => p,
    listSessions: async () => [],
    getSession: async () => null,
    saveSession: async (s) => s,
    deleteSession: async () => {},
    ...overrides,
  };
}

/** A program with indoor gyms and exercises; anything given overrides the defaults. */
export function loadProgram({ gyms = [], ownPlates = [], exercises = [] } = {}, scope = 'user:test') {
  setAdapter(fakeAdapter(), scope);
  return saveProgram({ exercises, workouts: [], gyms, ownPlates, trainingMode: 'indoor' });
}
