'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createTmdbClient } = require('../tmdbClient');
const { createDetailsRouter } = require('../routes/detail');
const { notFound, errorHandler } = require('../middleware/errorHandler');

// Fake TMDb /movie/{id}?append_to_response=credits,videos response (not a real movie)
function tmdbDetail(overrides = {}) {
  return {
    id: 1,
    title: 'Test Movie',
    overview: 'A test fixture',
    tagline: 'Just a test',
    poster_path: '/poster.jpg',
    release_date: '2020-01-01',
    runtime: 120,
    vote_average: 7.5,
    vote_count: 1000,
    genres: [{ id: 18, name: 'Drama' }],
    credits: {
      cast: Array.from({ length: 30 }, (_, i) => ({ id: 100 + i, name: `Actor ${i}`, character: `Role ${i}`, order: 29 - i })),
      crew: [
        { id: 200, name: 'Grip', job: 'Key Grip', department: 'Crew' },
        { id: 201, name: 'Composer', job: 'Original Music Composer', department: 'Sound' },
        { id: 202, name: 'Director', job: 'Director', department: 'Directing' },
        { id: 202, name: 'Director', job: 'Director', department: 'Directing' },
        { id: 202, name: 'Director', job: 'Screenplay', department: 'Writing' },
      ],
    },
    videos: {
      results: [
        { id: 'v1', name: 'Teaser', type: 'Teaser', site: 'YouTube', key: 'teaser' },
        { id: 'v2', name: 'Official Trailer', type: 'Trailer', site: 'YouTube', key: 'trailer', official: true },
      ],
    },
    ...overrides,
  };
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function withServer(fetchImpl, fn) {
  const calls = [];
  const client = createTmdbClient({ token: 'test-token', fetchImpl: async (url, init) => { calls.push(new URL(url)); return fetchImpl(url, init); } });
  const app = express();
  app.use('/api/detail', createDetailsRouter(client));
  app.use(notFound);
  app.use(errorHandler);
  const server = app.listen(0);
  try {
    await fn(`http://127.0.0.1:${server.address().port}/api/detail`, calls);
  } finally {
    server.close();
  }
}

test('Details: returns summary, ratings, cast, crew and trailers in one TMDb call', async () => {
  await withServer(() => json(tmdbDetail()), async (base, calls) => {
    const res = await fetch(`${base}/1?language=ja-JP`);
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(calls.length, 1);
    assert.equal(calls[0].pathname, '/3/movie/1');
    assert.equal(calls[0].searchParams.get('append_to_response'), 'credits,videos');
    assert.equal(calls[0].searchParams.get('language'), 'ja-JP');

    assert.equal(body.id, 1);
    assert.equal(body.title, 'Test Movie');
    assert.equal(body.overview, 'A test fixture');
    assert.equal(body.tagline, 'Just a test');
    assert.equal(body.runtime, 120);
    assert.equal(body.vote_average, 7.5);
    assert.equal(body.vote_count, 1000);
    assert.deepEqual(body.genres, [{ id: 18, name: 'Drama' }]);
    assert.equal(body.trailer.key, 'trailer');
    assert.equal(body.trailers.length, 1);
  });
});

test('Details: returns the full cast sorted by billing order', async () => {
  await withServer(() => json(tmdbDetail()), async (base) => {
    const body = await (await fetch(`${base}/1`)).json();
    // Fixture has 30 cast members in reverse billing order; all of them come back, lead role first
    assert.equal(body.cast.length, 30);
    assert.deepEqual(body.cast.map((c) => c.order), Array.from({ length: 30 }, (_, i) => i));
  });
});

test('Details: cast members without billing order come last', async () => {
  const data = tmdbDetail({ credits: { cast: [
    { id: 1, name: 'No order' },
    { id: 2, name: 'Second', order: 1 },
    { id: 3, name: 'Lead', order: 0 },
  ] } });
  await withServer(() => json(data), async (base) => {
    const body = await (await fetch(`${base}/1`)).json();
    assert.deepEqual(body.cast.map((c) => c.name), ['Lead', 'Second', 'No order']);
  });
});

test('Details: returns the full crew with job and department', async () => {
  await withServer(() => json(tmdbDetail()), async (base) => {
    const body = await (await fetch(`${base}/1`)).json();
    // Fixture has 5 crew entries; all of them come back in TMDb order
    assert.deepEqual(body.crew.map((c) => c.job), ['Key Grip', 'Original Music Composer', 'Director', 'Director', 'Screenplay']);
    assert.deepEqual(body.crew[0], { id: 200, name: 'Grip', job: 'Key Grip', department: 'Crew', profile_path: null });
  });
});

test('Details: missing crew and trailers stay empty', async () => {
  const data = tmdbDetail({ credits: { cast: [] }, videos: { results: [] } });
  await withServer(() => json(data), async (base) => {
    const body = await (await fetch(`${base}/1`)).json();
    assert.deepEqual(body.cast, []);
    assert.deepEqual(body.crew, []);
    assert.deepEqual(body.trailers, []);
    assert.equal(body.trailer, null);
  });
});

test('Details: invalid id or language returns 400 without calling TMDb', async () => {
  await withServer(() => json(tmdbDetail()), async (base, calls) => {
    for (const path of ['/abc', '/0', '/-1', '/1.5', '/1?language=../../']) {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, 400, path);
      assert.equal(typeof (await res.json()).error, 'string');
    }
    assert.equal(calls.length, 0);
  });
});

test('Details: unknown movie returns 404', async () => {
  await withServer(() => json({ status_message: 'not found' }, 404), async (base) => {
    const res = await fetch(`${base}/2`);
    assert.equal(res.status, 404);
    assert.match((await res.json()).error, /Movie not found/);
  });
});

test('Details: malformed crew from TMDb returns 502', async () => {
  const data = tmdbDetail({ credits: { cast: [], crew: [null] } });
  await withServer(() => json(data), async (base) => {
    const res = await fetch(`${base}/1`);
    assert.equal(res.status, 502);
  });
});
