import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { UnauthorizedError } from './errors.js';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash) return false;
  if (storedHash.startsWith('plain:')) {
    return password === storedHash.slice('plain:'.length);
  }
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function signToken(payload) {
  return jwt.sign(payload, config.jwt.secret, { expiresIn: config.jwt.expiresIn });
}

export function verifyToken(token) {
  try {
    return jwt.verify(token, config.jwt.secret);
  } catch (_err) {
    throw new UnauthorizedError('Invalid or expired JWT token');
  }
}

export function extractUserFromHeaders(req) {
  return {
    id: req.headers['x-user-id'] || null,
    role: req.headers['x-user-role'] || null,
    email: req.headers['x-user-email'] || null,
  };
}
