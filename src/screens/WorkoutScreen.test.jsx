import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { queryClient } from '../data/queryClient.js';
import { setAdapter } from '../data/repository.js';
import { saveProgram } from '../program/store.js';
import { ConfirmProvider } from '../components/ConfirmDialog.jsx';
import { fakeAdapter } from '../test/program.js';
import WorkoutScreen from './WorkoutScreen.jsx';

// One outdoor workout with one exercise of two sets: ticking both finishes it
// automatically (outdoor workouts save without a Save button).
const PROGRAM = {
  exercises: [{ id: 'row', name: 'Row', place: 'outdoor', kind: 'machine', sets: 2, step: 5 }],
  workouts: [
    { id: 'mon', name: 'Monday', badge: 'Mo', place: 'outdoor', weekday: null, slots: [{ options: ['row'] }] },
    { id: 'tue', name: 'Tuesday', badge: 'Tu', place: 'outdoor', weekday: null, slots: [{ options: ['row'] }] },
  ],
  gyms: [],
  ownPlates: [],
  trainingMode: 'outdoor',
};

function deferred() {
  let resolve;
  const promise = new Promise((res) => (resolve = res));
  return { promise, resolve };
}

function renderAt(path) {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/', path]} initialIndex={1}>
        <ConfirmProvider>
          <Routes>
            <Route path="/" element={<p>Home screen</p>} />
            <Route path="/workout/:workoutId" element={<WorkoutScreen />} />
          </Routes>
        </ConfirmProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const setButton = (n) => screen.getByRole('button', { name: new RegExp(`^Set ${n}`) });

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
});

let saves;
let slowSave;
beforeEach(async () => {
  localStorage.clear();
  queryClient.clear();
  saves = [];
  slowSave = deferred();
  setAdapter(
    fakeAdapter({
      saveSession: async (s) => {
        saves.push(s);
        await slowSave.promise;
        return s;
      },
    }),
    'user:1',
  );
  await saveProgram(PROGRAM);
});

afterEach(cleanup);

describe('WorkoutScreen', () => {
  it('a re-tick during a slow automatic save does not save the workout twice', async () => {
    renderAt('/workout/mon');
    fireEvent.click(await screen.findByRole('button', { name: /^Set 1/ }));
    fireEvent.click(setButton(2)); // last set: the automatic save starts and hangs
    await act(async () => {});
    expect(saves).toHaveLength(1);

    // Un-tick and tick the last set again while the save is still running.
    fireEvent.click(setButton(2));
    fireEvent.click(setButton(2));
    await act(async () => {});
    expect(saves).toHaveLength(1);
    expect(setButton(2).closest('fieldset').disabled).toBe(true);

    slowSave.resolve();
    expect(await screen.findByText('Home screen')).toBeTruthy();
    expect(saves).toHaveLength(1);
  });

  it('opening another workout asks before replacing one in progress, and keeps it on No', async () => {
    const inProgress = {
      workoutId: 'mon',
      place: 'outdoor',
      startedAt: '2026-11-02T17:00:00.000Z',
      slots: [{ options: ['row'], selected: 'row', weight: { row: 40 }, sets: { row: [true, false] }, outcome: { row: null } }],
    };
    localStorage.setItem('puntti.draft.v2:user:1', JSON.stringify(inProgress));
    renderAt('/workout/tue');

    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(screen.getByText('Discard Monday?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(await screen.findByText('Home screen')).toBeTruthy();
    expect(JSON.parse(localStorage.getItem('puntti.draft.v2:user:1')).workoutId).toBe('mon');
  });
});
