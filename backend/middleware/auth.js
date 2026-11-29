'use strict';
const { AuthError } = require('../services/authService');

function requireAuth(auth) {
  return async (req, res, next) => {
    try {
      const match = /^Bearer ([^\s]+)$/i.exec(req.get('Authorization') || '');
      if (!match || match[1].length > 16384) throw new AuthError(401, 'UNAUTHENTICATED', 'A Firebase Bearer token is required');
      req.user = await auth.verify(match[1]);
      next();
    } catch (error) { next(error); }
  };
}
function noStore(_req, res, next) { res.set('Cache-Control', 'no-store'); next(); }
function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) {
    throw new AuthError(400, 'INVALID_ARGUMENT', `Expected an object containing only: ${allowed.join(', ') || 'no fields'}`);
  }
  return value;
}
function privateErrorHandler(error, _req, res, _next) {
  const known = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599;
  const status = known ? error.status : 500;
  if (error.retryAfter !== undefined) res.set('Retry-After', String(error.retryAfter));
  res.status(status).json({ error: { code: known ? (error.code || 'REQUEST_FAILED') : 'INTERNAL_ERROR', message: known ? error.message : 'The request could not be completed' } });
}
// In-process password endpoint protection, in addition to Firebase project quotas.
function authRateLimit({ limit = 30, windowMs = 15 * 60 * 1000, now = Date.now } = {}) {
  const attempts = new Map();
  return (req, res, next) => {
    const time = now();
    for (const [key, value] of attempts) if (value.until <= time) attempts.delete(key);
    const key = req.ip;
    if (!attempts.has(key)) {
      if (attempts.size >= 10000) return res.status(429).json({ error: { code: 'AUTH_RATE_LIMITED', message: 'Try again later' } });
      attempts.set(key, { count: 0, until: time + windowMs });
    }
    const entry = attempts.get(key);
    if (++entry.count > limit) {
      res.set('Retry-After', String(Math.ceil((entry.until - time) / 1000)));
      return res.status(429).json({ error: { code: 'AUTH_RATE_LIMITED', message: 'Too many attempts. Try again later' } });
    }
    next();
  };
}
module.exports = { requireAuth, noStore, fields, privateErrorHandler, authRateLimit };
