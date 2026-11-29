const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createMockDb } = require('../config/firebase');
const { createRequireUser } = require('../middleware/auth');
const { createFavoritesRouter } = require('../routes/favorites');
const { notFound, errorHandler } = require('../middleware/errorHandler');

// Fake verifier: token "token-<uid>" is valid and belongs to <uid>.
const verifyToken = async (token) => {
  if (!token.startsWith('token-')) throw new Error('bad token');
  return { uid: token.slice(6), name: token.slice(6) };
};

async function withApp(options, fn) {
  const db = createMockDb();
  const app = express();
  app.use(express.json());
  app.use('/api/favorites', createFavoritesRouter({
    db,
    requireUser: createRequireUser({ verifyToken, ...options }),
  }));
  app.use(notFound);
  app.use(errorHandler);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/favorites`;
  const call = (path, { user, headers = {}, method = 'GET', body } = {}) =>
    fetch(base + path, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(user ? { Authorization: `Bearer token-${user}` } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  try {
    await fn({ call, db, base });
  } finally {
    server.close();
  }
}

const inception = { tmdbId: 27205, title: 'Inception', posterPath: '/edv5CZvWj09upOsy2Y6IwDhK8bt.jpg' };

test('Favorites: requests without a valid sign-in are rejected with 401', async () => {
  await withApp({}, async ({ call }) => {
    assert.equal((await call('/')).status, 401);
    assert.equal((await call('/', { headers: { Authorization: 'Bearer nope' } })).status, 401);
    assert.equal((await call('/', { method: 'POST', body: inception })).status, 401);
    assert.equal((await call('/27205', { method: 'DELETE' })).status, 401);
  });
});

test('Favorites: add, list and remove a favorite', async () => {
  await withApp({}, async ({ call }) => {
    let res = await call('/', { user: 'ann' });
    assert.deepEqual(await res.json(), { favorites: [] });

    res = await call('/', { user: 'ann', method: 'POST', body: inception });
    assert.equal(res.status, 201);
    const created = await res.json();
    assert.equal(created.created, true);
    assert.equal(created.favorite.title, 'Inception');
    assert.equal(created.favorite.mediaType, 'movie');
    assert.equal('userId' in created.favorite, false);

    res = await call('/', { user: 'ann' });
    const { favorites } = await res.json();
    assert.equal(favorites.length, 1);
    assert.equal(favorites[0].tmdbId, 27205);
    assert.equal(favorites[0].posterPath, inception.posterPath);

    res = await call('/27205', { user: 'ann', method: 'DELETE' });
    assert.equal(res.status, 204);
    assert.deepEqual(await (await call('/', { user: 'ann' })).json(), { favorites: [] });
  });
});

test('Favorites: saving the same movie twice does not create a duplicate', async () => {
  await withApp({}, async ({ call }) => {
    assert.equal((await call('/', { user: 'ann', method: 'POST', body: inception })).status, 201);
    const again = await call('/', { user: 'ann', method: 'POST', body: inception });
    assert.equal(again.status, 200);
    assert.equal((await again.json()).created, false);
    assert.equal((await (await call('/', { user: 'ann' })).json()).favorites.length, 1);
  });
});

test('Favorites: list is newest first', async () => {
  await withApp({}, async ({ call }) => {
    await call('/', { user: 'ann', method: 'POST', body: { tmdbId: 1, title: 'First' } });
    await new Promise((r) => setTimeout(r, 5));
    await call('/', { user: 'ann', method: 'POST', body: { tmdbId: 2, title: 'Second' } });
    const { favorites } = await (await call('/', { user: 'ann' })).json();
    assert.deepEqual(favorites.map((f) => f.title), ['Second', 'First']);
    assert.equal(favorites[0].posterPath, null);
  });
});

test('Favorites: users only see and change their own favorites', async () => {
  await withApp({}, async ({ call }) => {
    await call('/', { user: 'ann', method: 'POST', body: inception });
    await call('/', { user: 'bob', method: 'POST', body: { tmdbId: 9, title: 'Bob Movie' } });

    const annList = (await (await call('/', { user: 'ann' })).json()).favorites;
    const bobList = (await (await call('/', { user: 'bob' })).json()).favorites;
    assert.deepEqual(annList.map((f) => f.tmdbId), [27205]);
    assert.deepEqual(bobList.map((f) => f.tmdbId), [9]);

    // Bob deleting Ann's movie id only touches Bob's own document
    assert.equal((await call('/27205', { user: 'bob', method: 'DELETE' })).status, 204);
    assert.equal((await (await call('/', { user: 'ann' })).json()).favorites.length, 1);
  });
});

test('Favorites: a userId sent in the body is ignored', async () => {
  await withApp({}, async ({ call }) => {
    await call('/', { user: 'ann', method: 'POST', body: { ...inception, userId: 'bob' } });
    assert.equal((await (await call('/', { user: 'bob' })).json()).favorites.length, 0);
    assert.equal((await (await call('/', { user: 'ann' })).json()).favorites.length, 1);
  });
});

test('Favorites: invalid input is rejected with 400', async () => {
  await withApp({}, async ({ call }) => {
    const post = (body) => call('/', { user: 'ann', method: 'POST', body });
    assert.equal((await post({ title: 'No id' })).status, 400);
    assert.equal((await post({ tmdbId: 0, title: 'Zero' })).status, 400);
    assert.equal((await post({ tmdbId: 'abc', title: 'Text id' })).status, 400);
    assert.equal((await post({ tmdbId: 1.5, title: 'Fraction' })).status, 400);
    assert.equal((await post({ tmdbId: 5 })).status, 400);
    assert.equal((await post({ tmdbId: 5, title: '   ' })).status, 400);
    assert.equal((await post({ tmdbId: 5, title: 'x'.repeat(301) })).status, 400);
    assert.equal((await post({ tmdbId: 5, title: 'Ok', posterPath: 'http://evil.example/x.jpg' })).status, 400);
    assert.equal((await post({ tmdbId: 5, title: 'Ok', mediaType: 'tv' })).status, 400);
    assert.equal((await call('/abc', { user: 'ann', method: 'DELETE' })).status, 400);
    assert.deepEqual((await (await call('/', { user: 'ann' })).json()).favorites, []);
  });
});

test('Favorites: malformed or missing JSON body returns 400', async () => {
  await withApp({}, async ({ base }) => {
    const headers = { Authorization: 'Bearer token-ann', 'Content-Type': 'application/json' };
    const broken = await fetch(base, { method: 'POST', headers, body: '{not json' });
    assert.equal(broken.status, 400);
    const empty = await fetch(base, { method: 'POST', headers });
    assert.equal(empty.status, 400);
  });
});

test('Favorites: X-Dev-User only works when explicitly allowed', async () => {
  await withApp({ allowDevUser: false }, async ({ call }) => {
    assert.equal((await call('/', { headers: { 'X-Dev-User': 'demo' } })).status, 401);
  });
  await withApp({ allowDevUser: true }, async ({ call }) => {
    assert.equal((await call('/', { headers: { 'X-Dev-User': 'demo' } })).status, 200);
    assert.equal((await call('/', { headers: { 'X-Dev-User': 'bad user!' } })).status, 401);
  });
});

test('Favorites: returns 503 when the database is unavailable', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/favorites', createFavoritesRouter({
    db: null, requireUser: createRequireUser({ verifyToken }),
  }));
  app.use(errorHandler);
  const server = app.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/favorites`, {
      headers: { Authorization: 'Bearer token-ann' },
    });
    assert.equal(res.status, 503);
  } finally {
    server.close();
  }
});
