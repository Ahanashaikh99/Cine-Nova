'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { browserAuthConfig, webContentSecurityPolicy } = require('../config/firebaseWeb');
const { createAuthRouter } = require('../routes/auth');
const modules = Promise.all([import('../../frontend/social-auth.mjs'), import('../../frontend/api.mjs')]);

test('social config exposes only public web fields and rejects missing or injectable domains', () => {
  const env = { FIREBASE_WEB_API_KEY: 'public-key', FIREBASE_PROJECT_ID: 'movie-project', FIREBASE_APP_ID: 'web-app-id', TMDB_API_KEY: 'private-tmdb', GOOGLE_APPLICATION_CREDENTIALS: 'private-admin' };
  assert.deepEqual(browserAuthConfig(env), { apiKey: 'public-key', projectId: 'movie-project', authDomain: 'movie-project.firebaseapp.com', appId: 'web-app-id' });
  assert.throws(() => browserAuthConfig({}), { status: 503, code: 'SOCIAL_AUTH_NOT_CONFIGURED' });
  for (const domain of ['evil.test; script-src *', 'https://login.example.com', 'user@evil.test', 'evil.test/path']) {
    assert.throws(() => browserAuthConfig({ ...env, FIREBASE_AUTH_DOMAIN: domain }), { status: 503 });
    assert.equal(webContentSecurityPolicy({ ...env, FIREBASE_AUTH_DOMAIN: domain }).includes(domain), false);
  }
  const csp = webContentSecurityPolicy({ ...env, FIREBASE_AUTH_DOMAIN: 'login.example.com' });
  assert.match(csp, /frame-src 'self'[^;]*https:\/\/login.example.com;/);
  assert.match(csp, /https:\/\/www.gstatic.com\/firebasejs\/13.4.0\//);
  assert.equal(csp.includes('private-tmdb'), false);
});

test('public config endpoint requires no sign-in and returns no-store responses', async t => {
  const app = express();
  app.use('/api/auth', createAuthRouter({}, (_req, _res, next) => next(), () => browserAuthConfig({ FIREBASE_WEB_API_KEY: 'web-key', FIREBASE_PROJECT_ID: 'fixture-project' })));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/config`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { apiKey: 'web-key', projectId: 'fixture-project', authDomain: 'fixture-project.firebaseapp.com' });
});

function sdkFixture(error) {
  const seen = { providers: [], signedOut: 0 };
  class Provider {
    constructor(id) { this.id = id; this.scopes = []; }
    addScope(scope) { this.scopes.push(scope); }
    setCustomParameters(params) { this.params = params; }
  }
  const sdk = {
    initializeApp: config => ({ config }),
    initializeAuth: (_app, options) => { seen.options = options; return {}; },
    inMemoryPersistence: { type: 'NONE' }, browserPopupRedirectResolver: {},
    OAuthProvider: Provider, GoogleAuthProvider: class extends Provider { constructor() { super('google.com'); } },
    signInWithPopup: async (_auth, provider) => {
      seen.providers.push(provider);
      if (error) throw error;
      return { user: { refreshToken: 'firebase-refresh', getIdTokenResult: async () => ({ token: 'firebase-id', expirationTime: '2099-01-01T00:00:00Z' }) } };
    },
    signOut: async () => { seen.signedOut++; },
  };
  return { sdk, seen };
}

test('Google popup flow use Firebase tokens, memory persistence, and clear the SDK session', async () => {
  const [{ createSocialAuth }] = await modules;
  const { sdk, seen } = sdkFixture();
  const social = await createSocialAuth({}, async () => sdk);
  for (const name of ['google']) {
    const result = await social.signIn(name);
    assert.equal(result.idToken, 'firebase-id');
    assert.equal(result.refreshToken, 'firebase-refresh');
    assert.equal(result.expiresAt, Date.parse('2099-01-01T00:00:00Z'));
  }
  assert.equal(seen.options.persistence.type, 'NONE');
  assert.deepEqual(seen.providers.map(p => p.id), ['google.com']);
  assert.deepEqual(seen.providers[0].params, { prompt: 'select_account' });
  assert.equal(seen.signedOut, 1);
});

test('popup cancellation cleans up SDK state and errors never echo provider details', async () => {
  const [{ createSocialAuth, socialAuthError }] = await modules;
  const error = Object.assign(new Error('secret-provider-token'), { code: 'auth/popup-closed-by-user' });
  const { sdk, seen } = sdkFixture(error);
  const social = await createSocialAuth({}, async () => sdk);
  await assert.rejects(social.signIn('google'), value => value === error);
  assert.equal(seen.signedOut, 1);
  assert.match(socialAuthError(error), /cancelled/);
  assert.equal(socialAuthError(error).includes('secret-provider-token'), false);
  assert.match(socialAuthError({ code: 'auth/account-exists-with-different-credential' }), /original method/);
});

test('social session is stored only after server verification and uses the verified identity', async () => {
  const [, { createApi }] = await modules;
  const stored = new Map();
  const calls = [];
  const api = createApi({ storage: { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) }, fetchImpl: async (url, options) => {
    calls.push({ url, options });
    assert.equal(stored.size, 0);
    return new Response(JSON.stringify({ uid: 'verified-member', email: null, phoneNumber: '+821012345678' }));
  } });
  await api.loginWithProvider(async () => ({ uid: 'untrusted', email: 'untrusted@example.test', idToken: 'firebase-id', refreshToken: 'firebase-refresh', expiresAt: Date.now() + 3600000 }));
  assert.equal(calls[0].url, '/api/auth/me');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer firebase-id');
  assert.equal(calls[0].options.body, undefined);
  assert.deepEqual(api.getSession(), { uid: 'verified-member', email: null, phoneNumber: '+821012345678' });
  assert.equal(stored.size, 1);
});

test('server-rejected social tokens cannot create a session', async () => {
  const [, { createApi }] = await modules;
  const api = createApi({ storage: null, fetchImpl: async () => new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED' } }), { status: 401 }) });
  await assert.rejects(api.loginWithProvider(async () => ({ idToken: 'wrong-project', refreshToken: 'refresh', expiresAt: Date.now() + 3600000 })), { status: 401 });
  assert.equal(api.getSession(), null);
});

test('a late provider callback cannot restore a logged-out session', async () => {
  const [, { createApi }] = await modules;
  const api = createApi({ storage: null, fetchImpl: async () => new Response(JSON.stringify({ uid: 'member' })) });
  let finish;
  const pending = assert.rejects(api.loginWithProvider(() => new Promise(resolve => { finish = resolve; })), { code: 'SESSION_CHANGED' });
  await api.logout();
  finish({ idToken: 'firebase-id', refreshToken: 'refresh', expiresAt: Date.now() + 3600000 });
  await pending;
  assert.equal(api.getSession(), null);
});
