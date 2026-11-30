'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const modulePromise = import('../../frontend/social-auth.mjs');
const { createAuthService } = require('../services/authService');

async function fixture({ sendError, confirmError, delayed = false } = {}) {
  const { createSocialAuth } = await modulePromise;
  const seen = { sends: [], codes: [], clear: 0, signOut: 0, renders: 0 };
  const user = { refreshToken: 'phone-refresh', getIdTokenResult: async () => ({ token: 'phone-id', expirationTime: '2099-01-01T00:00:00Z' }) };
  const confirmation = { confirm: async code => {
    seen.codes.push(code);
    if (confirmError || code !== '123456') throw Object.assign(new Error('private-code'), { code: confirmError || 'auth/invalid-verification-code' });
    return { user };
  } };
  const sdk = {
    initializeApp: () => ({}), initializeAuth: () => ({}), inMemoryPersistence: {}, browserPopupRedirectResolver: {},
    RecaptchaVerifier: class {
      constructor(_auth, container, options) { seen.container = container; seen.size = options.size; }
      async render() { seen.renders++; }
      clear() { seen.clear++; }
    },
    signInWithPhoneNumber: async (_auth, number, verifier) => {
      assert.ok(verifier);
      seen.sends.push(number);
      if (sendError) throw Object.assign(new Error('private-number'), { code: sendError });
      if (delayed) return new Promise(resolve => { seen.finish = () => resolve(confirmation); });
      return confirmation;
    },
    signOut: async () => { seen.signOut++; },
  };
  return { client: await createSocialAuth({}, async () => sdk), seen };
}

test('phone entry normalizes international numbers and rejects ambiguous local numbers', async () => {
  const { normalizePhoneNumber } = await modulePromise;
  assert.equal(normalizePhoneNumber('+82 10-1234-5678'), '+821012345678');
  assert.equal(normalizePhoneNumber('+1 (212) 555-0123'), '+12125550123');
  for (const value of ['01012345678', '+0123456789', '+1', '+1234567890123456', '+1abc2125550123', '']) {
    assert.throws(() => normalizePhoneNumber(value), { code: 'auth/invalid-phone-number' });
  }
});

test('SMS request uses reCAPTCHA and accepts tokens only after the code is confirmed', async () => {
  const { client, seen } = await fixture();
  await client.preparePhone('captcha');
  assert.equal(seen.renders, 1);
  await client.sendPhoneCode('+82 10 1234 5678', 'captcha');
  assert.deepEqual(seen.sends, ['+821012345678']);
  assert.deepEqual(seen.codes, []);
  assert.equal(seen.clear, 1);
  const tokens = await client.confirmPhoneCode('123456');
  assert.equal(tokens.idToken, 'phone-id');
  assert.equal(tokens.refreshToken, 'phone-refresh');
  assert.equal(seen.signOut, 1);
  await assert.rejects(client.confirmPhoneCode('123456'), { code: 'auth/session-expired' });
});

test('an incorrect code can be corrected without sending another SMS', async () => {
  const { client, seen } = await fixture();
  await client.sendPhoneCode('+12125550123', 'captcha');
  await assert.rejects(client.confirmPhoneCode('000000'), { code: 'auth/invalid-verification-code' });
  assert.equal(seen.signOut, 0);
  await client.confirmPhoneCode('123456');
  assert.equal(seen.sends.length, 1);
  assert.equal(seen.signOut, 1);
});

test('failed SMS clears reCAPTCHA and never creates a pending confirmation', async () => {
  const { client, seen } = await fixture({ sendError: 'auth/quota-exceeded' });
  await assert.rejects(client.sendPhoneCode('+12125550123', 'captcha'), { code: 'auth/quota-exceeded' });
  assert.equal(seen.clear, 1);
  await assert.rejects(client.confirmPhoneCode('123456'), { code: 'auth/session-expired' });
});

test('changing or leaving phone entry invalidates an in-flight send', async () => {
  const { client, seen } = await fixture({ delayed: true });
  const pending = assert.rejects(client.sendPhoneCode('+12125550123', 'captcha'), { code: 'PHONE_CANCELLED' });
  client.cancelPhone();
  seen.finish();
  await pending;
  await assert.rejects(client.confirmPhoneCode('123456'), { code: 'auth/session-expired' });
  assert.equal(seen.clear, 1);
});

test('phone profile exposes its verified number without requiring an email', async () => {
  const service = createAuthService({ getAuth: () => ({ getUser: async () => ({ uid: 'phone-member', phoneNumber: '+12125550123', passwordHash: 'private' }) }) });
  assert.deepEqual(await service.me('phone-member'), { uid: 'phone-member', email: null, phoneNumber: '+12125550123', displayName: '', emailVerified: false });
});

test('navigation during server verification cannot install a phone session', async () => {
  const { createApi } = await import('../../frontend/api.mjs');
  const controller = new AbortController();
  let finish;
  const api = createApi({ storage: null, fetchImpl: async () => new Promise(resolve => { finish = () => resolve(new Response(JSON.stringify({ uid: 'phone-member', phoneNumber: '+12125550123' }))); }) });
  const pending = assert.rejects(api.loginWithProvider(async () => ({ idToken: 'phone-id', refreshToken: 'refresh', expiresAt: Date.now() + 60000 }), { signal: controller.signal }), { name: 'AbortError' });
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  finish();
  await pending;
  assert.equal(api.getSession(), null);
});
