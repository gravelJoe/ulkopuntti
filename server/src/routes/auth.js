import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { USERNAME_PATTERN, User } from '../models/User.js';
import { requireAuth, signToken } from '../middleware/auth.js';

const router = Router();

// Accounts are created on the server with `npm run user -- <username>`
// (see scripts/user.js) — there is no public sign-up.

// Compared against when the username doesn't exist, so a wrong username
// takes as long as a wrong password.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

// Tiny in-memory brute-force guard: max 10 attempts per username per 15 min
// that weren't followed by a success. An attempt is counted BEFORE the slow
// password check, so parallel requests can't all pass the lock first.
const failures = new Map();
const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 10;
const MAX_TRACKED = 10_000; // above this, expired entries are dropped
function isLocked(username) {
  const f = failures.get(username);
  if (!f || Date.now() - f.first > WINDOW_MS) return false;
  return f.count >= MAX_FAILURES;
}
function recordAttempt(username) {
  const now = Date.now();
  if (failures.size >= MAX_TRACKED) {
    for (const [name, f] of failures) if (now - f.first > WINDOW_MS) failures.delete(name);
  }
  const f = failures.get(username);
  if (!f || now - f.first > WINDOW_MS) failures.set(username, { first: now, count: 1 });
  else f.count += 1;
}

function readCredentials(body) {
  const username = String(body?.username ?? '').trim().toLowerCase();
  const password = String(body?.password ?? '');
  return { username, password };
}

router.post('/login', async (req, res) => {
  const { username, password } = readCredentials(req.body);
  // No such username can exist: answer without touching the lock table (it
  // would otherwise grow with every made-up name) or the database.
  if (!USERNAME_PATTERN.test(username)) {
    await bcrypt.compare(password.slice(0, 200), DUMMY_HASH); // same timing as a wrong password
    return res.status(401).json({ error: 'Wrong username or password' });
  }
  if (isLocked(username)) {
    return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  }
  recordAttempt(username);
  const user = await User.findOne({ username });
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) {
    return res.status(401).json({ error: 'Wrong username or password' });
  }
  failures.delete(username);
  res.json({ token: signToken(user), user });
});

// Change your own password. Wrong current password → 400 (not 401, so the
// app doesn't treat it as an expired login).
router.post('/password', requireAuth, async (req, res) => {
  const currentPassword = String(req.body?.currentPassword ?? '');
  const newPassword = String(req.body?.newPassword ?? '');

  const user = await User.findById(req.userId);
  if (!user) return res.status(401).json({ error: 'Account not found' });
  if (isLocked(user.username)) {
    return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  }
  recordAttempt(user.username);
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
    return res.status(400).json({ error: 'Current password is wrong' });
  }
  failures.delete(user.username); // the current password was right
  if (newPassword.length < 8 || newPassword.length > 200) {
    return res.status(400).json({ error: 'New password must be at least 8 characters' });
  }
  if (newPassword === currentPassword) {
    return res.status(400).json({ error: 'New password must be different from the current one' });
  }

  user.passwordHash = await bcrypt.hash(newPassword, 10);
  // Every other login (e.g. a stolen token) stops working; this device gets a new token.
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();
  res.json({ ok: true, token: signToken(user) });
});

router.get('/me', requireAuth, async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) return res.status(401).json({ error: 'Account not found' });
  res.json({ user });
});

export default router;
