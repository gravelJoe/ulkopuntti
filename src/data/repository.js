// The ONLY module the UI uses to read/write workout data.
//
// Finished workouts go through the active adapter:
//   apiAdapter   — logged in, stored on the server
//   guestAdapter — guest, nothing stored
// auth.js switches between them with setAdapter().
//
// Server data is held in the TanStack Query cache (queryClient.js), keyed by
// account scope, and copied to localStorage so plans and History still work
// offline. Every query and save captures the adapter and scope when it starts,
// so logging in or out mid-request never writes into the other account.
//
// The in-progress workout (draft) always stays on this device, so a weak
// signal at the gym never breaks a workout. Drafts are kept per account.

import { DateTime } from 'luxon';
import { isCancelledError } from '@tanstack/react-query';
import { guestAdapter } from './adapters/guest.js';
import { queryClient, sessionsKey } from './queryClient.js';

let adapter = guestAdapter;
let scope = 'guest';
const draftKey = (s = scope) => `puntti.draft.v2:${s}`;
const historyKey = (s) => `puntti.history.v2:${s}`;
const programCacheKey = (s) => `puntti.program.v1:${s}`;
const finishedKey = (s = scope) => `puntti.finished.v1:${s}`;

// Retired keys: the per-place last-weights cache and the trimmed v1 history
// (v2 stores whole sessions, so History also works offline). Remove once.
try {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const key = localStorage.key(i);
    if (key?.startsWith('puntti.lastWeights.v3:') || key?.startsWith('puntti.history.v1:')) localStorage.removeItem(key);
  }
} catch {
  /* storage unavailable */
}

export function setAdapter(next, nextScope) {
  adapter = next;
  scope = nextScope;
  seedSessions(nextScope);
}

export const isGuest = () => adapter.isGuest;
export const currentScope = () => scope;
/** The adapter and scope right now, for work that must stay with this account. */
export const currentAccount = () => ({ adapter, scope });

function readJson(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or unavailable: keep the old copy */
  }
}

// ── Program (device copy; the query lives in program/store.js) ─

export function loadCachedProgram(s = scope) {
  return readJson(programCacheKey(s));
}
export function cacheProgram(program, s = scope) {
  if (s !== 'guest') writeJson(programCacheKey(s), program);
}

// ── Finished workouts ────────────────────────────────────────

/** Query options for this account's finished sessions (newest first). */
export function sessionsQuery({ adapter: a, scope: s } = currentAccount()) {
  return {
    queryKey: sessionsKey(s),
    queryFn: async () => {
      const sessions = await a.listSessions();
      if (!a.isGuest) writeJson(historyKey(s), sessions);
      return sessions;
    },
  };
}

/** Seed the cache from this phone's copy, so offline History and plans work right away. */
function seedSessions(s) {
  const key = sessionsKey(s);
  if (s === 'guest' || queryClient.getQueryData(key) !== undefined) return;
  const cached = readJson(historyKey(s));
  if (Array.isArray(cached)) queryClient.setQueryData(key, cached, { updatedAt: 0 });
}

/**
 * Apply a change to this account's cached sessions after a save or delete.
 * An older list request still in flight is cancelled first, so it can't put
 * back a list without this change.
 */
async function updateSessions(s, change) {
  const key = sessionsKey(s);
  await queryClient.cancelQueries({ queryKey: key });
  const current = queryClient.getQueryData(key);
  if (current === undefined) return;
  const next = change(current);
  queryClient.setQueryData(key, next);
  if (s !== 'guest') writeJson(historyKey(s), next);
}

const byFinishedDesc = (a, b) => (a.finishedAt < b.finishedAt ? 1 : a.finishedAt > b.finishedAt ? -1 : 0);

export async function saveSession(session) {
  const account = currentAccount();
  const saved = await account.adapter.saveSession(session);
  if (!account.adapter.isGuest) {
    await updateSessions(account.scope, (list) =>
      [saved, ...list.filter((s) => s.id !== saved.id)].sort(byFinishedDesc),
    );
  }
  return saved;
}

export async function deleteSession(id) {
  const account = currentAccount();
  await account.adapter.deleteSession(id);
  await updateSessions(account.scope, (list) => list.filter((s) => s.id !== id));
}

/**
 * { sessions, offline, error } — all finished sessions, newest first.
 * No connection: this phone's copy with offline = true (sessions is null when
 * there is no copy, so callers can tell "no data" from "no workouts").
 * Any other failure (server error): the copy too, with error set.
 */
export async function getSessionHistory() {
  const account = currentAccount();
  seedSessions(account.scope);
  const options = sessionsQuery(account);
  const cached = () => queryClient.getQueryData(options.queryKey) ?? null;
  try {
    const sessions = await queryClient.fetchQuery({ ...options, staleTime: 0 });
    return { sessions, offline: false, error: null };
  } catch (err) {
    if (isCancelledError(err)) return { sessions: cached(), offline: false, error: null };
    if (err?.status === 0) return { sessions: cached(), offline: true, error: null };
    return { sessions: cached(), offline: false, error: err?.message ?? 'Something went wrong' };
  }
}

// ── In-progress workout (device-local) ───────────────────────

export async function loadDraft() {
  return readJson(draftKey());
}

export async function saveDraft(draft) {
  writeJson(draftKey(), draft);
}

export async function clearDraft() {
  try {
    localStorage.removeItem(draftKey());
  } catch {
    /* storage unavailable */
  }
}

// ── Finished-today marker (device-local) ─────────────────────
// Lets the app skip auto-opening today's workout once it's done,
// without waiting for the server.

const localDay = () => DateTime.now().toISODate();

export function markFinishedToday(workoutId) {
  writeJson(finishedKey(), { workoutId, day: localDay() });
}

export function wasFinishedToday(workoutId) {
  const f = readJson(finishedKey());
  return f?.workoutId === workoutId && f?.day === localDay();
}

/** A set ticked or a result chosen (kept here: session.js imports this module). */
const draftHasProgress = (d) =>
  Boolean(d?.slots?.some((s) => s.sets?.[s.selected]?.some(Boolean) || s.outcome?.[s.selected]));

/**
 * Carry a guest's unfinished workout over when they log in mid-workout.
 * If the account already has a draft, the one with progress wins (both: the
 * newer one). The guest draft is removed only once it is safe to.
 * Never throws: a storage error must not fail a login the server accepted.
 */
export function moveDraft(fromScope, toScope) {
  try {
    const from = readJson(draftKey(fromScope));
    if (!from) return;
    const to = readJson(draftKey(toScope));
    const fromWins =
      !to ||
      (draftHasProgress(from) && !draftHasProgress(to)) ||
      (draftHasProgress(from) === draftHasProgress(to) && (from.startedAt ?? '') > (to.startedAt ?? ''));
    if (fromWins) localStorage.setItem(draftKey(toScope), JSON.stringify(from));
    localStorage.removeItem(draftKey(fromScope));
  } catch {
    /* storage unavailable: leave both drafts where they are */
  }
}

/**
 * Explicit logout: remove what this account left on the phone (program and
 * history copies, finished-today marker, last place). The draft is kept, so a
 * workout in progress can be resumed after logging back in.
 */
export function forgetAccountData(s) {
  if (s === 'guest') return;
  for (const key of [programCacheKey(s), historyKey(s), finishedKey(s), `puntti.place.v1:${s}`]) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
  queryClient.removeQueries({ queryKey: sessionsKey(s) });
  queryClient.removeQueries({ queryKey: ['program', s] });
}

// ── Derived queries ──────────────────────────────────────────

/**
 * { exerciseId: { weight, bar } } — from the most recent session containing
 * each exercise, outdoors or at this indoor gym (weights are per gym indoors).
 * Exercises with no set ticked are skipped (a zero-set result isn't a weight).
 */
export function lastWeightsFrom(sessions, place = 'outdoor', gymId = null) {
  const result = {};
  for (const s of sessions ?? []) {
    if ((s.place ?? 'outdoor') !== place) continue;
    if (place === 'indoor' && (s.gymId ?? null) !== gymId) continue;
    for (const ex of s.exercises) {
      if (ex.exerciseId in result || !ex.sets?.some(Boolean)) continue;
      result[ex.exerciseId] = { weight: ex.weight, bar: ex.bar ?? null };
    }
  }
  return result;
}

/**
 * The last n sessions of one exercise at a place (any gym), newest first, for
 * the workout's "History · last 3" bar and the card's "Last time" line:
 * [{ finishedAt, gymId, weight, done, total, outcome }]. Includes entries with
 * a set done or a result (a zero-set Go down counts); untouched entries are
 * skipped. sessions may be null.
 */
export function recentSessionsFrom(sessions, exerciseId, place = 'outdoor', n = 3) {
  const doneOf = (e) => e.sets?.filter(Boolean).length ?? 0;
  const result = [];
  for (const s of sessions ?? []) {
    if (result.length >= n) break;
    if ((s.place ?? 'outdoor') !== place) continue;
    // A session can hold the exercise twice (one entry per slot): prefer the
    // one actually lifted, else one with a result.
    const entries = s.exercises?.filter((e) => e.exerciseId === exerciseId) ?? [];
    const ex = entries.find((e) => doneOf(e) > 0) ?? entries.find((e) => e.outcome);
    if (!ex) continue;
    const done = doneOf(ex);
    result.push({
      finishedAt: s.finishedAt,
      gymId: s.gymId ?? null,
      weight: ex.weight,
      done,
      total: ex.sets?.length ?? 0,
      outcome: ex.outcome ?? null,
    });
  }
  return result;
}

/** { workoutId: ISO date } of the last finished session of each workout. sessions may be null. */
export function lastSessionDatesFrom(sessions) {
  const result = {};
  for (const s of sessions ?? []) if (!(s.workoutId in result)) result[s.workoutId] = s.finishedAt;
  return result;
}
