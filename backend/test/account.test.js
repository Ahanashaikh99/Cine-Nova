'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTmdbClient } = require('../tmdbClient');
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const page = item => ({ page: 1, total_pages: 1, total_results: 1, results: [item] });
function clientFixture(handler) {
  const calls = [];
  const client = createTmdbClient({ token: 'application-secret', fetchImpl: async (url, init) => {
    calls.push({ url: new URL(url), init });
    return handler(new URL(url), init);
  } });
  return { client, calls };
}
// Low-level TMDb Account client coverage. The Cine-Nova app does not use these methods.

test('all eight Account list endpoints preserve movie, TV, episode, rating and list fields', async () => {
  const cases = [
    ['getFavoriteMovies', 'favorite/movies', { id: 10, title: 'Movie' }],
    ['getFavoriteTv', 'favorite/tv', { id: 11, name: 'TV' }],
    ['getAccountLists', 'lists', { id: 12, name: 'My list', item_count: 5 }],
    ['getRatedMovies', 'rated/movies', { id: 10, title: 'Movie', rating: 8 }],
    ['getRatedTv', 'rated/tv', { id: 11, name: 'TV', rating: 9 }],
    ['getRatedTvEpisodes', 'rated/tv/episodes', { id: 13, name: 'Episode', rating: 7.5, show_id: 11, season_number: 2, episode_number: 3 }],
    ['getWatchlistMovies', 'watchlist/movies', { id: 10, title: 'Movie' }],
    ['getWatchlistTv', 'watchlist/tv', { id: 11, name: 'TV' }],
  ];
  for (const [method, path, item] of cases) {
    const { client, calls } = clientFixture(() => json(page({ ...item, secret_extra: 'omit' })));
    const result = await client[method](42, 'user-session', method === 'getAccountLists' ? { page: '2' } : { page: '2', language: 'ko-KR', sortBy: 'created_at.desc' });
    assert.equal(calls[0].url.pathname, `/3/account/42/${path}`);
    assert.equal(calls[0].url.searchParams.get('session_id'), 'user-session');
    assert.equal(calls[0].url.searchParams.get('page'), '2');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer application-secret');
    assert.equal(result.results[0].id, item.id);
    assert.equal(result.results[0].secret_extra, undefined);
    if (item.rating) assert.equal(result.results[0].rating, item.rating);
    if (item.show_id) assert.equal(result.results[0].show_id, item.show_id);
  }
});

test('favorite and watchlist mutations support add/remove with actual JSON booleans', async () => {
  const { client, calls } = clientFixture(() => json({ status_code: 13 }, 201));
  for (const [method, field] of [['addFavorite', 'favorite'], ['addToWatchlist', 'watchlist']]) {
    for (const enabled of [true, false]) {
      assert.deepEqual(await client[method](42, 'user-session', { media_type: 'tv', media_id: '11', [field]: enabled }), { success: true, status_code: 13 });
      const call = calls.at(-1);
      assert.equal(call.init.method, 'POST');
      assert.equal(call.url.pathname, `/3/account/42/${field}`);
      assert.deepEqual(JSON.parse(call.init.body), { media_type: 'tv', media_id: 11, [field]: enabled });
    }
  }
});

test('private requests never cache or coalesce across users and reads see mutations immediately', async () => {
  let favorite = false;
  const { client, calls } = clientFixture((url, init) => {
    if (init.method === 'POST') { favorite = JSON.parse(init.body).favorite; return json({ status_code: 1 }); }
    return json(page({ id: 10, title: `${url.searchParams.get('session_id')}:${favorite}` }));
  });
  await Promise.all([client.getFavoriteMovies(42, 'alice'), client.getFavoriteMovies(42, 'bob'), client.getFavoriteMovies(42, 'alice')]);
  assert.equal(calls.length, 3);
  await client.addFavorite(42, 'alice', { media_type: 'movie', media_id: 10, favorite: true });
  assert.equal((await client.getFavoriteMovies(42, 'alice')).results[0].title, 'alice:true');
  assert.deepEqual(client.getCacheStats(), { hits: 0, misses: 0, coalesced: 0, upstreamRequests: 0, keys: 0, ttlSeconds: 300 });
});

test('TMDb session lifecycle uses private GET, POST and DELETE and strips unexpected fields', async () => {
  const { client, calls } = clientFixture(url => {
    if (url.pathname.endsWith('/token/new')) return json({ success: true, request_token: 'request', expires_at: '2099-01-01 00:00:00 UTC' });
    if (url.pathname.endsWith('/session/new')) return json({ success: true, session_id: 'session' });
    if (url.pathname.endsWith('/session')) return json({ success: true });
    return json({ id: 42, username: 'alice', private_extra: 'omit' });
  });
  await client.createRequestToken();
  await client.createSession('request');
  assert.equal((await client.getAccountDetails('session')).private_extra, undefined);
  await client.deleteSession('session');
  assert.equal(calls[2].url.pathname, '/3/account');
  assert.deepEqual(JSON.parse(calls[1].init.body), { request_token: 'request' });
  assert.equal(calls[3].init.method, 'DELETE');
  assert.deepEqual(JSON.parse(calls[3].init.body), { session_id: 'session' });
});

test('Account input validation rejects session injection and invalid list/mutation options before network', async () => {
  const { client, calls } = clientFixture(() => { throw new Error('must not fetch'); });
  for (const action of [
    () => client.getAccountDetails(''), () => client.getFavoriteMovies('../42', 'session'),
    () => client.getFavoriteTv(42, 'session', { page: ['1', '2'] }),
    () => client.getRatedTv(42, 'session', { sortBy: 'popularity.desc' }),
    () => client.getAccountLists(42, 'session', { language: 'en-US' }),
    () => client.addFavorite(42, 'session', { media_type: 'movie', media_id: 10, favorite: 'false' }),
    () => client.addToWatchlist(42, 'session', { media_type: 'person', media_id: 10, watchlist: true }),
    () => client.createSession('token?session_id=other'),
  ]) await assert.rejects(async () => action(), error => error.status === 400);
  assert.equal(calls.length, 0);
});

test('Account malformed responses and upstream errors cannot expose tokens or upstream bodies', async () => {
  for (const [body, status, expected] of [[{ secret: 'user-session' }, 200, 502], [{ secret: 'user-session' }, 401, 401], [{ secret: 'user-session' }, 429, 429]]) {
    const { client } = clientFixture(() => json(body, status, { 'retry-after': '3' }));
    await assert.rejects(() => client.getRatedTv(42, 'user-session'), error => error.status === expected && !JSON.stringify(error).includes('user-session'));
  }
  const { client } = clientFixture(() => json({ success: false, status_code: 34, status_message: 'user-session' }));
  await assert.rejects(() => client.addFavorite(42, 'user-session', { media_type: 'movie', media_id: 10, favorite: true }), error => error.code === 'UPSTREAM_REJECTED');
});

