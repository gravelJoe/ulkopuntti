// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readWorkout } from './workoutInput.js';

const valid = {
  id: '6f1c2a5e-1b2c-4d3e-8f90-123456789abc',
  workoutId: 'mon',
  place: 'indoor',
  gymId: 'gym_1',
  startedAt: '2026-11-02T17:00:00.000Z',
  finishedAt: '2026-11-02T18:00:00.000Z',
  exercises: [{ exerciseId: 'squat', weight: 60, sets: [true], outcome: 'success', userId: 'x' }],
};

describe('readWorkout', () => {
  it('accepts a workout from the app and copies only known fields', () => {
    const { error, clientId, fields } = readWorkout({ ...valid, userId: 'someone-else' });
    expect(error).toBeUndefined();
    expect(clientId).toBe(valid.id);
    expect(fields).not.toHaveProperty('userId');
    expect(fields.exercises[0]).toEqual({ exerciseId: 'squat', weight: 60, sets: [true], outcome: 'success' });
  });

  it('accepts the app id used without HTTPS', () => {
    expect(readWorkout({ ...valid, id: 'mhb2k1x0-4f9a2c1d' }).error).toBeUndefined();
  });

  it.each([
    ['no workoutId', { workoutId: undefined }],
    ['no startedAt', { startedAt: undefined }],
    ['no finishedAt', { finishedAt: undefined }],
    ['an invalid date', { finishedAt: 'yesterday' }],
    ['an id over 64 characters', { id: 'x'.repeat(65) }],
    ['an id with other characters', { id: 'a b/c' }],
    ['a workoutId over 40 characters', { workoutId: 'w'.repeat(41) }],
  ])('rejects %s (it would break every later read of History)', (_, change) => {
    expect(readWorkout({ ...valid, ...change }).error).toBeTruthy();
  });

  it('rejects a missing body', () => {
    expect(readWorkout(undefined).error).toBeTruthy();
  });

  it('drops an unknown outcome and defaults the place', () => {
    const { fields } = readWorkout({ ...valid, place: 'moon', exercises: [{ ...valid.exercises[0], outcome: 'great' }] });
    expect(fields.place).toBe('outdoor');
    expect(fields.exercises[0]).not.toHaveProperty('outcome');
  });
});
