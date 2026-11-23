// Test helper: load a program into the real store without a server.
// A test file using this must first mock '../data/repository.js' so that
// putProgram echoes the program and cacheProgram does nothing (vi.mock is
// hoisted, so the factory has to be written in the test file itself).
import { saveProgram } from '../program/store.js';

/** A program with indoor gyms and exercises; anything given overrides the defaults. */
export function loadProgram({ gyms = [], ownPlates = [], exercises = [] } = {}) {
  return saveProgram({ exercises, workouts: [], gyms, ownPlates, trainingMode: 'indoor' });
}
