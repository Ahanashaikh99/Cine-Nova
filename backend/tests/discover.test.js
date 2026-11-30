const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createTmdbClient } = require('../tmdbClient');
const { createDiscoverRouter } = require('../routes/discover');
const { notFound, errorHandler } = require('../middleware/errorHandler');

// Sample movie data fixture (not a real movie)
const sampleMovie = {
  id: 1,
  title: 'Test Movie',
  poster_path: '/poster.jpg',
  release_date: '2023-05-01',
  vote_average: 7.8,
  vote_count: 1200,
  genre_ids: [28, 12],
  overview: 'A test fixture',
};

function setupTestApp(customHandler) {
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push(new URL(url));
    if (customHandler) return customHandler(url, init);
    const body = {
      page: 1,
      total_pages: 5,
      total_results: 100,
      results: [sampleMovie],
    };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const client = createTmdbClient({
    token: 'test-token-12345',
    fetchImpl: mockFetch,
  });

  const app = express();
  app.use(express.json());
  app.use('/api/discover', createDiscoverRouter(client));
  // discover reports errors through the shared error handler (same as server.js)
  app.use(notFound);
  app.use(errorHandler);

  return { app, calls };
}

async function withServer(customHandler, fn) {
  const { app, calls } = setupTestApp(customHandler);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/discover`;
  try {
    await fn(base, calls);
  } finally {
    server.close();
  }
}

test('Task 5 Discover: Default request returns popular movies with pagination', async () => {
  await withServer(null, async (base, calls) => {
    const res = await fetch(base);
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(body.page, 1);
    assert.equal(body.total_pages, 5);
    assert.equal(body.total_results, 100);
    assert.deepEqual(body.results[0], sampleMovie);

    assert.equal(calls.length, 1);
    assert.equal(calls[0].pathname, '/3/discover/movie');
    assert.equal(calls[0].searchParams.get('sort_by'), 'popularity.desc');
    assert.equal(calls[0].searchParams.get('page'), '1');
    assert.equal(calls[0].searchParams.get('include_adult'), 'false');
  });
});

test('Task 5 Discover: Filters are mapped to TMDb parameters', async () => {
  await withServer(null, async (base, calls) => {
    const res = await fetch(`${base}?genre=28&year=2023&min_rating=7&sort=release_date&order=asc&page=2&language=es-ES`);
    assert.equal(res.status, 200);

    const params = calls[0].searchParams;
    assert.equal(params.get('with_genres'), '28');
    assert.equal(params.get('primary_release_year'), '2023');
    assert.equal(params.get('vote_average.gte'), '7');
    assert.equal(params.get('vote_count.gte'), '50', 'min_rating must also require a minimum vote count');
    assert.equal(params.get('sort_by'), 'primary_release_date.asc');
    assert.equal(params.get('page'), '2');
    assert.equal(params.get('language'), 'es-ES');
  });
});

test('Task 5 Discover: Genre "," means AND and "|" means OR', async () => {
  await withServer(null, async (base, calls) => {
    assert.equal((await fetch(`${base}?genre=28,12`)).status, 200);
    assert.equal((await fetch(`${base}?genre=28|35`)).status, 200);

    assert.equal(calls[0].searchParams.get('with_genres'), '12,28');
    assert.equal(calls[1].searchParams.get('with_genres'), '28|35');
  });
});

test('Task 5 Discover: Empty query values are treated as not provided', async () => {
  await withServer(null, async (base, calls) => {
    const res = await fetch(`${base}?genre=&year=&min_rating=&sort=&order=&page=`);
    assert.equal(res.status, 200);

    const params = calls[0].searchParams;
    assert.equal(params.has('with_genres'), false);
    assert.equal(params.has('primary_release_year'), false);
    assert.equal(params.has('vote_average.gte'), false);
    assert.equal(params.get('sort_by'), 'popularity.desc');
  });
});

test('Task 5 Discover: Invalid parameters return 400 without calling TMDb', async () => {
  await withServer(null, async (base, calls) => {
    for (const query of [
      'type=tv',
      'sort=hacked',
      'order=up',
      'genre=abc',
      'genre=28,12|35',
      'min_rating=11',
      'year=abc',
      'page=0',
      'page=501',
      'language=../../',
    ]) {
      const res = await fetch(`${base}?${query}`);
      assert.equal(res.status, 400, query);
      const body = await res.json();
      assert.equal(typeof body.error, 'string', query);
    }
    assert.equal(calls.length, 0);
  });
});

test('Task 5 Discover: TMDb rate limit is passed on as 429 with Retry-After', async () => {
  const rateLimited = () => new Response('{}', { status: 429, headers: { 'retry-after': '3' } });
  await withServer(rateLimited, async (base) => {
    const res = await fetch(base);
    assert.equal(res.status, 429);
    assert.equal(res.headers.get('retry-after'), '3');
  });
});

test('Task 5 Discover: Verifies caching layer through Arthur client', async () => {
  await withServer(null, async (base, calls) => {
    assert.equal((await fetch(`${base}?genre=28&year=2023`)).status, 200);
    assert.equal(calls.length, 1, 'First request must fetch from upstream');

    // Same filters in a different genre order hit the same cache entry
    assert.equal((await fetch(`${base}?year=2023&genre=28`)).status, 200);
    assert.equal(calls.length, 1, 'Identical filters must be served from cache without upstream fetch');
  });
});
