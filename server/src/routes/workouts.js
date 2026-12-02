import { Router } from 'express';
import { Workout } from '../models/Workout.js';
import { requireAuth } from '../middleware/auth.js';
import { readWorkout } from './workoutInput.js';

const router = Router();
router.use(requireAuth);

// Every query is scoped to req.userId — users only ever see their own data.

router.get('/', async (req, res) => {
  const workouts = await Workout.find({ userId: req.userId }).sort({ finishedAt: -1 }).limit(1000);
  res.json({ workouts });
});

router.get('/:id', async (req, res) => {
  const workout = await Workout.findOne({ userId: req.userId, clientId: req.params.id });
  if (!workout) return res.status(404).json({ error: 'Not found' });
  res.json({ workout });
});

router.post('/', async (req, res) => {
  const input = readWorkout(req.body);
  if (input.error) return res.status(400).json({ error: input.error });

  const workout = await Workout.findOneAndUpdate(
    { userId: req.userId, clientId: input.clientId },
    { $set: input.fields },
    { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
  );
  res.status(201).json({ workout });
});

router.delete('/:id', async (req, res) => {
  await Workout.deleteOne({ userId: req.userId, clientId: req.params.id });
  res.status(204).end();
});

export default router;
