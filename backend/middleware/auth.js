const { HttpError } = require("./errorHandler");
const firebase = require("../config/firebase");

function defaultVerifyToken(token) {
  const { getAuth } = require("firebase-admin/auth");
  return getAuth().verifyIdToken(token);
}

/**
 * Builds the middleware that identifies the signed-in user.
 *
 * Expects `Authorization: Bearer <Firebase ID token>`. On success sets
 * `req.user = { uid, name }`; otherwise responds 401. The user id is ALWAYS taken
 * from the verified token, never from the request body or query string.
 *
 * @param {Object} [options]
 * @param {(token: string) => Promise<{uid: string, name?: string, email?: string}>} [options.verifyToken]
 *   Token verifier (tests pass a fake one).
 * @param {boolean} [options.allowDevUser=false] - Accept an `X-Dev-User` header instead of a token.
 *   Only meant for local development without Firebase credentials.
 */
function createRequireUser({ verifyToken = defaultVerifyToken, allowDevUser = false } = {}) {
  return async function requireUser(req, res, next) {
    try {
      const match = /^Bearer (.+)$/.exec(req.get("authorization") || "");
      if (match) {
        let decoded;
        try {
          decoded = await verifyToken(match[1]);
        } catch {
          throw new HttpError(401, "Invalid or expired sign-in token");
        }
        req.user = { uid: decoded.uid, name: decoded.name || decoded.email || null };
        return next();
      }

      const devUser = req.get("x-dev-user");
      if (allowDevUser && devUser && /^[A-Za-z0-9_-]{1,64}$/.test(devUser)) {
        req.user = { uid: `dev_${devUser}`, name: devUser };
        return next();
      }

      throw new HttpError(401, "Sign in required");
    } catch (err) {
      next(err);
    }
  };
}

// The dev-user shortcut is only ever enabled with the in-memory database and outside production.
const requireUser = createRequireUser({
  allowDevUser: firebase.isMock && process.env.NODE_ENV !== "production",
});

module.exports = { requireUser, createRequireUser };
