const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createTmdbClient } = require('../tmdbClient');
const { createGenresRouter } = require('../routes/genres');
const { notFound, errorHandler } = require('../middleware/errorHandler');

// Sample genre list fixture (extra fields are dropped by tmdbClient)
const sampleGenres = {
  genres: [
    { id: 28, name: 'Action', extra: 'ignored' },
    { id: 18, name: 'Drama' },
  ],
};

function setupTestApp(customHandler) {
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push(new URL(url));
    if (customHandler) return customHandler(url, init);
    return new Response(JSON.stringify(sampleGenres), {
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
  app.use('/api/genres', createGenresRouter(client));
  // genres reports errors through the shared error handler (same as server.js)
  app.use(notFound);
  app.use(errorHandler);

  return { app, calls };
}

async function withServer(customHandler, fn) {
  const { app, calls } = setupTestApp(customHandler);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/genres`;
  try {
    await fn(base, calls);
  } finally {
    server.close();
  }
}

test('Task 5 Genres: Returns movie genres with id and name only', async () => {
  await withServer(null, async (base, calls) => {
    const res = await fetch(base);
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.deepEqual(body, {
      genres: [
        { id: 28, name: 'Action' },
        { id: 18, name: 'Drama' },
      ],
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].pathname, '/3/genre/movie/list');
    assert.equal(calls[0].searchParams.get('language'), 'en-US');
  });
});

test('Task 5 Genres: type=movie and language are accepted', async () => {
  await withServer(null, async (base, calls) => {
    const res = await fetch(`${base}?type=movie&language=es-ES`);
    assert.equal(res.status, 200);
    assert.equal(calls[0].searchParams.get('language'), 'es-ES');
  });
});

test('Task 5 Genres: Empty query values are treated as not provided', async () => {
  await withServer(null, async (base, calls) => {
    const res = await fetch(`${base}?type=&language=`);
    assert.equal(res.status, 200);
    assert.equal(calls[0].searchParams.get('language'), 'en-US');
  });
});

test('Task 5 Genres: Invalid parameters return 400 without calling TMDb', async () => {
  await withServer(null, async (base, calls) => {
    for (const query of ['type=tv', 'type=unknown', 'language=../../', 'language=english']) {
      const res = await fetch(`${base}?${query}`);
      assert.equal(res.status, 400, query);
      const body = await res.json();
      assert.equal(typeof body.error, 'string', query);
    }
    assert.equal(calls.length, 0);
  });
});

test('Task 5 Genres: Malformed TMDb data returns 502', async () => {
  const broken = () => new Response(JSON.stringify({ genres: [{ id: 'x' }] }), { status: 200 });
  await withServer(broken, async (base) => {
    const res = await fetch(base);
    assert.equal(res.status, 502);
  });
});

test('Task 5 Genres: Verifies caching layer through Arthur client', async () => {
  await withServer(null, async (base, calls) => {
    assert.equal((await fetch(base)).status, 200);
    assert.equal(calls.length, 1, 'First request must fetch from upstream');

    assert.equal((await fetch(base)).status, 200);
    assert.equal(calls.length, 1, 'Second request must be served from cache without upstream fetch');

    // A different language is a different cache entry
    assert.equal((await fetch(`${base}?language=es-ES`)).status, 200);
    assert.equal(calls.length, 2);
  });
});
