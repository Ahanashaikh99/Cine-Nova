'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const modules = Promise.all([import('../../frontend/api.mjs'), import('../../frontend/ui.mjs')]);
test('TMDb review cards escape text, preserve unrated reviews and only link to TMDb', async () => {
  const [, { tmdbReviewCards }] = await modules;
  const html = tmdbReviewCards([{ id: 'safe-id', author: '<img src=x>', content: '<script>bad()</script>' + 'x'.repeat(701), rating: null, url: 'javascript:bad()' },
    { id: '../bad', content: 'No rating', rating: 0 }]);
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('javascript:'));
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /Read full review/);
  assert.match(html, /https:\/\/www.themoviedb.org\/review\/safe-id/);
  assert.equal((html.match(/review-score/g) || []).length, 1);
  assert.match(html, /0\.0/);
});
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });
const tokens = { uid: 'member', email: 'member@example.test', idToken: 'test-id', refreshToken: 'test-refresh', expiresIn: 3600 };
function storage(initial = null) {
  const map = new Map(initial ? [['cinenova.session', JSON.stringify(initial)]] : []);
  return { getItem: key => map.get(key), setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) };
}

test('saved collection errors explain database failures and preserve the member session', async () => {
  const [{ createApi, friendlyError }] = await modules;
  for (const [code, expected] of [
    ['LIBRARY_NOT_CONFIGURED', /database has not been enabled/],
    ['LIBRARY_ACCESS_DENIED', /server cannot access/],
    ['LIBRARY_UNAVAILABLE', /temporarily unavailable/],
  ]) {
    const api = createApi({ storage: storage({ ...tokens, expiresAt: Date.now() + 3600000 }),
      fetchImpl: async () => response({ error: { code } }, 503) });
    await assert.rejects(api.request('/account/favorite', { auth: true, method: 'POST', body: { media_type: 'movie', media_id: 550, favorite: true } }), error => {
      assert.match(friendlyError(error), expected);
      return true;
    });
    assert.equal(api.getSession().uid, 'member');
  }
});

test('web API sends credentials only to authenticated API calls and stores no password', async () => {
  const [{ createApi }] = await modules;
  const calls = [];
  const store = storage();
  const api = createApi({ storage: store, fetchImpl: async (url, init) => { calls.push({ url, init }); return response(url === '/api/auth/login' ? tokens : {}); } });
  await api.login('login', 'member@example.test', 'test-password');
  await api.request('/movies/trending');
  await api.request('/account/connection', { auth: true });
  assert.equal(calls[0].init.headers.Authorization, undefined);
  assert.equal(calls[1].init.headers.Authorization, undefined);
  assert.equal(calls[2].init.headers.Authorization, 'Bearer test-id');
  assert.equal(store.getItem('cinenova.session').includes('test-password'), false);
  assert.deepEqual(api.getSession(), { uid: 'member', email: 'member@example.test' });
});

test('concurrent private requests share an expired-session refresh and preserve email', async () => {
  const [{ createApi }] = await modules;
  let refreshes = 0;
  const seen = [];
  const api = createApi({ storage: storage({ ...tokens, expiresAt: 1 }), now: () => 1000,
    fetchImpl: async (url, init) => {
      if (url === '/api/auth/refresh') { refreshes++; await new Promise(resolve => setImmediate(resolve)); return response({ uid: 'member', idToken: 'rotated-id', refreshToken: 'rotated-refresh', expiresIn: 3600 }); }
      seen.push(init.headers.Authorization); return response({});
    },
  });
  await Promise.all([api.request('/account', { auth: true }), api.request('/reviews/mine', { auth: true })]);
  assert.equal(refreshes, 1);
  assert.deepEqual(seen, ['Bearer rotated-id', 'Bearer rotated-id']);
  assert.equal(api.getSession().email, tokens.email);
});

test('Firebase rejection refreshes once, while TMDb rejection preserves the Cine-Nova session', async () => {
  const [{ createApi }] = await modules;
  const calls = [];
  let rejectFirebase = true;
  const api = createApi({ storage: storage({ ...tokens, expiresAt: Date.now() + 3600000 }),
    fetchImpl: async url => {
      calls.push(url);
      if (url === '/api/auth/refresh') return response(tokens);
      if (url === '/api/account') return response({ error: { code: 'TMDB_UNAUTHORIZED', message: 'Reconnect TMDb' } }, 401);
      if (rejectFirebase) { rejectFirebase = false; return response({ error: { code: 'UNAUTHENTICATED' } }, 401); }
      return response({ results: [] });
    },
  });
  await api.request('/reviews/mine', { auth: true });
  await assert.rejects(api.request('/account', { auth: true }), { code: 'TMDB_UNAUTHORIZED' });
  assert.equal(calls.filter(url => url === '/api/auth/refresh').length, 1);
  assert.ok(api.getSession());
});

test('invalid refresh clears the tab session without retry loops', async () => {
  const [{ createApi }] = await modules;
  let calls = 0;
  const store = storage({ ...tokens, expiresAt: 1 });
  const api = createApi({ storage: store, fetchImpl: async () => { calls++; return response({ error: { code: 'INVALID_CREDENTIALS' } }, 401); } });
  await assert.rejects(api.request('/account', { auth: true }), { status: 401 });
  assert.equal(calls, 1);
  assert.equal(api.getSession(), null);
  assert.equal(store.getItem('cinenova.session'), undefined);
});

test('logout clears the local session even when server revocation fails', async () => {
  const [{ createApi }] = await modules;
  const api = createApi({ storage: storage({ ...tokens, expiresAt: Date.now() + 3600000 }), fetchImpl: async () => response({ error: 'Unavailable' }, 503) });
  await assert.rejects(api.logout(), { status: 503 });
  assert.equal(api.getSession(), null);
});

test('late refresh cannot overwrite a newly signed-in account', async () => {
  const [{ createApi }] = await modules;
  let completeRefresh;
  const api = createApi({ storage: storage({ ...tokens, expiresAt: 1 }), fetchImpl: async url => {
    if (url === '/api/auth/refresh') return new Promise(resolve => { completeRefresh = () => resolve(response(tokens)); });
    return response({ ...tokens, uid: 'new-member', email: 'new@example.test' });
  } });
  const pending = assert.rejects(api.request('/account', { auth: true }), { code: 'SESSION_CHANGED' });
  await api.login('login', 'new@example.test', 'another-password');
  completeRefresh();
  await pending;
  assert.equal(api.getSession().uid, 'new-member');
});

test('web API handles empty responses, malformed JSON, and cancelled navigation', async () => {
  const [{ createApi }] = await modules;
  const api = createApi({ storage: storage(), fetchImpl: async url => url.endsWith('/empty') ? new Response(null, { status: 204 }) : new Response('<html>Unavailable</html>', { status: 502 }) });
  assert.equal(await api.request('/empty'), null);
  await assert.rejects(api.request('/broken'), { code: 'INVALID_RESPONSE' });
  const controller = new AbortController();
  controller.abort();
  const cancelled = createApi({ storage: storage(), fetchImpl: async (_, init) => { init.signal.throwIfAborted(); } });
  await assert.rejects(cancelled.request('/movies/trending', { signal: controller.signal }), { name: 'AbortError' });
});

test('render helpers escape API text, reject arbitrary image origins, and encode search queries', async () => {
  const [, ui] = await modules;
  const html = ui.poster({ id: 1, title: '<img src=x onerror=alert(1)>', poster_path: '//evil.example/x', release_date: '2026-01-01' });
  assert.equal(html.includes('<img src=x'), false);
  assert.match(html, /&lt;img/);
  assert.equal(ui.imageUrl('https://evil.example/x'), '');
  assert.equal(ui.imageUrl('//evil.example/x'), '');
  assert.equal(ui.imageUrl('/safe.jpg'), 'https://image.tmdb.org/t/p/w500/safe.jpg');
  assert.equal(ui.route('/search', { query: 'A&B / test', type: 'movie' }), '#/search?query=A%26B+%2F+test&type=movie');
});

test('Express serves web assets and preserves the API root without exposing server files', async t => {
  const app = require('../server');
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = await fetch(`${base}/`).then(res => res.json());
  assert.equal(root.status, 'online');
  assert.equal(root.web, '/app/');
  const html = await fetch(`${base}/app/`);
  assert.match(html.headers.get('content-type'), /text\/html/);
  assert.match(html.headers.get('content-security-policy'), /connect-src 'self'/);
  assert.match(await html.text(), /app\.mjs/);
  const module = await fetch(`${base}/app/app.mjs`);
  assert.match(module.headers.get('content-type'), /javascript/);
  assert.equal((await fetch(`${base}/app/.env`)).status, 404);
  assert.equal((await fetch(`${base}/app/server.js`)).status, 404);
});
