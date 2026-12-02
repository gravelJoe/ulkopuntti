# Data Layer

## Overview

Data access for the frontend: login state, the API client, workout and program
storage, and device-local preferences. `repository.js` is the only module the
UI should use to read or write workout data. It sends finished workouts and the
program to the active storage adapter (server or guest). Server data lives in
the TanStack Query cache (`queryClient.js`), keyed by account scope, with a
copy in `localStorage` for offline use. The in-progress workout (draft) and the
finished-today marker stay in `localStorage` only, scoped per account.
`auth.js` keeps track of who is logged in and switches the adapter when that
changes.

## Interface

### `repository.js`: workout and program data

- `setAdapter(next, nextScope)`: set the active adapter and the storage scope
  (`'guest'` or `user:<id>`), and seed that account's sessions from the phone's
  copy. Only `auth.js` calls this.
- `isGuest()`, `currentScope()`, `currentAccount()` (`{ adapter, scope }`, to
  capture before an `await`)
- Program copy on the phone (the query itself is in `src/program/store.js`):
  `loadCachedProgram(scope)`, `cacheProgram(program, scope)` (never for guests)
- Finished workouts: `sessionsQuery(account)` (query options for
  `['sessions', scope]`, newest first; used by `useSessions`),
  `getSessionHistory()` → `{ sessions, offline, error }`, `saveSession(session)`,
  `deleteSession(id)`. Saving or deleting updates the cached list and the
  phone's copy at once.
- Draft (in `localStorage`): `loadDraft()`, `saveDraft(draft)`, `clearDraft()`,
  `moveDraft(fromScope, toScope)`
- Finished-today marker: `markFinishedToday(workoutId)`,
  `wasFinishedToday(workoutId)`
- `forgetAccountData(scope)`: removes an account's program and history copies,
  finished-today marker and last place from the phone and the query cache.
  `logout()` calls it. The draft is kept.
- Pure helpers over a session list (`sessions` may be `null`):
  `lastWeightsFrom(sessions, place = 'outdoor', gymId = null)` →
  `{ exerciseId: { weight, bar } }`; `lastSessionDatesFrom(sessions)` →
  `{ workoutId: finishedAt }`
- `recentSessionsFrom(sessions, exerciseId, place = 'outdoor', n = 3)` (pure):
  the last `n` sessions of an exercise at a place (any gym), newest first, as
  `[{ finishedAt, gymId, weight, done, total, outcome }]`. Entries with no set
  done and no result are skipped. If a session has the exercise twice, the
  entry with a set done wins. `sessions` may be `null`.

### `auth.js`: login state

- `getUser()` returns `{ id, username }` or `null`. `hasEntered()` is true when
  logged in or after the user chose to continue as a guest.
- `login(username, password)`, `logout()`, `continueAsGuest()`,
  `changePassword(currentPassword, newPassword)`, `verify()`
- `subscribe(fn)` registers a listener for auth changes and returns a function
  that unsubscribes it.

### `queryClient.js`: the TanStack Query client

- `queryClient`: no retries, `networkMode: 'always'` (the app does its own
  offline fallback), no refetch on focus, `gcTime: Infinity` (module getters
  read the cache).
- Keys: `programKey(scope)` = `['program', scope]`, `sessionsKey(scope)` =
  `['sessions', scope]`.

### `http.js`: API client

- `apiFetch(path, { method = 'GET', body, auth = true })` sends a JSON request
  and returns the parsed body, or `null` for a 204 response.
- `ApiError` (`message`, `status`). `status` is `0` when there is no
  connection.
- `configureHttp({ tokenProvider, unauthorizedHandler })` sets where the token
  comes from and what runs on a 401. The handler gets the token the failed
  request sent. `auth.js` calls it.

### `preferences.js`: device-local UI settings

- `getThemePreference()` returns `'system'`, `'light'`, or `'dark'`.
  `setThemePreference(value)` sets it.
- `getRestSeconds()`, `setRestSeconds(seconds)`: the global rest length, per
  phone. An exercise's own rest length is in the program instead, read with
  `exerciseRestSeconds(id)` from `src/program/store.js`.
- `REST_MIN_SECONDS` (30), `REST_MAX_SECONDS` (600), `REST_STEP_SECONDS` (15).
  The same limits apply to `restSeconds`, and `server/src/routes/program.js`
  checks them too: keep the two in step.

### Subdirectories

- [adapters](./adapters/README.md): `apiAdapter` (server) and `guestAdapter`
  (stores nothing). Both have the same interface.

## Invariants

- The UI reads and writes workout data only through `repository.js`
  (`repository.js` header comment).
- Logged in means `apiAdapter` with scope `user:<id>`. Logged out means
  `guestAdapter` with scope `guest` (`auth.js:apply`). Before `auth.js` loads,
  the repository starts with `guestAdapter` and scope `'guest'`.
- Every scoped `localStorage` key ends with the scope:
  `puntti.draft.v2:<scope>`, `puntti.program.v1:<scope>`,
  `puntti.history.v2:<scope>` (whole sessions) and
  `puntti.finished.v1:<scope>`. Changing a key's format needs a version bump.
  The retired `puntti.lastWeights.v3:*` and `puntti.history.v1:*` keys are
  deleted when the module loads.
- Queries and saves capture the adapter and scope when they start
  (`currentAccount()`), so an account switch mid-request never writes into
  the other account's cache or copy.
- The draft never goes through an adapter. It stays on the device so a weak
  connection cannot break a workout in progress.
- `login` calls `moveDraft('guest', 'user:<id>')` before it switches scope.
  When both scopes have a draft, the one with progress wins (both with
  progress: the later `startedAt`). `moveDraft` never throws; on a storage
  error both drafts stay where they are.
- `getSessionHistory` falls back to the phone's copy: `offline: true` only for
  a lost connection (`status 0`); any other failure sets `error`.
- `lastWeightsFrom` and `lastSessionDatesFrom` keep the first match for each
  id, so they need sessions newest first. Sessions with no `place` count as
  `'outdoor'`. Indoor weights are tracked per `gymId`.
- `http.js` must not import `auth.js`, to avoid a circular import. `auth.js`
  passes in the token and the 401 handler through `configureHttp`.
- A 401 on a request that sent a token logs out only if that token is still
  the current one (`http.js:apiFetch`, `auth.js` `configureHttp` call), so a
  late 401 for an older login never logs out a newer one.
- `changePassword` stores the new token the server returns (the server
  invalidates every older token). `verify()` stays logged
  in when it cannot reach the server.
- `login`, `logout` and `continueAsGuest` run `apply()`. `apply()` switches the
  adapter, calls `refreshProgram()` and `resetPlace()` from `../program/`, and
  then notifies subscribers. `verify()` updates and saves the user from the
  server without running `apply()`; it notifies subscribers only when the
  username changed (for example after a rename).
- `login()` and `logout()` clear `puntti.guest.v1`; `continueAsGuest()` sets it.
  After `logout()`, `hasEntered()` is false (back to the welcome screen).
- `getRestSeconds` returns the configured `REST_SECONDS` from
  `../config/workouts.js` when the stored value is missing or outside
  30 to 600. Setting the theme to `'system'` or the rest time back to the
  default deletes the stored key.

## Side Effects

- `localStorage` keys:
  - `puntti.auth.v1` (`{ token, user }`) and `puntti.guest.v1` (`auth.js`)
  - The scoped keys listed under Invariants (`repository.js`)
  - `puntti.theme` and `puntti.restSeconds` (`preferences.js`)
- Storage writes are wrapped in try/catch and fail silently. `loadDraft`,
  `saveDraft` and `clearDraft` return promises.
- Network: `apiFetch` calls `fetch` with a `Bearer` token. Endpoints used here:
  `POST /api/auth/login`, `POST /api/auth/password`, `GET /api/auth/me`, plus
  the workout and program endpoints in [adapters](./adapters/README.md).
- Importing `auth.js` has side effects. It calls `configureHttp`, deletes the
  old `puntti.sessions.v1` and `puntti.draft.v1` keys, and runs `apply()`. That
  sets the adapter and triggers `refreshProgram()` and `resetPlace()`.

## Verification

- `npm test`: `repository.test.js` covers `moveDraft` precedence,
  `getSessionHistory` (copy, offline, server error, account switch), the cache
  updates after save/delete (including a stale list request), and the pure
  helpers.
