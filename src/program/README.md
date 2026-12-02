# program

## Overview

Client-side stores for the user's training program and current training place. `store.js` holds the program (exercise library, workouts, gyms, plates, training mode). It is loaded from the server, cached on the device, and starts from the default in `src/config/workouts.js`. `place.js` works out whether the user is training outdoors or indoors, and at which gym. Both stores work with React through `useSyncExternalStore`. The program itself lives in the TanStack Query cache under `['program', scope]`; `store.js` mirrors the current account's entry so its getters stay synchronous for non-React code (`session.js`, `place.js`).

## Interface

- `store.js`
  - Program shape: `{ exercises: [{ id, name, place, kind, sets, step, archived? }], workouts: [{ id, name, badge, place, weekday, slots: [{ options }], archived? }], gyms: [{ id, name, lat?, lon?, radius, autoDetect, withOwnPlates, plates, bars }], ownPlates: [{ weight, pairs }], trainingMode, holdWeeks, alarmTune, ringWhenSilent }`. Exercises may also have `restSeconds` (`null` or 30–600 s in steps of 15).
  - Constants: `WEEKDAYS`, `PLACES`.
  - State: `getProgram()`, `subscribeProgram(fn)`, `useProgram()`.
  - Readers: `activeExercises()`, `activeExercisesAt(place)`, `activeWorkouts()`, `activeWorkoutsAt(place)`, `getWorkout(id)`, `getExercise(id)`, `exerciseName(id)`, `exerciseStep(id)`, `exerciseSets(id)`, `isBarbell(id)`, `workoutBadge(id)`, `slotLabel(slot)`, `slotSummary(workout)`, `workoutPlace(w)`, `workoutForDay(date, place)`, `weekdayName(value)`, `indoorGyms()`, `getGym(id)`, `ownPlates()`, `platesAt(gym, { withoutOwn })` (the gym's plates, plus the own plates when `withOwnPlates` is on and `withoutOwn` is not set; pairs of the same weight are added), `hasLocation(gym)`, `detectableGyms()` (gyms with a location and `autoDetect` on; used by `place.js`), `trainingMode()`, `holdWeeks()`, `alarmTune()`, `ringWhenSilent()`, `exerciseRestSeconds(id)` (the exercise's own rest, or `null`; the caller falls back to `getRestSeconds()`).
  - Helpers: `defaultProgram()`, `newId(prefix)`.
  - Loading and saving: `refreshProgram()`, `programLoaded(ms = 3000)`, `useProgramReady()` (false until the program has loaded from the server or `programLoaded` gave up; editors wait for it), `saveProgram(next)`.
- `place.js`
  - State `{ place, source, gym, gymId }`. `place` is `'outdoor' | 'indoor'`. `source` is one of `'last' | 'setting' | 'detected' | 'unavailable' | 'no-gyms' | 'chosen'`.
  - `getPlaceState()`, `subscribePlace(fn)`, `usePlace()`.
  - `markAtGym(gymId, name, source = 'detected')`, `detectPlaceOnLaunch()`, `resetPlace()`.

## Invariants

- Every program passes through `normalize` before it becomes the in-memory program (the device cache keeps the raw server copy and is normalized when read). It fills defaults (`place: 'outdoor'`, `kind: 'machine'`, gym `radius: 200`, `withOwnPlates: false` and `autoDetect: true` (an old `plateSource` field is dropped, not migrated), `plates: []`, `bars: []`, `lat`/`lon: null`, `ownPlates: []`, `trainingMode: 'outdoor'`, `holdWeeks`, `alarmTune: 'beep'` unless it is a string, `ringWhenSilent: true` unless it is a boolean). An unknown tune id is kept, so an older app never resets a newer tune; it plays as `beep`. A copy made for the other place keeps every field except `progression`, `restSeconds` included. It also makes sure each active workout only uses exercises from its own place. An exercise used only at another place is moved there. One used at both places gets a copy with id `${id}_${place}` (cut to 40 characters), and the slots are remapped to it. An existing exercise with that id is reused only if it is at that place and not archived; otherwise the copy gets `${id}_${place}_2` (then `_3`, …).
- "Deleting" an exercise or workout sets `archived`. `getWorkout` and `getExercise` still return archived items, so History and drafts can show old names. The `active*` readers leave them out.
- `exerciseName`, `workoutBadge`, `exerciseStep`, and `exerciseSets` fall back to the id, `WEIGHT_STEP`, or `SETS_PER_EXERCISE` when the id is unknown.
- `refreshProgram` seeds the account's cache entry from the phone's copy (or `defaultProgram()`) if it has none, then fetches. The query and the save capture the adapter and scope when they start, so an account switch never writes into the other account. If the request fails (offline) or the server returns `null`, the local copy stays.
- A fetch that started before a save is dropped when it answers (a per-account save counter), so a slow GET can never put back the program from before a save.
- `saveProgram` is optimistic: it shows the normalized program at once. Saves of one account run one after another (TanStack mutation `scope`). On success the server's answer becomes the confirmed program and is cached on the phone; a failed save rolls back to the last confirmed program, unless a later save of the same account is still pending (its newer change stays on screen). Nothing is shown, cached or rolled back if the account changed meanwhile.
- `detectPlaceOnLaunch` runs detection once per launch and account. `resetPlace()` starts over. Each run has a generation: a reset, `markAtGym`, `markOutdoor` or a newer run makes an older run write nothing, so a late GPS answer never overrides a newer state or another account. Detection waits for `programLoaded()` first, and runs again when the program later changes the training mode or the gyms (for example the real program arriving after `programLoaded` gave up).
- Place rules: `trainingMode` `'outdoor'` means always outdoors and location is never requested. `'indoor'` means always indoors (`source: 'setting'`). With no gyms, `gymId` is `null`. With one gym, that gym is used. With several, GPS chooses if the gyms have locations; otherwise, or if GPS fails, `gymId` stays `null` and the workout screen asks. `'both'` uses GPS to check whether the user is within `radius` of a gym; if none is in range, the place is outdoors (`source: 'detected'`). Without any located gyms, the place is outdoors. In `'both'`, if GPS fails, the last known place is kept and `source` becomes `'unavailable'`.

## Side Effects

- `store.js`: reads and writes the `queryClient` cache (`src/data/queryClient.js`), calls the active adapter's `getProgram`/`saveProgram` through `currentAccount()`, and `loadCachedProgram`/`cacheProgram` from `src/data/repository.js` for the copy on the phone. When the module loads, it shows `defaultProgram()` and subscribes to the query cache.
- `place.js`: subscribes to program changes (see above).
- `place.js`: reads and writes `localStorage` key `puntti.place.v1:<scope>` with the last place. Calls `getPosition` from `src/utils/geo.js` (browser geolocation, 5000 ms timeout). The position stays on the device.

## Verification

- `npm test`: `store.test.js` (plates, gym defaults, save/fetch races, rollback, serial saves, account switch mid-save, `normalize` move/copy/collision) and `place.test.js` (detection, stale GPS answers after a reset or a chosen gym, re-detection on a mode change and on a late program).
