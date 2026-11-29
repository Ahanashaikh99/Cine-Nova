'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createAuthService, AuthError } = require('../services/authService');
const { createAuthRouter } = require('../routes/auth');
const { authRateLimit } = require('../middleware/auth');
const { errorHandler } = require('../middleware/errorHandler');

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const tokens = { localId: 'alice', email: 'alice@example.test', idToken: 'firebase-id', refreshToken: 'firebase-refresh', expiresIn: '3600' };
const credentials = { email: 'alice@example.test', password: 'test-password' };
function fixture(handler = () => json(tokens), admin = {}) {
  const calls = [];
  const auth = createAuthService({ apiKey: 'firebase-key', getAuth: () => admin, fetchImpl: async (url, init) => {
    calls.push({ url: new URL(url), init }); return handler(url, init);
  } });
  return { auth, calls };
}

test('Cine-Nova signup/login delegate passwords to Firebase and return only safe token fields', async () => {
  const { auth, calls } = fixture(() => json({ ...tokens, passwordHash: 'never-return' }));
  const signup = await auth.signup(credentials);
  await auth.login(credentials);
  assert.equal(signup.uid, 'alice');
  assert.equal(signup.expiresIn, 3600);
  assert.equal(signup.passwordHash, undefined);
  assert.equal(calls[0].url.pathname, '/v1/accounts:signUp');
  assert.equal(calls[1].url.pathname, '/v1/accounts:signInWithPassword');
  assert.deepEqual(JSON.parse(calls[0].init.body), { ...credentials, returnSecureToken: true });
});

test('refresh uses Firebase securetoken form encoding and normalizes rotated credentials', async () => {
  const { auth, calls } = fixture(() => json({ user_id: 'alice', id_token: 'new-id', refresh_token: 'new-refresh', expires_in: '3600' }));
  const result = await auth.refresh({ refreshToken: 'old+token&=' });
  assert.equal(calls[0].url.origin, 'https://securetoken.googleapis.com');
  const form = new URLSearchParams(calls[0].init.body);
  assert.equal(form.get('grant_type'), 'refresh_token');
  assert.equal(form.get('refresh_token'), 'old+token&=');
  assert.equal(result.refreshToken, 'new-refresh');
});

test('invalid email, short signup passwords and invalid refresh tokens never reach Firebase', async () => {
  const { auth, calls } = fixture();
  for (const action of [
    () => auth.signup({ ...credentials, email: ['alice@example.test'] }),
    () => auth.signup({ ...credentials, password: 'short' }),
    () => auth.login({ email: 'invalid', password: 'test' }),
    () => auth.refresh({ refreshToken: [] }),
  ]) await assert.rejects(async () => action(), error => error.status === 400);
  assert.equal(calls.length, 0);
});

test('Firebase provider errors are mapped without exposing passwords or provider messages', async () => {
  for (const [code, status] of [['EMAIL_EXISTS', 409], ['INVALID_LOGIN_CREDENTIALS', 401], ['USER_DISABLED', 401], ['INVALID_REFRESH_TOKEN', 401], ['TOO_MANY_ATTEMPTS_TRY_LATER', 429], ['WEAK_PASSWORD : private-policy', 400], ['secret-password', 502]]) {
    const { auth } = fixture(() => json({ error: { message: code } }, 400));
    await assert.rejects(() => auth.login(credentials), error => error.status === status && !error.message.includes('secret-password') && !error.message.includes('private-policy'));
  }
});

test('Firebase configuration, network, malformed response and timeout failures are explicit', async () => {
  await assert.rejects(() => createAuthService({ apiKey: '' }).login(credentials), error => error.status === 503);
  for (const handler of [() => { throw new Error('secret-password'); }, () => new Response('secret-password'), () => json({})]) {
    await assert.rejects(() => fixture(handler).auth.login(credentials), error => error.status === 502 && !error.message.includes('secret-password'));
  }
  const auth = createAuthService({ apiKey: 'key', getAuth: () => ({}), timeoutMs: 5, fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('secret-password')))) });
  await assert.rejects(() => auth.login(credentials), error => error.status === 504);
});

test('verification checks revocation, profile excludes provider secrets, and logout revokes every device', async () => {
  const calls = [];
  let revoked = false;
  const { auth } = fixture(undefined, {
    async verifyIdToken(token, checkRevoked) {
      calls.push({ token, checkRevoked });
      if (revoked) throw Object.assign(new Error('secret'), { code: 'auth/id-token-revoked' });
      return { uid: 'alice' };
    },
    async getUser(uid) { return { uid, email: 'alice@example.test', displayName: 'Alice', emailVerified: true, passwordHash: 'secret' }; },
    async revokeRefreshTokens(uid) { assert.equal(uid, 'alice'); revoked = true; },
  });
  await auth.verify('valid-token');
  assert.deepEqual(calls[0], { token: 'valid-token', checkRevoked: true });
  assert.deepEqual(await auth.me('alice'), { uid: 'alice', email: 'alice@example.test', phoneNumber: null, displayName: 'Alice', emailVerified: true });
  assert.deepEqual(await auth.logout('alice'), { success: true, scope: 'all_devices' });
  await assert.rejects(() => auth.verify('valid-token'), error => error.status === 401 && !error.message.includes('secret'));
});

test('auth routes handle signup/login/refresh/me/logout and apply no-store and rate limits', async t => {
  let revoked = false;
  let now = 1000;
  const auth = {
    signup: async () => tokens, login: async () => tokens, refresh: async () => tokens,
    verify: async token => {
      if (token !== 'valid' || revoked) throw new AuthError(401, 'UNAUTHENTICATED', 'Invalid token');
      return { uid: 'alice' };
    },
    me: async uid => ({ uid }), logout: async () => { revoked = true; return { success: true }; },
  };
  const app = express(); app.use(express.json());
  app.use('/api/auth', createAuthRouter(auth, authRateLimit({ limit: 4, windowMs: 1000, now: () => now })));
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/auth`;
  const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer valid' };
  for (const [path, body, status] of [['signup', credentials, 201], ['login', credentials, 200], ['refresh', { refreshToken: 'refresh' }, 200]]) {
    const result = await fetch(`${base}/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal(result.status, status);
    assert.equal(result.headers.get('cache-control'), 'no-store');
  }
  assert.equal((await fetch(base + '/signup', { method: 'POST', headers, body: JSON.stringify({ ...credentials, uid: 'admin' }) })).status, 400);
  const blocked = await fetch(base + '/login', { method: 'POST', headers, body: JSON.stringify(credentials) });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '1');
  now += 1001;
  assert.equal((await fetch(base + '/login', { method: 'POST', headers, body: JSON.stringify(credentials) })).status, 200);
  assert.equal((await fetch(base + '/me')).status, 401);
  assert.equal((await fetch(base + '/me', { headers })).status, 200);
  assert.equal((await fetch(base + '/logout', { method: 'POST', headers })).status, 200);
  assert.equal((await fetch(base + '/me', { headers })).status, 401);
  const malformed = await fetch(base + '/login', { method: 'POST', headers, body: '{"password":"secret-password",broken' });
  assert.equal(malformed.status, 400);
  assert.ok(!(await malformed.text()).includes('secret-password'));
});

test('main server exposes auth/account routes without requiring credentials at startup', async t => {
  const app = require('../server');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = await (await fetch(base)).json();
  assert.equal(root.endpoints.auth, '/api/auth');
  assert.equal(root.endpoints.account, '/api/account');
  assert.equal(root.endpoints.reviews, '/api/reviews/movie/550');
  assert.equal((await fetch(base + '/api/account')).status, 401);
  assert.equal((await fetch(base + '/api/auth/me')).status, 401);
  assert.equal((await fetch(base + '/api/reviews/mine')).status, 401);
});
