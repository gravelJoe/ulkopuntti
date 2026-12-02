// Checks and tidies a finished workout sent by the app (POST /api/workouts)
// before it reaches the database. Kept separate from the route so it can be
// tested without a database.
//
// Everything the database needs is checked here, not left to Mongoose: the
// upsert's update validators only look at fields present in the update, so a
// missing workoutId or date would otherwise be stored and break toJSON (and
// with it the user's whole History) on every later read.

const OUTCOMES = ['success', 'neutral', 'fail'];
// Client ids: crypto.randomUUID(), or `<time36>-<random36>` without HTTPS.
export const CLIENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const isDate = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

/** { error } for a request to reject, or { clientId, fields } for the upsert. */
export function readWorkout(b) {
  if (!b || typeof b !== 'object') return { error: 'Invalid workout' };
  if (typeof b.id !== 'string' || !CLIENT_ID_PATTERN.test(b.id)) return { error: 'Invalid id' };
  if (typeof b.workoutId !== 'string' || !b.workoutId || b.workoutId.length > 40) return { error: 'Invalid workoutId' };
  if (!isDate(b.startedAt) || !isDate(b.finishedAt)) return { error: 'Invalid startedAt or finishedAt' };

  // Only copy known fields; never trust userId from the client.
  return {
    clientId: b.id,
    fields: {
      workoutId: b.workoutId,
      place: b.place === 'indoor' ? 'indoor' : 'outdoor',
      gymId: typeof b.gymId === 'string' ? b.gymId.slice(0, 40) : null,
      startedAt: b.startedAt,
      finishedAt: b.finishedAt,
      exercises: Array.isArray(b.exercises)
        ? b.exercises.map((e) => ({
            exerciseId: e?.exerciseId,
            weight: e?.weight,
            sets: e?.sets,
            ...(e?.bar ? { bar: { name: e.bar.name, weight: e.bar.weight } } : {}),
            // Indoor progression result; anything else is dropped.
            ...(OUTCOMES.includes(e?.outcome) ? { outcome: e.outcome } : {}),
          }))
        : [],
    },
  };
}
