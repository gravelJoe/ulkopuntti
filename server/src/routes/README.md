# routes

## Overview
Express routers for the JSON API. `../index.js` mounts them under `/api/auth`, `/api/workouts` and `/api/program`.

## Interface
- `auth.js` (default export `Router`)
  - `POST /login`: body `{ username, password }`. Returns `{ token, user }`, or 401 for bad credentials, or 429 when locked.
  - `POST /password` (`requireAuth`): body `{ currentPassword, newPassword }`. Returns `{ ok: true, token }`: the user's `tokenVersion` goes up (every other login ends) and `token` is the new one for this device. Returns 400 when the current password is wrong, the new one is not 8–200 characters, or the new one is unchanged; 429 when the username is locked; 401 `Account not found` if the user no longer exists.
  - `GET /me` (`requireAuth`): returns `{ user }`, or 401 `Account not found` if the user no longer exists.
- `workouts.js` (default export `Router`; every route uses `requireAuth`)
  - `GET /`: returns `{ workouts }`, newest `finishedAt` first, at most 1000.
  - `GET /:id`: looks up by `clientId` and returns `{ workout }` or 404.
  - `POST /`: body `{ id, workoutId, place, gymId, startedAt, finishedAt, exercises }`, checked by `readWorkout` in `workoutInput.js` before the database: 400 unless `id` matches `CLIENT_ID_PATTERN` (1–64 of `A-Za-z0-9_-`), `workoutId` is a 1–40 character string and both dates parse. (Mongoose update validators skip fields missing from the update, so without this a workout with no dates could be stored and break every later `GET /`.) Upserts by `{ userId, clientId: id }` and returns `201 { workout }`, also when it updated an existing workout.
  - `DELETE /:id`: returns 204.
- `program.js` (default export `Router`; every route uses `requireAuth`)
  - `GET /`: returns `{ program }`. `program` is `null` until the user's first save; the client then uses its default program.
  - `PUT /`: validates the body with `clean()`, then upserts the user's `Program` and returns `{ program }`.
- Dependencies: [models](../models/README.md) and [middleware](../middleware/README.md).

## Invariants
- No public sign-up. Accounts are created with `npm run user -- <username>` (`server/scripts/user.js`).
- Login lockout: after `MAX_FAILURES` (10) attempts without a success within `WINDOW_MS` (15 minutes, counted from the first, not sliding), that username gets 429. An attempt is counted before the password check, so parallel requests can't all pass the lock. `POST /password` attempts count too. The counter lives in an in-memory `Map` for each process and is cleared for a username by a successful login or a correct current password. A username that doesn't match `USERNAME_PATTERN` is rejected with 401 without touching the `Map`, and above `MAX_TRACKED` (10 000) entries the expired ones are removed.
- Login runs `bcrypt.compare` against `DUMMY_HASH` when the username does not exist, so an unknown user takes as long to reject as a wrong password.
- A wrong current password on `POST /password` returns 400, not 401, so the client does not log the user out.
- Every workout and program query is filtered by `req.userId`. A `userId` sent by the client is never used, and only whitelisted fields are copied.
- `workouts.js` `POST /` sets `runValidators: true`, so the `Workout` schema limits also apply on upsert.
- Limits enforced by `program.js` `clean()`:
  - IDs must match `/^[A-Za-z0-9_-]{1,40}$/` and be unique within their list.
  - At most 300 exercises, 50 workouts and 20 gyms.
  - Exercise `sets` must be 1–10 and `step` must be 0.25–50.
  - Among non-archived workouts, each place can have at most one workout per `weekday` (0–6).
  - A non-archived workout's slots may only use exercises from the same `place`.
  - At most 20 slots per workout; each slot has 1–6 options, and every option must be a known exercise (also in archived workouts). Archived workouts get `weekday: null`.
  - Names: exercise, workout and gym 1–40 characters, badge 1–3, bar name 1–30.
  - Gym `radius` must be 50–2000 m (default 200), `lat`/`lon` within ±90/±180 when given, at most 10 bars per gym, bar weight 0–100 kg.
  - Plate weights must be greater than 0, at most 50 kg and a multiple of 0.05, with 0–30 pairs per size, no duplicate sizes and at most 20 sizes per list.
  - Missing or invalid values fall back to `place: 'outdoor'`, `kind: 'machine'`, gym `withOwnPlates: false` and `autoDetect: true`, `trainingMode: 'outdoor'`.
  - Rest alarm fields never cause a 400, because a save replaces the whole program: an exercise `restSeconds` that isn't a whole number 30–600 in steps of 15 becomes `null` (these limits mirror `src/data/preferences.js`); an `alarmTune` that doesn't match the ID pattern becomes `'beep'` (any id-like string is stored, so a new tune needs no server change); a non-boolean `ringWhenSilent` becomes `true`.
  - Unknown fields are dropped.
- Validation failures throw errors with `status = 400` and `expose = true`. The error handler in `../index.js` returns these as JSON.

## Side Effects
- Reads and writes the MongoDB `User`, `Workout` and `Program` collections. This includes upserts, `deleteOne`, and password hash updates through `bcrypt.hash`.
- Keeps in-memory login-failure state in `failures` in `auth.js`.

## Verification
- `npm test` (from the repo root) runs `workoutInput.test.js`. There are no route tests against a database; run `npm run dev --prefix server` and try the routes by hand.
