'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createLibraryStore } = require('../services/libraryStore');
const { createLibraryService } = require('../services/libraryService');
const { createRecommendationService } = require('../services/recommendationService');
const { createAccountRouter } = require('../routes/account');
const { AuthError } = require('../services/authService');
const { libraryDb } = require('./helpers/libraryFixture');

function fixture() {
  const db = libraryDb();
  let now = 1000;
  const store = createLibraryStore(() => db, () => now++);
  const reads = [];
  const client = Object.fromEntries(['getMovieDetails', 'getTvDetails'].map(method => [method, async (id, options) => {
    reads.push({ method, id, options });
    return { id, title: `Movie ${id}`, name: `TV ${id}`, poster_path: null, secret: 'not stored' };
  }]));
  return { db, store, client, reads, library: createLibraryService({ store, client }) };
}
const input = (field, id = 550, type = 'movie', enabled = true) => ({ media_type: type, media_id: id, [field]: enabled });

test('members save directly with no TMDb session; favorites, watchlists, movie and TV IDs stay isolated', async () => {
  const { library, db, reads } = fixture();
  for (const member of ['alice', 'bob', 'a/b']) for (const field of ['favorite', 'watchlist']) for (const type of ['movie', 'tv']) {
    await library.set(member, field, input(field, 550, type));
  }
  assert.equal(db.records.size, 12);
  assert.ok([...db.records.keys()].some(key => key.startsWith('userLibraries/a%2Fb/')));
  await library.set('alice', 'favorite', input('favorite', 550, 'movie', false));
  assert.equal((await library.list('alice', 'favorite', 'movie')).total_results, 0);
  for (const [member, field, type] of [['bob', 'favorite', 'movie'], ['alice', 'watchlist', 'movie'], ['alice', 'favorite', 'tv']]) {
    assert.equal((await library.list(member, field, type)).total_results, 1);
  }
  assert.equal(reads.length, 12, 'removal does not require a TMDb request');
  assert.ok(!JSON.stringify([...db.records.values()]).includes('not stored'));
});

test('duplicate and concurrent saves are idempotent and preserve initial order across service recreation', async () => {
  const { library, db, store, client } = fixture();
  await Promise.all(Array.from({ length: 4 }, () => library.set('alice', 'favorite', input('favorite', 1))));
  const first = db.records.get('userLibraries/alice/favorite_movie/1').createdAt;
  await library.set('alice', 'favorite', input('favorite', 2));
  await library.set('alice', 'favorite', input('favorite', 1));
  assert.equal(db.records.size, 2);
  assert.equal(db.records.get('userLibraries/alice/favorite_movie/1').createdAt, first);
  const reopened = createLibraryService({ store, client });
  assert.deepEqual((await reopened.list('alice', 'favorite', 'movie')).results.map(item => item.id), [2, 1]);
  assert.deepEqual((await reopened.list('alice', 'favorite', 'movie', { sortBy: 'created_at.asc' })).results.map(item => item.id), [1, 2]);
});

test('saved collections paginate in whole pages of twenty without losing the remainder', async () => {
  const { library } = fixture();
  for (let id = 1; id <= 61; id++) await library.set('alice', 'watchlist', input('watchlist', id));
  const pages = await Promise.all([1, 2, 3, 4].map(page => library.list('alice', 'watchlist', 'movie', { page })));
  assert.deepEqual(pages.map(page => page.results.length), [20, 20, 20, 1]);
  assert.ok(pages.every(page => page.total_results === 61 && page.total_pages === 4));
  assert.equal(new Set(pages.flatMap(page => page.results.map(item => item.id))).size, 61);
  assert.deepEqual((await library.list('alice', 'watchlist', 'movie', { page: 5 })).results, []);
});

test('invalid identities, flags, IDs and pages are rejected before catalog or database access', async () => {
  const { library, db, reads } = fixture();
  for (const body of [null, {}, { ...input('favorite'), favorite: 'true' }, { ...input('favorite'), uid: 'bob' },
    input('favorite', -1), input('favorite', true), input('favorite', 1, 'person'), { ...input('favorite'), language: ['en-US'] }]) {
    await assert.rejects(library.set('alice', 'favorite', body), { status: 400 });
  }
  for (const options of [{ page: [1] }, { page: 501 }, { page: true }, { sortBy: 'invalid' }, { uid: 'bob' }]) {
    await assert.rejects(library.list('alice', 'favorite', 'movie', options), { status: 400 });
  }
  assert.equal(db.records.size, 0);
  assert.equal(reads.length, 0);
});

test('failed catalog validation does not create an entry, but removal works during a catalog outage', async () => {
  const { library, client, db } = fixture();
  await library.set('alice', 'watchlist', input('watchlist', 1));
  client.getMovieDetails = async () => { throw new AuthError(502, 'UPSTREAM_UNAVAILABLE', 'Unavailable'); };
  await assert.rejects(library.set('alice', 'watchlist', input('watchlist', 2)), { status: 502 });
  assert.equal(db.records.size, 1);
  await library.set('alice', 'watchlist', input('watchlist', 1, 'movie', false));
  await library.set('alice', 'watchlist', input('watchlist', 1, 'movie', false));
  assert.equal(db.records.size, 0);
});

test('storage errors are actionable without leaking provider details or reporting successful writes', async () => {
  for (const [error, code] of [
    [{ code: 7, details: 'Cloud Firestore API has not been used in project private-project before or it is disabled.' }, 'LIBRARY_NOT_CONFIGURED'],
    [{ code: 5 }, 'LIBRARY_NOT_CONFIGURED'], [{ code: 7 }, 'LIBRARY_ACCESS_DENIED'], [{ code: 14 }, 'LIBRARY_UNAVAILABLE'],
  ]) {
    const store = createLibraryStore(() => { throw error; });
    for (const operation of [() => store.save('alice', 'favorite', 'movie', 1, {}), () => store.remove('alice', 'favorite', 'movie', 1), () => store.list('alice', 'favorite', 'movie', { page: 1 })]) {
      await assert.rejects(operation(), failure => failure.status === 503 && failure.code === code && !failure.message.includes('private-project'));
    }
  }
});

test('recommendations use only the signed-in member saved movie lists and immediately reflect removal', async () => {
  const { library } = fixture();
  await library.set('alice', 'favorite', input('favorite', 1));
  await library.set('bob', 'watchlist', input('watchlist', 2));
  const client = { getMovieRecommendations: async id => ({ results: [{ id: id + 100, title: `Related ${id}` }] }), getSimilarMovies: async () => ({ results: [] }) };
  const recommendations = createRecommendationService({ library, client });
  assert.equal((await recommendations.recommend('alice')).results[0].id, 101);
  assert.equal((await recommendations.recommend('bob')).results[0].id, 102);
  await library.set('alice', 'favorite', input('favorite', 1, 'movie', false));
  assert.equal((await recommendations.recommend('alice')).reason, 'EMPTY_SOURCE');
});

test('HTTP routes use verified identity, round-trip both lists, deny overrides and remove TMDb linking endpoints', async t => {
  const { library } = fixture();
  const auth = { verify: async token => {
    if (!['alice', 'bob'].includes(token)) throw new AuthError(401, 'UNAUTHENTICATED', 'Invalid token');
    return { uid: token, email: `${token}@example.test` };
  } };
  const app = express(); app.use(express.json()); app.use('/api/account', createAccountRouter({ library, auth }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/account`;
  const request = (path, user = 'alice', body) => fetch(base + path, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${user}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.equal((await fetch(base + '/favorite/movies')).status, 401);
  assert.equal((await request('/favorite', 'invalid', input('favorite'))).status, 401);
  for (const field of ['favorite', 'watchlist']) {
    for (const [type, path] of [['movie', 'movies'], ['tv', 'tv']]) {
      assert.equal((await request('/' + field, 'alice', input(field, 550, type))).status, 200);
      const saved = await request(`/${field}/${path}`);
      assert.equal(saved.headers.get('cache-control'), 'no-store');
      assert.equal((await saved.json()).total_results, 1);
      assert.equal((await (await request(`/${field}/${path}`, 'bob')).json()).total_results, 0);
    }
    assert.equal((await request('/' + field, 'alice', { ...input(field), uid: 'bob' })).status, 400);
    assert.equal((await request(`/${field}/movies?account_id=42`)).status, 400);
  }
  assert.equal((await (await request('')).json()).uid, 'alice');
  for (const path of ['/connection', '/session', '/authorize', '/lists', '/rated/movies']) assert.equal((await request(path)).status, 404);
  assert.equal((await request('/authorize', 'alice', {})).status, 404);
});

test('"all" lists movies and TV shows together, newest first, with paging', async () => {
  const { library } = fixture();
  await library.set('alice', 'favorite', input('favorite', 1, 'movie'));
  await library.set('alice', 'favorite', input('favorite', 2, 'tv'));
  await library.set('alice', 'favorite', input('favorite', 3, 'movie'));
  const all = await library.list('alice', 'favorite', 'all');
  assert.equal(all.total_results, 3);
  assert.deepEqual(all.results.map(item => item.id), [3, 2, 1]);
  assert.deepEqual(all.results.map(item => item.media_type), ['movie', 'tv', 'movie']);
  const oldestFirst = await library.list('alice', 'favorite', 'all', { sortBy: 'created_at.asc' });
  assert.deepEqual(oldestFirst.results.map(item => item.id), [1, 2, 3]);
  const paged = await library.list('alice', 'favorite', 'all', { page: 2 });
  assert.equal(paged.results.length, 0);
  await assert.rejects(library.list('alice', 'favorite', 'bogus'), /Invalid collection/);
});
