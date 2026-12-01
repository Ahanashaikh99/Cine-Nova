'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createTmdbClient } = require('../tmdbClient');
const { createCatalogRouter } = require('../routes/catalog');
const { createDiscoverRouter } = require('../routes/discover');
const { errorHandler } = require('../middleware/errorHandler');

const review = { id: 'review-1', author: '<Author>', content: '<script>untrusted()</script>',
  author_details: { rating: 8.5 }, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-02T00:00:00Z', url: 'javascript:untrusted()' };
const page = (results = [review], number = 1, total = 21) => ({ id: 550, page: number, total_pages: total ? 2 : 0, total_results: total, results });
function fixture(body = url => page([review], Number(url.searchParams.get('page')))) {
  const calls = [];
  const client = createTmdbClient({ token: 'fixture-token', fetchImpl: async url => {
    calls.push(new URL(url));
    return new Response(JSON.stringify(body(new URL(url))));
  } });
  return { client, calls };
}

test('public movie and TV reviews normalize attribution, dates and ratings with separate page caches', async () => {
  const { client, calls } = fixture();
  const first = await client.getMovieReviews(550);
  assert.equal(first.source, 'tmdb');
  assert.equal(first.results[0].rating, 8.5);
  assert.equal(first.results[0].created_at, '2026-01-01T00:00:00.000Z');
  assert.equal(first.results[0].content, review.content);
  assert.equal(first.results[0].url, 'https://www.themoviedb.org/review/review-1');
  first.results[0].content = 'changed';
  assert.equal((await client.getMovieReviews(550)).results[0].content, review.content);
  assert.equal(calls.length, 1);
  await client.getMovieReviews(550, { page: 2 });
  await client.getTvReviews(550);
  assert.deepEqual(calls.map(url => url.pathname), ['/3/movie/550/reviews', '/3/movie/550/reviews', '/3/tv/550/reviews']);
  assert.equal(calls[1].searchParams.get('page'), '2');
});

test('empty selected-language reviews fall back to English without changing the page or losing totals', async () => {
  const { client, calls } = fixture(url => url.searchParams.get('language') === 'ko-KR'
    ? page([], Number(url.searchParams.get('page')), 0) : page([review], Number(url.searchParams.get('page'))));
  const result = await client.getMovieReviews(550, { language: 'ko-KR', page: 2 });
  assert.equal(result.language, 'en-US');
  assert.equal(result.requested_language, 'ko-KR');
  assert.equal(result.fallback_language, true);
  assert.equal(result.page, 2);
  assert.equal(result.total_results, 21);
  assert.deepEqual(calls.map(url => url.searchParams.get('language')), ['ko-KR', 'en-US']);
  assert.ok(calls.every(url => url.searchParams.get('page') === '2'));
  await client.getMovieReviews(550, { language: 'ko-KR', page: 2 });
  assert.equal(calls.length, 2);
});

test('ten-review batches cross upstream pages without duplicates or dropping cached reviews', async () => {
  const all = Array.from({ length: 35 }, (_, index) => ({ ...review, id: `review-${index}` }));
  const { client, calls } = fixture(url => {
    const number = Number(url.searchParams.get('page'));
    return page(all.slice((number - 1) * 20, number * 20), number, all.length);
  });
  const collected = [];
  for (let number = 1; number <= 4; number++) {
    const data = await client.getMovieReviews(550, { limit: 10, page: number });
    assert.equal(data.page, number);
    assert.equal(data.page_size, 10);
    assert.equal(data.total_pages, 4);
    assert.equal(data.total_results, 35);
    assert.equal(data.results.length, number === 4 ? 5 : 10);
    collected.push(...data.results.map(item => item.id));
  }
  assert.deepEqual(collected, all.map(item => item.id));
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(url => url.searchParams.get('page')), ['1', '2']);
  assert.ok(calls.every(url => !url.searchParams.has('limit')));
  const originalPage = await client.getMovieReviews(550, { page: 2 });
  assert.deepEqual(originalPage.results.map(item => item.id), all.slice(20).map(item => item.id));
  assert.equal(calls.length, 2, 'ten-item and twenty-item pages share the upstream cache');
});

test('ten-review TV pages retain the English fallback and last partial page', async () => {
  const all = Array.from({ length: 13 }, (_, index) => ({ ...review, id: `review-${index}` }));
  const { client, calls } = fixture(url => url.searchParams.get('language') === 'ko-KR' ? page([], 1, 0) : page(all, 1, all.length));
  const data = await client.getTvReviews(550, { page: 2, limit: 10, language: 'ko-KR' });
  assert.equal(data.page, 2);
  assert.equal(data.total_pages, 2);
  assert.equal(data.fallback_language, true);
  assert.equal(data.language, 'en-US');
  assert.deepEqual(data.results.map(item => item.id), all.slice(10).map(item => item.id));
  assert.ok(calls.every(url => url.searchParams.get('page') === '1'));
});

test('ten-review page boundaries preserve empty lists, exact multiples and the upstream page limit', async () => {
  for (const count of [0, 1, 10, 11, 20]) {
    const all = Array.from({ length: count }, (_, index) => ({ ...review, id: `review-${index}` }));
    const { client } = fixture(() => page(all, 1, count));
    const first = await client.getMovieReviews(550, { limit: 10 });
    assert.equal(first.results.length, Math.min(count, 10));
    assert.equal(first.total_pages, Math.ceil(count / 10));
  }
  const { client, calls } = fixture(url => page([], Number(url.searchParams.get('page')), 0));
  await client.getMovieReviews(550, { page: 1000, limit: 10 });
  assert.equal(calls[0].searchParams.get('page'), '500');
  for (const options of [{ limit: 9 }, { limit: 11 }, { limit: 21 }, { limit: [10, 20] }, { limit: 10, page: 1001 }, { limit: 20, page: 501 }]) {
    await assert.rejects(client.getMovieReviews(550, options), { status: 400 });
  }
  assert.equal(calls.length, 1);
});

test('out-of-range pages do not fall back, and empty English reviews remain empty', async () => {
  const { client, calls } = fixture(() => page([], 3, 21));
  const result = await client.getMovieReviews(550, { language: 'ko-KR', page: 3 });
  assert.equal(result.fallback_language, false);
  assert.equal(calls.length, 1);
  const empty = fixture(() => page([], 1, 0));
  assert.equal((await empty.client.getMovieReviews(550)).results.length, 0);
  assert.equal(empty.calls.length, 1);
});

test('optional ratings and dates are normalized without inventing ratings', async () => {
  const { client } = fixture(() => page([{ ...review, author_details: null, created_at: null, updated_at: 'invalid' },
    { ...review, id: 'zero', author_details: { rating: 0 } }]));
  const data = await client.getTvReviews(550);
  assert.equal(data.results[0].rating, null);
  assert.equal(data.results[0].created_at, null);
  assert.equal(data.results[0].updated_at, null);
  assert.equal(data.results[1].rating, 0);
});

test('invalid review inputs never call TMDb and malformed responses are not cached', async () => {
  const { client, calls } = fixture();
  for (const action of [() => client.getMovieReviews('../550'), () => client.getTvReviews(0),
    () => client.getMovieReviews(550, { page: [1, 2] }), () => client.getTvReviews(550, { page: 501 }),
    () => client.getMovieReviews(550, { language: 'bad-language' }), () => client.getTvReviews(550, { session_id: 'secret' })]) {
    await assert.rejects(action, { status: 400 });
  }
  assert.equal(calls.length, 0);
  for (const data of [page([null]), page([{ ...review, id: '../bad' }]), page([{ ...review, content: null }]), { ...page(), id: 1 }]) {
    const broken = fixture(() => data);
    await assert.rejects(broken.client.getMovieReviews(550), { code: 'INVALID_RESPONSE' });
    await assert.rejects(broken.client.getMovieReviews(550), { code: 'INVALID_RESPONSE' });
    assert.equal(broken.calls.length, 2);
  }
});

test('HTTP review routes are public and top-rated filtering reaches TMDb before pagination', async t => {
  const movies = [10, 29, 30, 31, 50].map(votes => ({ id: votes, title: `Movie ${votes}`, genre_ids: [18], vote_count: votes, vote_average: 9 }));
  const { client, calls } = fixture(url => {
    if (url.pathname.endsWith('/reviews')) return page();
    const minimum = Number(url.searchParams.get('vote_count.gte'));
    const results = movies.filter(movie => movie.vote_count >= minimum);
    return { page: Number(url.searchParams.get('page')), total_pages: 3, total_results: results.length, results };
  });
  const app = express(); app.use('/api/discover', createDiscoverRouter(client)); app.use('/api', createCatalogRouter(client)); app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  for (const path of ['/movies/550/reviews', '/tv/550/reviews', '/movies/550/reviews?limit=10', '/tv/550/reviews?limit=10&page=2']) assert.equal((await fetch(base + path)).status, 200);
  for (const path of ['/movies/0/reviews', '/tv/550/reviews?page=1&page=2', '/movies/550/reviews?session_id=secret', '/movies/550/reviews?limit=11']) assert.equal((await fetch(base + path)).status, 400);
  for (const query of ['sort=vote_average', 'sort=vote_average&page=2&genre=18&year=2023&min_rating=8&language=ko-KR']) {
    const data = await fetch(`${base}/discover?${query}`).then(res => res.json());
    assert.deepEqual(data.results.map(movie => movie.vote_count), [30, 31, 50]);
    const url = calls.at(-1);
    assert.equal(url.searchParams.get('vote_count.gte'), '30');
    assert.equal(url.searchParams.get('sort_by'), 'vote_average.desc');
  }
  assert.equal(calls.at(-1).searchParams.get('page'), '2');
  assert.equal(calls.at(-1).searchParams.get('with_genres'), '18');
  assert.equal(calls.at(-1).searchParams.get('primary_release_year'), '2023');
  assert.equal(calls.at(-1).searchParams.get('vote_average.gte'), '8');
  await fetch(`${base}/discover?sort=popularity`);
  assert.equal(calls.at(-1).searchParams.has('vote_count.gte'), false);
  await fetch(`${base}/discover?sort=popularity&min_rating=8`);
  assert.equal(calls.at(-1).searchParams.get('vote_count.gte'), '50');
});
