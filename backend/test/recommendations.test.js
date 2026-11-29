'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createRecommendationService, MAX_SOURCE_PAGES, MAX_SEEDS, CONCURRENCY } = require('../services/recommendationService');
const { createAccountRouter } = require('../routes/account');
const { AuthError } = require('../services/authService');

const movie = id => ({ id, title: `Movie ${id}`, vote_count: id, media_type: 'movie' });
const page = (ids, totalPages = 1) => ({ page: 1, total_pages: totalPages, total_results: ids.length, results: ids.map(movie) });
function fixture({ lists = { favorites: [1], watchlist: [2] }, handler = () => page([100, 101]) } = {}) {
  const accountCalls = [];
  const relatedCalls = [];
  const library = { async list(uid, field, mediaType, options) {
    assert.equal(mediaType, 'movie');
    accountCalls.push({ uid, field, options });
    const type = field === 'favorite' ? 'favorites' : 'watchlist';
    return typeof lists === 'function' ? lists(uid, type, options) : page(lists[type]);
  } };
  const client = Object.fromEntries(['getMovieRecommendations', 'getSimilarMovies'].map(method => [method, async (id, options) => {
    relatedCalls.push({ method, id, options }); return handler(id, method, options);
  }]));
  return { service: createRecommendationService({ client, library }), library, accountCalls, relatedCalls };
}

test('personalization combines both lists, removes saved/duplicate films, ranks common matches and explains reasons', async () => {
  const { service, accountCalls } = fixture({ handler: id => page([1, 2, 100, 100, id === 1 ? 101 : 102]) });
  const data = await service.recommend('alice', { language: 'ko-KR' });
  assert.deepEqual(data.results.map(m => m.id), [100, 101, 102]);
  assert.equal(data.results[0].reasons.length, 2);
  assert.deepEqual(data.results[0].reasons[0].relations, ['recommendation', 'similar']);
  assert.equal(data.results[0].reasons[0].title, 'Movie 1');
  assert.ok(data.results[1].recommendation_score > data.results[2].recommendation_score, 'favorites receive more weight');
  assert.equal(data.partial, false);
  assert.ok(accountCalls.every(call => call.uid === 'alice' && call.options.language === 'ko-KR' && call.options.sortBy === 'created_at.desc'));
});

test('all pages within the source budget contribute to exclusions, even when only favorites supply seeds', async () => {
  const { service, relatedCalls, accountCalls } = fixture({
    lists: (_uid, type, options) => type === 'favorites' ? page([1]) : page(options.page === 1 ? [2] : [100], 2),
    handler: () => page([1, 2, 100, 101]),
  });
  const data = await service.recommend('alice', { source: 'favorites' });
  assert.deepEqual(data.results.map(m => m.id), [101]);
  assert.ok(relatedCalls.every(call => call.id === 1));
  assert.equal(accountCalls.length, 3);
  assert.equal(data.library.watchlist.pages_read, 2);
});

test('source selection, overlap and result pagination are deterministic', async () => {
  const { service, relatedCalls } = fixture({ lists: { favorites: [1, 2], watchlist: [2, 3] }, handler: () => page([100, 101, 102]) });
  const first = await service.recommend('alice', { source: 'watchlist', page_size: 2 });
  const second = await service.recommend('alice', { source: 'watchlist', page_size: 2, page: 2 });
  assert.equal(first.total_pages, 2);
  assert.equal(second.results.length, 1);
  assert.equal(first.total_results, 3);
  assert.deepEqual(first.based_on.map(m => m.id), [2, 3]);
  assert.ok(relatedCalls.every(call => call.id !== 1));
  assert.deepEqual([...first.results, ...second.results].map(m => m.id), [100, 101, 102]);
  const beyond = await service.recommend('alice', { source: 'watchlist', page: 100 });
  assert.deepEqual(beyond.results, []);
});

test('different users and a changed saved list never reuse personalized results', async () => {
  let aliceId = 1;
  const { service, accountCalls } = fixture({ lists: (uid, type) => page(type === 'favorites' ? [uid === 'alice' ? aliceId : 2] : []),
    handler: id => page([id + 100]) });
  assert.equal((await service.recommend('alice')).results[0].id, 101);
  assert.equal((await service.recommend('bob')).results[0].id, 102);
  aliceId = 3;
  assert.equal((await service.recommend('alice')).results[0].id, 103);
  assert.equal(accountCalls.length, 6);
});

test('empty selected lists produce explicit empty results and never fetch unrelated trending films', async () => {
  const { service, relatedCalls } = fixture({ lists: { favorites: [], watchlist: [2] } });
  const data = await service.recommend('alice', { source: 'favorites' });
  assert.equal(data.reason, 'EMPTY_SOURCE');
  assert.equal(data.total_pages, 0);
  assert.deepEqual(data.results, []);
  assert.equal(relatedCalls.length, 0);
});

test('source pages, seed count and simultaneous TMDb requests are bounded and truncation is explicit', async () => {
  let active = 0;
  let maximum = 0;
  const { service, accountCalls, relatedCalls } = fixture({
    lists: (_uid, type, options) => page(Array.from({ length: 20 }, (_, i) => (type === 'favorites' ? 0 : 1000) + options.page * 20 + i), 100),
    handler: async () => {
      maximum = Math.max(maximum, ++active);
      await new Promise(resolve => setTimeout(resolve, 2));
      active--;
      return page([5000]);
    },
  });
  const data = await service.recommend('alice');
  assert.equal(accountCalls.length, MAX_SOURCE_PAGES * 2);
  assert.equal(relatedCalls.length, MAX_SEEDS * 2);
  assert.ok(maximum <= CONCURRENCY);
  assert.equal(data.based_on.length, MAX_SEEDS);
  assert.ok(data.based_on.some(seed => seed.sources.includes('favorites')));
  assert.ok(data.based_on.some(seed => seed.sources.includes('watchlist')));
  assert.equal(data.partial, true);
  assert.equal(data.exclusions_complete, false);
  assert.equal(data.library.favorites.truncated, true);
});

test('partial recommendation failures are disclosed; total upstream failure and account failure are errors', async () => {
  const failure = new AuthError(502, 'UPSTREAM_FAILURE', 'Provider unavailable');
  const { service } = fixture({ handler: (_id, method) => { if (method === 'getSimilarMovies') throw failure; return page([100]); } });
  const data = await service.recommend('alice');
  assert.equal(data.partial, true);
  assert.equal(data.failed_requests, 2);
  assert.equal(data.results.length, 1);
  const allFail = fixture({ handler: () => { throw failure; } });
  await assert.rejects(() => allFail.service.recommend('alice'), error => error === failure);
  const accountFail = fixture({ lists: () => { throw new AuthError(503, 'LIBRARY_UNAVAILABLE', 'Try again later'); } });
  await assert.rejects(() => accountFail.service.recommend('alice'), error => error.status === 503);
  assert.equal(accountFail.relatedCalls.length, 0);
});

test('personalization validates options before reading private data', async () => {
  const { service, accountCalls } = fixture();
  for (const options of [{ source: 'unknown' }, { page: [1, 2] }, { page_size: 51 }, { language: '../../' }, { account_id: 42 }, { page: '' }]) {
    await assert.rejects(() => service.recommend('alice', options), error => error.status === 400);
  }
  assert.equal(accountCalls.length, 0);
});

test('personalized HTTP endpoint uses the verified user, rejects identity overrides and never caches output', async t => {
  const { service, library, accountCalls } = fixture();
  const auth = { async verify(token) {
    if (!['alice', 'bob'].includes(token)) throw new AuthError(401, 'UNAUTHENTICATED', 'Invalid token');
    return { uid: token };
  } };
  const app = express(); app.use('/api/account', createAccountRouter({ auth, library, recommendations: service }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/account/recommendations`;
  assert.equal((await fetch(base)).status, 401);
  assert.equal(accountCalls.length, 0);
  const result = await fetch(base + '?language=ko-KR&page_size=1', { headers: { Authorization: 'Bearer alice' } });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal((await result.json()).results.length, 1);
  assert.ok(accountCalls.every(call => call.uid === 'alice'));
  assert.equal((await fetch(base + '?uid=bob', { headers: { Authorization: 'Bearer alice' } })).status, 400);
  assert.equal((await fetch(base + '?page=1&page=2', { headers: { Authorization: 'Bearer alice' } })).status, 400);
  assert.equal(accountCalls.length, 2);
});
