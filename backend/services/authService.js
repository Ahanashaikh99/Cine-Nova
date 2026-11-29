'use strict';
const { getFirebase } = require('../config/firebase');

class AuthError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const fail = (status, code, message) => { throw new AuthError(status, code, message); };
function credentials(email, password, signup) {
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) fail(400, 'INVALID_ARGUMENT', 'A valid email is required');
  if (typeof password !== 'string' || password.length < (signup ? 8 : 1) || password.length > 4096) fail(400, 'INVALID_ARGUMENT', signup ? 'Password must contain 8 to 4096 characters' : 'Password is required');
  return { email: email.trim(), password, returnSecureToken: true };
}
function createAuthService({ apiKey = process.env.FIREBASE_WEB_API_KEY, getAuth = () => getFirebase().auth, fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}) {
  async function rest(action, body, refresh = false) {
    if (!apiKey) fail(503, 'AUTH_NOT_CONFIGURED', 'Set FIREBASE_WEB_API_KEY on the server');
    getAuth(); // Do not issue tokens if this backend cannot subsequently verify them.
    const url = new URL(refresh ? 'https://securetoken.googleapis.com/v1/token' : `https://identitytoolkit.googleapis.com/v1/accounts:${action}`);
    url.searchParams.set('key', apiKey);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: 'POST', signal: controller.signal,
        headers: { 'Content-Type': refresh ? 'application/x-www-form-urlencoded' : 'application/json' },
        body: refresh ? new URLSearchParams(body).toString() : JSON.stringify(body),
      });
      let data;
      try { data = await response.json(); } catch { fail(502, 'AUTH_INVALID_RESPONSE', 'Authentication provider returned an invalid response'); }
      if (!response.ok) {
        const code = String(data?.error?.message || '').split(' : ')[0];
        if (code === 'EMAIL_EXISTS') fail(409, 'EMAIL_EXISTS', 'This email is already registered');
        if (['EMAIL_NOT_FOUND', 'INVALID_PASSWORD', 'INVALID_LOGIN_CREDENTIALS', 'USER_DISABLED', 'USER_NOT_FOUND', 'TOKEN_EXPIRED', 'INVALID_REFRESH_TOKEN'].includes(code)) fail(401, 'INVALID_CREDENTIALS', 'Credentials are invalid or expired');
        if (code === 'TOO_MANY_ATTEMPTS_TRY_LATER' || response.status === 429) fail(429, 'AUTH_RATE_LIMITED', 'Too many attempts. Try again later');
        if (code.startsWith('WEAK_PASSWORD') || code === 'PASSWORD_DOES_NOT_MEET_REQUIREMENTS') fail(400, 'WEAK_PASSWORD', 'Password does not meet the Firebase project password policy');
        if (code === 'INVALID_EMAIL') fail(400, 'INVALID_ARGUMENT', 'A valid email is required');
        fail(502, 'AUTH_PROVIDER_ERROR', 'Authentication provider rejected the request');
      }
      const result = refresh
        ? { uid: data?.user_id, idToken: data?.id_token, refreshToken: data?.refresh_token, expiresIn: Number(data?.expires_in) }
        : { uid: data?.localId, email: data?.email, idToken: data?.idToken, refreshToken: data?.refreshToken, expiresIn: Number(data?.expiresIn) };
      if (![result.uid, result.idToken, result.refreshToken].every(v => typeof v === 'string' && v)
        || !Number.isFinite(result.expiresIn) || result.expiresIn <= 0) fail(502, 'AUTH_INVALID_RESPONSE', 'Authentication provider returned an invalid response');
      return result;
    } catch (error) {
      if (controller.signal.aborted) fail(504, 'AUTH_TIMEOUT', 'Authentication provider timed out');
      if (error instanceof AuthError) throw error;
      fail(502, 'AUTH_UNAVAILABLE', 'Authentication provider is unavailable');
    } finally { clearTimeout(timer); }
  }
  return {
    signup: ({ email, password }) => rest('signUp', credentials(email, password, true)),
    login: ({ email, password }) => rest('signInWithPassword', credentials(email, password, false)),
    refresh({ refreshToken }) {
      if (typeof refreshToken !== 'string' || !refreshToken.trim() || refreshToken.length > 16384) fail(400, 'INVALID_ARGUMENT', 'refreshToken is required');
      return rest(null, { grant_type: 'refresh_token', refresh_token: refreshToken }, true);
    },
    async verify(idToken) {
      const auth = getAuth();
      try {
        const user = await auth.verifyIdToken(idToken, true);
        if (typeof user.uid !== 'string' || !user.uid) fail(401, 'UNAUTHENTICATED', 'Invalid authentication token');
        return user;
      } catch (error) {
        if (['auth/id-token-expired', 'auth/id-token-revoked', 'auth/invalid-id-token', 'auth/argument-error', 'auth/user-disabled', 'auth/user-not-found'].includes(error.code) || error instanceof AuthError) {
          fail(401, 'UNAUTHENTICATED', 'Authentication token is invalid or expired');
        }
        fail(503, 'AUTH_UNAVAILABLE', 'Token verification is unavailable');
      }
    },
    async me(uid) {
      const user = await getAuth().getUser(uid);
      return { uid: user.uid, email: user.email ?? null, phoneNumber: user.phoneNumber ?? null, displayName: user.displayName ?? '', emailVerified: user.emailVerified === true };
    },
    async logout(uid) {
      await getAuth().revokeRefreshTokens(uid);
      return { success: true, scope: 'all_devices' };
    },
  };
}
let shared;
const authService = Object.fromEntries(['signup', 'login', 'refresh', 'verify', 'me', 'logout'].map(name => [name, (...args) => (shared ??= createAuthService())[name](...args)]));
module.exports = { createAuthService, authService, AuthError };
