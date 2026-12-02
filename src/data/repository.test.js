import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from './http.js';
import { queryClient, sessionsKey } from './queryClient.js';
import {
  deleteSession,
  getSessionHistory,
  lastSessionDatesFrom,
  lastWeightsFrom,
  moveDraft,
  recentSessionsFrom,
  saveSession,
  setAdapter,
} from './repository.js';
import { fakeAdapter } from '../test/program.js';

const draft = (workoutId, { done = false, startedAt = '2026-11-01T10:00:00.000Z' } = {}) => ({
  workoutId,
  startedAt,
  slots: [{ selected: 'squat', sets: { squat: [done, false] }, outcome: {} }],
});
const put = (scope, d) => localStorage.setItem(`puntti.draft.v2:${scope}`, JSON.stringify(d));
const get = (scope) => JSON.parse(localStorage.getItem(`puntti.draft.v2:${scope}`));

const session = (id, finishedAt, extra = {}) => ({
  id,
  workoutId: 'mon',
  place: 'outdoor',
  gymId: null,
  startedAt: finishedAt,
  finishedAt,
  exercises: [{ exerciseId: 'squat', weight: 50, sets: [true, true] }],
  ...extra,
});

/** A promise to resolve by hand, to control when a request finishes. */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  localStorage.clear();
  queryClient.clear();
});

describe('moveDraft', () => {
  it('moves the guest draft when the account has none', () => {
    put('guest', draft('A', { done: true }));
    moveDraft('guest', 'user:1');
    expect(get('user:1').workoutId).toBe('A');
    expect(get('guest')).toBeNull();
  });

  it('keeps the guest draft with progress over an account draft without', () => {
    put('guest', draft('Y', { done: true }));
    put('user:1', draft('X'));
    moveDraft('guest', 'user:1');
    expect(get('user:1').workoutId).toBe('Y');
  });

  it('keeps the account draft with progress over a guest draft without', () => {
    put('guest', draft('Y'));
    put('user:1', draft('X', { done: true }));
    moveDraft('guest', 'user:1');
    expect(get('user:1').workoutId).toBe('X');
    expect(get('guest')).toBeNull();
  });

  it('keeps the newer one when both have progress', () => {
    put('guest', draft('Y', { done: true, startedAt: '2026-11-02T10:00:00.000Z' }));
    put('user:1', draft('X', { done: true, startedAt: '2026-11-01T10:00:00.000Z' }));
    moveDraft('guest', 'user:1');
    expect(get('user:1').workoutId).toBe('Y');
  });

  it('does nothing without a guest draft', () => {
    put('user:1', draft('X', { done: true }));
    moveDraft('guest', 'user:1');
    expect(get('user:1').workoutId).toBe('X');
  });
});

describe('getSessionHistory', () => {
  it('returns the sessions and keeps a copy on the phone', async () => {
    setAdapter(fakeAdapter({ listSessions: async () => [session('a', '2026-11-01T10:00:00.000Z')] }), 'user:1');
    const result = await getSessionHistory();
    expect(result).toEqual({ sessions: [expect.objectContaining({ id: 'a' })], offline: false, error: null });
    expect(JSON.parse(localStorage.getItem('puntti.history.v2:user:1'))).toHaveLength(1);
  });

  it("offline: returns the phone's copy", async () => {
    localStorage.setItem('puntti.history.v2:user:1', JSON.stringify([session('a', '2026-11-01T10:00:00.000Z')]));
    setAdapter(fakeAdapter({ listSessions: async () => Promise.reject(new ApiError('No connection', 0)) }), 'user:1');
    const result = await getSessionHistory();
    expect(result.offline).toBe(true);
    expect(result.sessions.map((s) => s.id)).toEqual(['a']);
  });

  it('offline with no copy: sessions is null', async () => {
    setAdapter(fakeAdapter({ listSessions: async () => Promise.reject(new ApiError('No connection', 0)) }), 'user:1');
    expect(await getSessionHistory()).toEqual({ sessions: null, offline: true, error: null });
  });

  it('a server error is not reported as offline', async () => {
    setAdapter(fakeAdapter({ listSessions: async () => Promise.reject(new ApiError('Server error', 500)) }), 'user:1');
    const result = await getSessionHistory();
    expect(result.offline).toBe(false);
    expect(result.error).toBe('Server error');
  });

  it("an account switch mid-request never writes into the new account's copy", async () => {
    const slow = deferred();
    setAdapter(fakeAdapter({ listSessions: () => slow.promise }), 'user:A');
    const pending = getSessionHistory();
    setAdapter(fakeAdapter(), 'user:B');
    slow.resolve([session('a-only', '2026-11-01T10:00:00.000Z')]);
    await pending;
    expect(localStorage.getItem('puntti.history.v2:user:B')).toBeNull();
    expect(queryClient.getQueryData(sessionsKey('user:B'))).toBeUndefined();
    expect(JSON.parse(localStorage.getItem('puntti.history.v2:user:A'))[0].id).toBe('a-only');
  });
});

describe('saveSession and deleteSession update the cached list', () => {
  it('a saved workout is in the offline copy right away', async () => {
    setAdapter(fakeAdapter({ listSessions: async () => [session('old', '2026-11-01T10:00:00.000Z')] }), 'user:1');
    await getSessionHistory();
    await saveSession(session('new', '2026-11-08T10:00:00.000Z'));
    const copy = JSON.parse(localStorage.getItem('puntti.history.v2:user:1'));
    expect(copy.map((s) => s.id)).toEqual(['new', 'old']);
  });

  it('saving the same id again replaces the entry', async () => {
    setAdapter(fakeAdapter({ listSessions: async () => [session('w', '2026-11-01T10:00:00.000Z')] }), 'user:1');
    await getSessionHistory();
    await saveSession(session('w', '2026-11-01T10:00:00.000Z', { place: 'indoor' }));
    const list = queryClient.getQueryData(sessionsKey('user:1'));
    expect(list).toHaveLength(1);
    expect(list[0].place).toBe('indoor');
  });

  it('a list request older than the save cannot drop the saved workout', async () => {
    const slow = deferred();
    let calls = 0;
    setAdapter(
      fakeAdapter({ listSessions: () => (++calls === 1 ? Promise.resolve([]) : slow.promise) }),
      'user:1',
    );
    await getSessionHistory(); // cache: []
    const stale = getSessionHistory(); // in flight, will answer without the new workout
    await saveSession(session('new', '2026-11-08T10:00:00.000Z'));
    slow.resolve([]);
    await stale;
    expect(queryClient.getQueryData(sessionsKey('user:1')).map((s) => s.id)).toEqual(['new']);
  });

  it('a deleted workout leaves the cached list', async () => {
    setAdapter(
      fakeAdapter({
        listSessions: async () => [session('a', '2026-11-02T10:00:00.000Z'), session('b', '2026-11-01T10:00:00.000Z')],
      }),
      'user:1',
    );
    await getSessionHistory();
    await deleteSession('a');
    expect(queryClient.getQueryData(sessionsKey('user:1')).map((s) => s.id)).toEqual(['b']);
  });
});

describe('derived queries', () => {
  const sessions = [
    session('3', '2026-11-03T10:00:00.000Z', {
      place: 'indoor',
      gymId: 'g2',
      exercises: [{ exerciseId: 'squat', weight: 70, sets: [true] }],
    }),
    session('2', '2026-11-02T10:00:00.000Z', {
      workoutId: 'tue',
      exercises: [
        { exerciseId: 'squat', weight: 55, sets: [false, false] },
        { exerciseId: 'row', weight: 30, sets: [true] },
      ],
    }),
    session('1', '2026-11-01T10:00:00.000Z'),
  ];

  it('lastWeightsFrom: newest lifted weight per place, skipping zero-set entries', () => {
    expect(lastWeightsFrom(sessions, 'outdoor')).toEqual({
      row: { weight: 30, bar: null },
      squat: { weight: 50, bar: null },
    });
    expect(lastWeightsFrom(sessions, 'indoor', 'g1')).toEqual({});
    expect(lastWeightsFrom(sessions, 'indoor', 'g2').squat.weight).toBe(70);
    expect(lastWeightsFrom(null)).toEqual({});
  });

  it('recentSessionsFrom: skips untouched entries, newest first, at most n', () => {
    const recent = recentSessionsFrom(sessions, 'squat', 'outdoor', 3);
    expect(recent.map((r) => r.weight)).toEqual([50]);
  });

  it('recentSessionsFrom: prefers the lifted entry when a session has the exercise twice', () => {
    const twice = [
      session('x', '2026-11-05T10:00:00.000Z', {
        exercises: [
          { exerciseId: 'squat', weight: 40, sets: [false] },
          { exerciseId: 'squat', weight: 60, sets: [true] },
        ],
      }),
    ];
    expect(recentSessionsFrom(twice, 'squat')[0].weight).toBe(60);
  });

  it('lastSessionDatesFrom: the newest date of each workout', () => {
    expect(lastSessionDatesFrom(sessions)).toEqual({ mon: '2026-11-03T10:00:00.000Z', tue: '2026-11-02T10:00:00.000Z' });
    expect(lastSessionDatesFrom(null)).toEqual({});
  });
});
