'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createRecommendationService, MAX_SOURCE_PAGES, MAX_SEEDS, CONCURRENCY } = require('../services/recommendationService');
const { createAccountRouter } = require('../routes/account');
const { AuthError } = require('../services/authService');

const movie = id => ({ id, title: `Movie ${id}`, vote_count: id, media_type: 'movie' });
const tv = id => ({ id, name: `Series ${id}`, vote_count: id, media_type: 'tv' });
const page = (ids, totalPages = ids.length ? 1 : 0, mediaType = 'movie') => ({ page: 1, total_pages: totalPages, total_results: ids.length, results: ids.map(mediaType === 'tv' ? tv : movie) });
function fixture({ lists = { favorites: [1], watchlist: [2] }, tvLists = { favorites: [], watchlist: [] },
  handler = () => page([100, 101]), tvHandler = () => page([200, 201], 1, 'tv'), catalog = {} } = {}) {
  const accountCalls = [];
  const relatedCalls = [];
  const library = { async list(uid, field, mediaType, options) {
    assert.ok(['movie', 'tv'].includes(mediaType));
    accountCalls.push({ uid, field, mediaType, options });
    const type = field === 'favorite' ? 'favorites' : 'watchlist';
    const selectedLists = mediaType === 'tv' ? tvLists : lists;
    return typeof selectedLists === 'function' ? selectedLists(uid, type, options) : page(selectedLists[type], undefined, mediaType);
  } };
  const client = Object.fromEntries(['getMovieRecommendations', 'getSimilarMovies', 'getTvRecommendations', 'getSimilarTv'].map(method => [method, async (id, options) => {
    const mediaType = method.includes('Tv') ? 'tv' : 'movie';
    relatedCalls.push({ method, id, mediaType, options });
    return (mediaType === 'tv' ? tvHandler : handler)(id, method, options);
  }]));
  Object.assign(client, { getTrendingMovies: () => page([]), getTrendingTv: () => page([]), ...catalog });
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
  assert.equal(accountCalls.length, 5);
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
  assert.equal(accountCalls.length, 12);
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
  const handler = async (_id, method) => {
    maximum = Math.max(maximum, ++active);
    await new Promise(resolve => setTimeout(resolve, 2));
    active--;
    return page([5000], 1, method.includes('Tv') ? 'tv' : 'movie');
  };
  const { service, accountCalls, relatedCalls } = fixture({
    lists: (_uid, type, options) => page(Array.from({ length: 20 }, (_, i) => (type === 'favorites' ? 0 : 1000) + options.page * 20 + i), 100),
    tvLists: (_uid, type, options) => page(Array.from({ length: 20 }, (_, i) => (type === 'favorites' ? 0 : 1000) + options.page * 20 + i), 100, 'tv'),
    handler, tvHandler: handler,
  });
  const data = await service.recommend('alice');
  assert.equal(accountCalls.length, MAX_SOURCE_PAGES * 4);
  assert.equal(relatedCalls.length, MAX_SEEDS * 2);
  assert.ok(maximum <= CONCURRENCY);
  assert.equal(data.based_on.length, MAX_SEEDS);
  assert.ok(data.based_on.some(seed => seed.sources.includes('favorites')));
  assert.ok(data.based_on.some(seed => seed.sources.includes('watchlist')));
  assert.ok(data.based_on.some(seed => seed.media_type === 'movie'));
  assert.ok(data.based_on.some(seed => seed.media_type === 'tv'));
  assert.equal(data.partial, true);
  assert.equal(data.exclusions_complete, false);
  assert.equal(data.library.favorites.truncated, true);
  assert.equal(data.library.tv_favorites.truncated, true);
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
  assert.equal(accountCalls.length, 4);
});

test('TV-only libraries use TV related-title methods and honor the selected source', async () => {
  const { service, relatedCalls } = fixture({ lists: { favorites: [], watchlist: [] }, tvLists: { favorites: [1], watchlist: [2] },
    tvHandler: id => page([1, 2, id + 100, id + 100], 1, 'tv') });
  for (const [source, expectedSeeds] of [['all', [1, 2]], ['favorites', [1]], ['watchlist', [2]]]) {
    const data = await service.recommend('alice', { source });
    assert.deepEqual(data.based_on.map(item => item.id), expectedSeeds);
    assert.ok(data.based_on.every(item => item.media_type === 'tv' && item.title === `Series ${item.id}`));
    assert.deepEqual(data.results.map(item => item.id).sort((a, b) => a - b), expectedSeeds.map(id => id + 100));
    assert.ok(data.results.every(item => item.media_type === 'tv' && item.name));
    assert.equal(data.library.tv_favorites.pages_read, 1);
  }
  assert.ok(relatedCalls.every(call => call.mediaType === 'tv'));
});

test('matching movie and TV IDs remain separate in saved exclusions, seeds, candidates and reasons', async () => {
  const { service } = fixture({ lists: { favorites: [1], watchlist: [2] }, tvLists: { favorites: [1], watchlist: [3] },
    handler: () => page([1, 2, 3, 100, 100]), tvHandler: () => page([1, 2, 3, 100, 100], 1, 'tv') });
  const data = await service.recommend('alice');
  const key = item => `${item.media_type}:${item.id}`;
  assert.deepEqual(new Set(data.results.map(key)), new Set(['movie:3', 'movie:100', 'tv:2', 'tv:100']));
  assert.deepEqual(new Set(data.based_on.map(key)), new Set(['movie:1', 'movie:2', 'tv:1', 'tv:3']));
  assert.deepEqual(data.results.map(item => item.media_type), ['movie', 'tv', 'movie', 'tv']);
  for (const item of data.results) assert.ok(item.reasons.every(reason => reason.media_type === item.media_type));
});

test('mixed pages alternate ranked movie and TV results without losing or duplicating titles', async () => {
  const ids = Array.from({ length: 9 }, (_, i) => i + 100);
  const { service } = fixture({ lists: { favorites: [1, 2, 3, 4], watchlist: [] }, tvLists: { favorites: [1], watchlist: [] },
    handler: () => page(ids), tvHandler: () => page(ids, 1, 'tv') });
  const full = await service.recommend('alice', { page_size: 50 });
  const home = await service.recommend('alice', { page_size: 6 });
  assert.deepEqual(home.results.map(item => item.media_type), ['movie', 'tv', 'movie', 'tv', 'movie', 'tv']);
  const pages = [];
  for (let number = 1; number <= 4; number++) pages.push(...(await service.recommend('alice', { page: number, page_size: 5 })).results);
  assert.deepEqual(pages, full.results);
  assert.equal(new Set(pages.map(item => `${item.media_type}:${item.id}`)).size, 18);
});

test('TV upstream failures preserve movie results and disclose the incomplete recommendations', async () => {
  const { service } = fixture({ lists: { favorites: [1], watchlist: [] }, tvLists: { favorites: [1], watchlist: [] },
    tvHandler: () => { throw new AuthError(502, 'UPSTREAM_FAILURE', 'TV provider unavailable'); } });
  const data = await service.recommend('alice');
  assert.equal(data.partial, true);
  assert.equal(data.failed_requests, 2);
  assert.ok(data.results.length > 0 && data.results.every(item => item.media_type === 'movie'));
});

test('one saved media type produces a mixed feed by discovering related genres in the other catalog', async () => {
  for (const type of ['movie', 'tv']) {
    const isMovie = type === 'movie';
    const opposite = isMovie ? 'tv' : 'movie';
    const genre = isMovie ? 878 : 10765;
    const mapped = isMovie ? [10765] : [878, 14];
    const savedList = (_uid, field) => {
      const data = page(field === 'favorites' ? [7] : [], undefined, type);
      return { ...data, results: data.results.map(item => ({ ...item, genre_ids: [genre] })) };
    };
    const catalog = { [isMovie ? 'discoverTv' : 'discoverMovies']: async options => {
      assert.deepEqual(options.genreIds, mapped);
      assert.equal(options.language, 'hi-IN');
      const data = page([7, 7, 8, 9], 1, opposite);
      return { ...data, results: data.results.map(item => ({ ...item, genre_ids: [mapped[0]] })) };
    } };
    const empty = { favorites: [], watchlist: [] };
    const { service } = fixture({ lists: isMovie ? savedList : empty, tvLists: isMovie ? empty : savedList, catalog });
    const result = await service.recommend('alice', { language: 'hi-IN', page_size: 4 });
    assert.deepEqual(result.results.map(item => item.media_type), ['movie', 'tv', 'movie', 'tv']);
    const matches = result.results.filter(item => item.media_type === opposite);
    assert.deepEqual(matches.map(item => item.id), [7, 8]);
    assert.deepEqual(matches[0].reasons[0], { ...result.based_on[0], relations: ['genre'] });
    assert.equal(result.partial, false);
  }
});

test('missing genres use labeled weekly picks, excluding titles saved in any list', async () => {
  const calls = [];
  const { service } = fixture({ tvLists: { favorites: [], watchlist: [200] },
    catalog: { getTrendingTv: (period, options) => {
      calls.push([period, options.language]);
      return page([200, 201, 201, 202], 1, 'tv');
    } } });
  const data = await service.recommend('alice', { source: 'favorites', language: 'ko-KR' });
  assert.deepEqual(calls, [['week', 'ko-KR']]);
  const shows = data.results.filter(item => item.media_type === 'tv');
  assert.deepEqual(shows.map(item => item.id), [201, 202]);
  assert.ok(shows.every(item => item.recommendation_basis === 'trending' && !item.reasons.length));
  assert.equal(data.partial, false);
});

test('an empty selected source never loads weekly picks', async () => {
  const calls = [];
  const trending = () => { calls.push('trending'); return page([999]); };
  const { service } = fixture({ lists: { favorites: [], watchlist: [1] },
    catalog: { getTrendingTv: trending, getTrendingMovies: trending } });
  const result = await service.recommend('alice', { source: 'favorites' });
  assert.equal(result.reason, 'EMPTY_SOURCE');
  assert.deepEqual(calls, []);
});
