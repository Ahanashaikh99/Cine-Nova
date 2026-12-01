'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAuthService } = require('../services/authService');

function service(reply) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: new URL(url), body: JSON.parse(init.body) });
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'Content-Type': 'application/json' } });
  };
  return { auth: createAuthService({ apiKey: 'test-key', getAuth: () => ({}), fetchImpl }), calls };
}

test('password reset asks Firebase for a reset email and returns success', async () => {
  const { auth, calls } = service({ status: 200, body: { email: 'ann@example.com' } });
  assert.deepEqual(await auth.resetPassword({ email: ' ann@example.com ' }), { success: true });
  assert.equal(calls[0].url.pathname, '/v1/accounts:sendOobCode');
  assert.equal(calls[0].url.searchParams.get('key'), 'test-key');
  assert.deepEqual(calls[0].body, { requestType: 'PASSWORD_RESET', email: 'ann@example.com' });
});

test('unknown emails get the same success reply, so accounts cannot be discovered', async () => {
  const { auth } = service({ status: 400, body: { error: { message: 'EMAIL_NOT_FOUND' } } });
  assert.deepEqual(await auth.resetPassword({ email: 'nobody@example.com' }), { success: true });
});

test('bad emails and rate limits are reported', async () => {
  const { auth } = service({ status: 400, body: { error: { message: 'TOO_MANY_ATTEMPTS_TRY_LATER' } } });
  await assert.rejects(auth.resetPassword({ email: 'not-an-email' }), { status: 400 });
  await assert.rejects(auth.resetPassword({ email: 'ann@example.com' }), { status: 429, code: 'AUTH_RATE_LIMITED' });
});

test('the exported auth service exposes password reset', () => {
  const { authService } = require('../services/authService');
  assert.equal(typeof authService.resetPassword, 'function');
});
