import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeAdapter } from '../test/program.js';
import { setAdapter } from '../data/repository.js';
import { queryClient } from '../data/queryClient.js';
import { getProgram, refreshProgram, saveProgram } from './store.js';
import { detectPlaceOnLaunch, getPlaceState, markAtGym, resetPlace } from './place.js';
import { getPosition } from '../utils/geo.js';

vi.mock('../utils/geo.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getPosition: vi.fn(),
}));

const CITY = { id: 'city', name: 'City gym', lat: 60.17, lon: 24.94, radius: 200 };
const PARK = { id: 'park', name: 'Park gym', lat: 60.2, lon: 24.9, radius: 200 };
const program = (extra) => ({ exercises: [], workouts: [], gyms: [CITY, PARK], ownPlates: [], ...extra });

/** A position to answer by hand. */
function pendingPosition() {
  let resolve;
  getPosition.mockImplementationOnce(() => new Promise((res) => (resolve = res)));
  return (gym) => resolve({ lat: gym.lat, lon: gym.lon, accuracy: 10 });
}

const flush = () => new Promise((r) => setTimeout(r, 0));

async function start(extra) {
  setAdapter(fakeAdapter({ getProgram: async () => program(extra) }), 'user:1');
  await refreshProgram();
  resetPlace();
}

beforeEach(() => {
  localStorage.clear();
  queryClient.clear();
  getPosition.mockReset();
});

describe('place detection', () => {
  it("'both': at a gym with a location → indoor at that gym", async () => {
    await start({ trainingMode: 'both' });
    getPosition.mockResolvedValueOnce({ lat: CITY.lat, lon: CITY.lon, accuracy: 10 });
    expect(await detectPlaceOnLaunch()).toBe('indoor');
    expect(getPlaceState()).toMatchObject({ gymId: 'city', source: 'detected' });
  });

  it('a GPS answer from before a reset writes nothing', async () => {
    await start({ trainingMode: 'both' });
    const answer = pendingPosition();
    const old = detectPlaceOnLaunch();
    await flush();
    resetPlace(); // e.g. logged out while GPS was still looking
    getPosition.mockRejectedValueOnce(new Error('no GPS'));
    await detectPlaceOnLaunch();
    answer(CITY);
    await old;
    expect(getPlaceState().gymId).toBeNull();
    expect(getPlaceState().source).toBe('unavailable');
  });

  it("a gym the user picked isn't overridden by a detection still running", async () => {
    await start({ trainingMode: 'indoor' });
    const answer = pendingPosition();
    const running = detectPlaceOnLaunch();
    await flush();
    markAtGym('park', 'Park gym', 'chosen');
    answer(CITY);
    await running;
    expect(getPlaceState()).toMatchObject({ gymId: 'park', source: 'chosen' });
  });

  it('changing the training mode works the place out again', async () => {
    await start({ trainingMode: 'outdoor' });
    await detectPlaceOnLaunch();
    expect(getPlaceState()).toMatchObject({ place: 'outdoor', source: 'setting' });
    await saveProgram({ ...getProgram(), trainingMode: 'indoor', gyms: [CITY] });
    await flush();
    expect(getPlaceState()).toMatchObject({ place: 'indoor', gymId: 'city', source: 'setting' });
  });

  it('the real program arriving after detection gave up is used (first login, slow network)', async () => {
    let answer;
    setAdapter(fakeAdapter({ getProgram: () => new Promise((res) => (answer = res)) }), 'user:1');
    refreshProgram(); // default program: outdoor
    resetPlace();
    vi.useFakeTimers();
    const detecting = detectPlaceOnLaunch();
    await vi.advanceTimersByTimeAsync(3000); // programLoaded gives up
    await detecting;
    vi.useRealTimers();
    expect(getPlaceState().place).toBe('outdoor');
    answer(program({ trainingMode: 'indoor', gyms: [CITY] }));
    await flush();
    await flush();
    expect(getPlaceState()).toMatchObject({ place: 'indoor', gymId: 'city' });
  });
});
