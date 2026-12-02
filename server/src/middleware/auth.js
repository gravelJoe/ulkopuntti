import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';

const TOKEN_LIFETIME = '30d';

export function signToken(user) {
  return jwt.sign({ sub: String(user._id), v: user.tokenVersion ?? 0 }, process.env.JWT_SECRET, {
    expiresIn: TOKEN_LIFETIME,
  });
}

/**
 * Requires "Authorization: Bearer <token>"; sets req.userId. The account must
 * still exist, and the token must be from its current password (tokens from
 * before a password change or reset are refused). Tokens without a version
 * count as version 0.
 */
export async function requireAuth(req, res, next) {
  const [type, token] = (req.get('authorization') ?? '').split(' ');
  if (type !== 'Bearer' || !token) return res.status(401).json({ error: 'Not logged in' });
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Session expired, please log in again' });
  }
  const user = await User.findById(payload.sub).select('tokenVersion').lean();
  if (!user || (user.tokenVersion ?? 0) !== (payload.v ?? 0)) {
    return res.status(401).json({ error: 'Session expired, please log in again' });
  }
  req.userId = payload.sub;
  next();
}
