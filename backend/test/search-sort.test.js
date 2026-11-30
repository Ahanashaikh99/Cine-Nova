'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createTmdbClient } = require('../tmdbClient');
const { createSearchRouter } = require('../routes/search');
const { createCatalogRouter } = require('../routes/catalog');
const { errorHandler } = require('../middleware/errorHandler');
const { sortResults } = require('../clients/searchSort');

function fixture({ failure = false, totalPages = 3, mixedVotes = false } = {}) {
  const calls = [];
  const client = createTmdbClient({ token: 'test-token', fetchImpl: async input => {
    const url = new URL(input); calls.push(url);
    const page = Number(url.searchParams.get('page') || 1);
    if (failure && page === 2) return new Response('{}', { status: 503 });
    const tv = url.pathname.endsWith('/tv');
    const items = Array.from({ length: 45 }, (_, i) => ({ id: i + 1,
      ...(tv ? { name: `Series ${i}` } : { title: `Film ${i}` }),
      genre_ids: [], vote_average: (i + 1) / 5, vote_count: mixedVotes ? (i < 22 ? 30 : 29) : 10, popularity: i === 43 ? 500 : i + 1 }));
    let data = { page, total_pages: totalPages, total_results: 45, results: items.slice((page - 1) * 20, page * 20) };
    if (url.pathname === '/3/search/keyword') data = { page: 1, total_pages: 1, total_results: 1, results: [{ id: 1, name: 'space' }] };
    return new Response(JSON.stringify(data));
  } });
  return { client, calls };
}

for (const method of ['searchMovies', 'searchTv', 'searchByKeyword']) {
  test(`${method} sorts across source pages, shares snapshots and restores relevance`, async () => {
    const { client, calls } = fixture();
    const relevant = await client[method]('space');
    const [rated, popular] = await Promise.all([
      client[method]('space', { sort: 'vote_average' }), client[method]('space', { sort: 'popularity' }),
    ]);
    assert.equal(rated.results[0].id, 45, 'Highest rating comes from the third source page');
    assert.equal(popular.results[0].id, 44);
    assert.equal(popular.results[0].popularity, 500);
    assert.ok(calls.every(url => !url.searchParams.has('sort') && !url.searchParams.has('sort_by') || url.pathname.startsWith('/3/discover/')));
    const count = calls.length;
    for (const sort of ['vote_average', 'popularity']) {
      const first = sort === 'vote_average' ? rated : popular;
      const items = [...first.results];
      for (let page = 2; page <= first.total_pages; page++) items.push(...(await client[method]('space', { page, sort })).results);
      assert.equal(items.length, first.total_results);
      assert.equal(new Set(items.map(item => `${item.media_type || 'movie'}:${item.id}`)).size, first.total_results);
      assert.ok(items.every((item, index) => !index || items[index - 1][sort] >= item[sort]));
    }
    assert.equal(calls.length, count, 'Sort changes and pagination reuse the snapshot');
    assert.deepEqual((await client[method]('space', { sort: 'relevance' })).results, relevant.results);
    popular.results[0].title = 'Mutated';
    assert.notEqual((await client[method]('space', { sort: 'popularity' })).results[0].title, 'Mutated');
    await client[method]('space', { sort: 'popularity', language: 'ko-KR' });
    assert.ok(calls.length > count, 'Language must isolate search snapshots');
    const beforeClear = calls.length;
    client.clearCache();
    await client[method]('space', { sort: 'popularity' });
    assert.ok(calls.length > beforeClear);
  });
  test(`${method} puts 30+ ratings first across page boundaries without dropping lower-vote titles`, async () => {
    const { client } = fixture({ mixedVotes: true });
    const first = await client[method]('space', { sort: 'vote_average' });
    const items = [...first.results];
    for (let page = 2; page <= first.total_pages; page++) items.push(...(await client[method]('space', { page, sort: 'vote_average' })).results);
    const types = method === 'searchByKeyword' ? 2 : 1;
    assert.equal(items.length, 45 * types);
    assert.equal(items[0].id, 22);
    assert.ok(items.slice(0, 22 * types).every(item => item.vote_count === 30));
    assert.ok(items.slice(22 * types).every(item => item.vote_count === 29));
    assert.equal(items[22 * types].id, 45, 'Highest-rated low-vote title starts the second group');
    for (const votes of [29, 30]) {
      const group = items.filter(item => item.vote_count === votes);
      assert.ok(group.every((item, index) => !index || group[index - 1].vote_average >= item.vote_average));
    }
  });
}

test('Top rated uses the inclusive 30-rating threshold before score, with stable ties', () => {
  const items = [
    { id: 1, vote_count: 29, vote_average: 10, popularity: 100 },
    { id: 2, vote_count: 30, vote_average: 5, popularity: 1 },
    { id: 3, vote_count: 100, vote_average: 8 },
    { id: 4, vote_count: 31, vote_average: 8 },
    { id: 5, vote_count: 1, vote_average: 9 },
    { id: 6, vote_count: 0, vote_average: 10 },
    { id: 7 },
    { id: 8, vote_count: 31, vote_average: 8 },
  ];
  assert.deepEqual(sortResults(items, 'vote_average').map(item => item.id), [3, 4, 8, 2, 1, 5, 6, 7]);
  assert.deepEqual(sortResults(items, 'relevance'), items);
  assert.equal(sortResults(items, 'popularity')[0].id, 1);
});

test('Top rated puts unrated/missing scores last, resolves rating ties by votes, and popularity is independent of votes', () => {
  const items = [{ id: 1, vote_average: 9, vote_count: 0 },
    { id: 2, vote_average: 8, vote_count: 5, popularity: 100 },
    { id: 3, vote_average: 8, vote_count: 50, popularity: 1 }, { id: 4 }];
  assert.deepEqual(sortResults(items, 'vote_average').map(item => item.id), [3, 2, 1, 4]);
  assert.deepEqual(sortResults(items, 'popularity').map(item => item.id), [2, 3, 1, 4]);
  assert.deepEqual(items.map(item => item.id), [1, 2, 3, 4]);
});

test('unsupported and repeated sort values fail before network access', async () => {
  const { client, calls } = fixture();
  for (const method of ['searchMovies', 'searchTv', 'searchByKeyword']) {
    for (const sort of ['bad', ['popularity', 'relevance'], '', null]) await assert.rejects(client[method]('space', { sort }), { status: 400 });
  }
  assert.equal(calls.length, 0);
});

test('sorted title search fails on incomplete pages instead of returning falsely ranked results', async () => {
  for (const method of ['searchMovies', 'searchTv']) {
    const { client, calls } = fixture({ failure: true });
    await assert.rejects(client[method]('space', { sort: 'popularity' }), { code: 'UPSTREAM_HTTP_ERROR' });
    await assert.rejects(client[method]('space', { sort: 'vote_average' }), { code: 'UPSTREAM_HTTP_ERROR' });
    assert.equal(calls.filter(url => url.searchParams.get('page') === '2').length, 2);
  }
});

test('sorted title search respects the 500-page upstream limit and reports truncation', async () => {
  const { client, calls } = fixture({ totalPages: 501 });
  const data = await client.searchMovies('space', { sort: 'vote_average' });
  assert.equal(data.truncated, true);
  assert.equal(data.total_results, 45);
  assert.equal(calls.length, 500);
  assert.ok(calls.every(url => Number(url.searchParams.get('page')) <= 500));
});

test('HTTP search routes accept sort and preserve normalized rating/popularity data', async t => {
  const { client } = fixture();
  const app = express(); app.use('/api/search', createSearchRouter(client)); app.use('/api', createCatalogRouter(client)); app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const path of ['/api/search', '/api/tv/search', '/api/search/keywords']) {
    for (const [sort, id] of [['vote_average', 45], ['popularity', 44]]) {
      const res = await fetch(`${base}${path}?query=space&sort=${sort}`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.results[0].id, id);
      assert.equal(data.sort, sort);
    }
    assert.equal((await fetch(`${base}${path}?query=space&sort=bad`)).status, 400);
    assert.equal((await fetch(`${base}${path}?query=space&sort=popularity&sort=relevance`)).status, 400);
  }
});
