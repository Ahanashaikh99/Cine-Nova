'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createTmdbClient } = require('../tmdbClient');
const { createSearchRouter } = require('../routes/search');
const { errorHandler } = require('../middleware/errorHandler');
const page = (results, total_pages = 1, number = 1) => ({ page: number, total_pages, total_results: results.length, results });
const film = (id, overview = '', extra = {}) => ({ id, title: `Film ${id}`, genre_ids: [], overview, vote_count: 100, ...extra });
const show = (id, overview = '', extra = {}) => ({ id, name: `Show ${id}`, genre_ids: [], overview, vote_count: 90, ...extra });
function fixture(handler) {
  const calls = [];
  const client = createTmdbClient({ token: 'test-token', fetchImpl: async input => {
    const url = new URL(input); calls.push(url);
    const data = await handler(url);
    return data instanceof Response ? data : new Response(JSON.stringify(data));
  } });
  return { client, calls };
}
function source(url) {
  const path = url.pathname;
  if (path === '/3/search/keyword') return page(url.searchParams.get('query') === 'new york' ? [{ id: 242, name: 'new york city' }] : []);
  if (path.startsWith('/3/search/')) return page([film(1, '', { title: 'New York story' })].filter(() => path.endsWith('/movie')));
  if (url.searchParams.has('with_keywords')) return page(path.endsWith('/movie') ? [film(2), film(1)] : [show(2)]);
  if (path.endsWith('/movie')) return page([film(3, 'A pianist living in New York.'), film(4, 'A quiet village in France.'), film(5, 'New York', { adult: true })]);
  return page([show(3, '뉴욕에서 살아가는 친구들'), show(4, 'No match')]);
}
test('Korean New York finds tagged settings and overview-only matches across movies and TV, deduplicated by type', async () => {
  const { client, calls } = fixture(source);
  const data = await client.searchByKeyword('  뉴욕  ');
  assert.equal(data.total_results, 5);
  assert.deepEqual(new Set(data.results.map(item => `${item.media_type}:${item.id}`)), new Set(['movie:1', 'movie:2', 'tv:2', 'movie:3', 'tv:3']));
  assert.ok(data.results.find(item => item.id === 2).match_reasons.includes('keyword'));
  assert.deepEqual(data.results.find(item => item.id === 3 && item.media_type === 'movie').match_reasons, ['overview']);
  assert.match(data.results.find(item => item.id === 3 && item.media_type === 'tv').matched_overview, /뉴욕/);
  assert.ok(data.results.find(item => item.id === 1).match_reasons.includes('title'));
  assert.equal(data.overview_scope, 'collected_catalog');
  assert.equal(data.partial, false);
  assert.ok(calls.some(url => url.searchParams.get('query') === 'new york'));
  const discovery = calls.filter(url => url.searchParams.has('with_keywords'));
  assert.equal(discovery.length, 2);
  assert.ok(discovery.every(url => url.searchParams.get('with_keywords') === '242'));
  const count = calls.length;
  data.results[0].match_reasons.push('tampered');
  assert.ok(!(await client.searchByKeyword('뉴욕')).results[0].match_reasons.includes('tampered'));
  assert.equal(calls.length, count);
});

test('descriptions already collected through browsing are searchable without title or tag matches', async () => {
  const { client } = fixture(url => url.pathname.includes('/trending/movie/')
    ? page([film(42, 'An obscure story about bioluminescence.')]) : page([]));
  await client.getTrendingMovies('week');
  const data = await client.searchByKeyword('BIOLUMINESCENCE');
  assert.equal(data.total_results, 1);
  assert.equal(data.results[0].id, 42);
  assert.deepEqual(data.results[0].match_reasons, ['overview']);
});

test('snapshot pagination shares concurrent searches and never repeats or skips mixed-media items', async () => {
  const { client, calls } = fixture(url => {
    if (url.pathname === '/3/search/keyword') return page([{ id: 1, name: 'space' }]);
    if (!url.searchParams.has('with_keywords')) return page([]);
    const number = Number(url.searchParams.get('page'));
    return page(Array.from({ length: number === 3 ? 5 : 20 }, (_, i) => (url.pathname.endsWith('/tv') ? show : film)((number - 1) * 20 + i + 1)), 3, number);
  });
  const [a, b] = await Promise.all([client.searchByKeyword('space'), client.searchByKeyword('space')]);
  assert.deepEqual(a, b);
  assert.equal(a.total_results, 90);
  const initialCalls = calls.length;
  const items = [...a.results];
  for (let page = 2; page <= a.total_pages; page++) items.push(...(await client.searchByKeyword('space', { page })).results);
  assert.equal(new Set(items.map(item => `${item.media_type}:${item.id}`)).size, 90);
  assert.equal(calls.length, initialCalls);
  assert.equal((await client.searchByKeyword('space', { page: 500 })).results.length, 0);
});

test('invalid queries and options are rejected before upstream requests', async () => {
  const { client, calls } = fixture(source);
  for (const [query, options] of [['', {}], [['ny'], {}], ['x'.repeat(501), {}], ['ny', { page: [1, 2] }],
    ['ny', { page: 0 }], ['ny', { language: ['en-US'] }], ['ny', { type: 'movie' }]]) {
    await assert.rejects(client.searchByKeyword(query, options), { status: 400 });
  }
  assert.equal(calls.length, 0);
});

test('unavailable sources and bounded source pages are disclosed, total outages remain errors', async () => {
  const { client } = fixture(url => url.pathname === '/3/search/keyword'
    ? new Response('{}', { status: 503 }) : url.pathname === '/3/search/movie' ? page([film(1)], 10) : page([]));
  const result = await client.searchByKeyword('test');
  assert.equal(result.partial, true);
  assert.equal(result.truncated, true);
  assert.equal(result.failed_sources, 1);
  const down = fixture(() => new Response('{}', { status: 503 }));
  await assert.rejects(down.client.searchByKeyword('test'), { code: 'UPSTREAM_HTTP_ERROR' });
  const malformed = fixture(() => ({ results: null }));
  await assert.rejects(malformed.client.searchByKeyword('test'), { code: 'INVALID_RESPONSE' });
});

test('keyword HTTP route exposes real matching and rejects repeated/unknown parameters', async t => {
  const { client } = fixture(source);
  const app = express(); app.use('/api/search', createSearchRouter(client)); app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/search/keywords`;
  const result = await fetch(`${base}?query=${encodeURIComponent('뉴욕')}`);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).total_results, 5);
  for (const query of ['query=', 'query=x&query=y', 'query=x&page=1&page=2', 'query=x&language=bad', 'query=x&session_id=secret']) {
    assert.equal((await fetch(`${base}?${query}`)).status, 400);
  }
});
