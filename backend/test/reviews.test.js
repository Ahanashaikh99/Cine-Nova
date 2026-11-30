'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createReviewStore, reviewId } = require('../services/reviewStore');
const { createReviewService } = require('../services/reviewService');
const { createReviewsRouter } = require('../routes/reviews');
const { AuthError } = require('../services/authService');

// A transactional test double: staged writes are committed together, and callbacks may be retried.
// This does not substitute for deploying/testing the real Firestore indexes.
function memoryFirestore() {
  const records = new Map();
  const queries = [];
  let queue = Promise.resolve();
  const snapshot = (key, value) => ({ id: key.split('/').at(-1), data: () => structuredClone(value) });
  const db = {
    records, queries, retryNext: false, failNext: false,
    collection(name) {
      const collection = {
        doc(id) { const key = `${name}/${id}`; return { id, key, get: async () => snapshot(key, records.get(key)) }; },
      };
      function query(filters = [], orders = [], cursor, limit = Infinity) {
        return {
          ...collection,
          where: (field, op, value) => { assert.equal(op, '=='); return query([...filters, [field, value]], orders, cursor, limit); },
          orderBy: (field, direction) => query(filters, [...orders, [typeof field === 'string' ? field : '__name__', direction]], cursor, limit),
          startAfter: (createdAt, id) => query(filters, orders, { createdAt, id }, limit),
          limit: value => query(filters, orders, cursor, value),
          async get() {
            queries.push({ name, filters, orders, cursor, limit });
            if (db.queryFailure) throw db.queryFailure;
            if (db.noCompositeIndexes && orders.length) throw Object.assign(new Error('The query requires an index'), { code: 9 });
            let rows = [...records].filter(([key, data]) => key.startsWith(name + '/') && filters.every(([field, value]) => data[field] === value))
              .map(([key, data]) => ({ key, id: key.split('/').at(-1), ...data }));
            if (orders.length) rows.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id === b.id ? 0 : -1));
            if (cursor) rows = rows.filter(row => row.createdAt < cursor.createdAt || (row.createdAt === cursor.createdAt && row.id < cursor.id));
            return { docs: rows.slice(0, limit).map(row => snapshot(row.key, records.get(row.key))) };
          },
        };
      }
      return query();
    },
    runTransaction(action) {
      const job = queue.then(async () => {
        async function attempt(commit) {
          const writes = [];
          const result = await action({
            async get(ref) { assert.equal(writes.length, 0, 'transaction reads must precede writes'); return ref.get(); },
            set(ref, data) { writes.push(() => records.set(ref.key, structuredClone(data))); },
            delete(ref) { writes.push(() => records.delete(ref.key)); },
          });
          if (commit) {
            if (db.failNext) { db.failNext = false; throw new Error('commit failed'); }
            writes.forEach(write => write());
          }
          return result;
        }
        if (db.retryNext) { db.retryNext = false; await attempt(false); }
        return attempt(true);
      });
      queue = job.catch(() => {});
      return job;
    },
  };
  return db;
}
function fixture() {
  const db = memoryFirestore();
  let time = 1000;
  const store = createReviewStore(() => db, () => time);
  const calls = [];
  const client = {
    async getMovieDetails(id) { calls.push(['movie', id]); if (id === 999) throw Object.assign(new Error('Not found'), { status: 404 }); return { id, title: `Movie ${id}`, poster_path: '/poster.jpg' }; },
    async getTvDetails(id) { calls.push(['tv', id]); return { id, name: `TV ${id}`, poster_path: null }; },
  };
  return { db, store, calls, reviews: createReviewService({ store, client }), setTime: value => { time = value; } };
}
const alice = { uid: 'alice', name: 'Alice', email: 'private@example.test' };
const bob = { uid: 'bob', email: 'bob@example.test' };

test('review creation, replacement, rating-only writes and deletion maintain exact counts and averages', async () => {
  const { reviews, setTime, db } = fixture();
  const first = await reviews.save(alice, 'movie', '550', { rating: 8.5, text: '  Great film  ' });
  assert.equal(first.created, true);
  assert.equal(first.review.text, 'Great film');
  assert.equal(first.review.userName, 'Alice');
  setTime(2000);
  await reviews.save(bob, 'movie', 550, { rating: 6 });
  assert.deepEqual(await reviews.summary('movie', 550), { mediaType: 'movie', tmdbId: 550, count: 2, average_rating: 7.25, rating_scale: 10 });
  const update = await reviews.save(alice, 'movie', 550, { rating: 10 });
  assert.equal(update.created, false);
  assert.equal(update.review.id, first.review.id);
  assert.equal(update.review.createdAt, first.review.createdAt);
  assert.notEqual(update.review.updatedAt, first.review.updatedAt);
  assert.equal(update.review.text, '');
  assert.equal((await reviews.summary('movie', 550)).average_rating, 8);
  await reviews.remove('alice', 'movie', 550);
  assert.equal((await reviews.summary('movie', 550)).average_rating, 6);
  await reviews.remove('alice', 'movie', 550); // Idempotent deletion must not decrement twice.
  await reviews.remove('bob', 'movie', 550);
  assert.equal((await reviews.summary('movie', 550)).count, 0);
  assert.equal((await reviews.summary('movie', 550)).average_rating, null);
  assert.equal([...db.records.keys()].filter(key => key.startsWith('reviews/')).length, 0);
});

test('same numeric movie/TV ID and different users remain isolated; public output omits identifiers and email', async () => {
  const { reviews, calls } = fixture();
  await reviews.save(alice, 'movie', 10, { rating: 8, text: '<script>plain text</script>' });
  await reviews.save(alice, 'tv', 10, { rating: 9 });
  await reviews.save(bob, 'movie', 10, { rating: 5 });
  assert.deepEqual(calls, [['movie', 10], ['tv', 10], ['movie', 10]]);
  await reviews.remove('bob', 'movie', 10);
  const result = await reviews.listTitle('movie', 10);
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].userName, 'Alice');
  assert.equal(result.results[0].userId, undefined);
  assert.equal(result.results[0].email, undefined);
  assert.equal(result.results[0].text, '<script>plain text</script>');
  assert.equal((await reviews.summary('tv', 10)).average_rating, 9);
  assert.equal((await reviews.getOwn('bob', 'movie', 10)).review, null);
  assert.notEqual(reviewId('alice', 'movie', 10), reviewId('alice', 'tv', 10));
});

test('transaction retries and simultaneous saves never create duplicate votes', async () => {
  const { db, reviews } = fixture();
  db.retryNext = true;
  await reviews.save(alice, 'movie', 10, { rating: 7 });
  await Promise.all([
    reviews.save(alice, 'movie', 10, { rating: 8 }),
    reviews.save(alice, 'movie', 10, { rating: 9 }),
    reviews.save(bob, 'movie', 10, { rating: 5 }),
  ]);
  const summary = await reviews.summary('movie', 10);
  assert.equal(summary.count, 2);
  assert.equal(summary.average_rating, 7);
});

test('failed commits leave both the review and its aggregate unchanged', async () => {
  const { db, reviews } = fixture();
  await reviews.save(alice, 'movie', 10, { rating: 8 });
  db.failNext = true;
  await assert.rejects(() => reviews.save(alice, 'movie', 10, { rating: 10 }), /commit failed/);
  assert.equal((await reviews.getOwn('alice', 'movie', 10)).review.rating, 8);
  assert.equal((await reviews.summary('movie', 10)).average_rating, 8);
  db.failNext = true;
  await assert.rejects(() => reviews.remove('alice', 'movie', 10), /commit failed/);
  assert.equal((await reviews.summary('movie', 10)).count, 1);
});

test('invalid review input never fetches TMDb or writes data', async () => {
  const { reviews, calls, db } = fixture();
  for (const input of [{}, { rating: '8' }, { rating: 0 }, { rating: 10.5 }, { rating: 8.1 }, { rating: NaN },
    { rating: 8, text: null }, { rating: 8, text: [] }, { rating: 8, text: 'x'.repeat(5001) }, { rating: 8, userId: 'bob' }]) {
    await assert.rejects(() => reviews.save(alice, 'movie', 10, input), error => error.status === 400);
  }
  for (const [type, id] of [['person', 10], ['movie', '../10'], ['tv', 0], ['tv', [10]], ['movie', 2147483648]]) {
    await assert.rejects(() => reviews.save(alice, type, id, { rating: 8 }), error => error.status === 400);
  }
  assert.equal(calls.length, 0);
  assert.equal(db.records.size, 0);
});

test('nonexistent TMDb title is rejected before any local write', async () => {
  const { reviews, db } = fixture();
  await assert.rejects(() => reviews.save(alice, 'movie', 999, { rating: 8 }), error => error.status === 404);
  assert.equal(db.records.size, 0);
});

test('cursor pagination handles identical timestamps and a deleted cursor row without duplicates', async () => {
  const { reviews, db } = fixture();
  for (const uid of ['alice', 'bob', 'charlie']) await reviews.save({ uid }, 'movie', 10, { rating: 8 });
  const first = await reviews.listTitle('movie', 10, { limit: '2' });
  assert.equal(first.results.length, 2);
  assert.equal(first.has_more, true);
  const cursorRow = first.results.at(-1).id;
  db.records.delete('reviews/' + cursorRow);
  const second = await reviews.listTitle('movie', 10, { limit: 2, cursor: first.next_cursor });
  assert.equal(second.results.length, 1);
  assert.ok(!first.results.some(row => row.id === second.results[0].id));
  assert.equal(second.next_cursor, null);
  assert.deepEqual(db.queries[0].orders, [['createdAt', 'desc'], ['__name__', 'desc']]);
  assert.equal(db.queries[0].limit, 3);
});

test('mine filters by verified uid, and cursors cannot be reused for another user or title', async () => {
  const { reviews, db } = fixture();
  await reviews.save(alice, 'movie', 10, { rating: 8 });
  await reviews.save(alice, 'tv', 20, { rating: 9 });
  await reviews.save(bob, 'movie', 10, { rating: 5 });
  const mine = await reviews.listMine('alice', { limit: 1 });
  assert.equal(mine.has_more, true);
  assert.deepEqual(db.queries.at(-1).filters, [['userId', 'alice']]);
  await assert.rejects(() => reviews.listMine('bob', { cursor: mine.next_cursor }), error => error.status === 400);
  await assert.rejects(() => reviews.listTitle('movie', 10, { cursor: mine.next_cursor }), error => error.status === 400);
  for (const options of [{ cursor: 'bad' }, { limit: [1, 2] }, { limit: 51 }, { userId: 'bob' }]) {
    await assert.rejects(() => reviews.listMine('alice', options), error => error.status === 400);
  }
});

test('missing indexes and unavailable storage return actionable safe errors', async () => {
  for (const [code, expected] of [[9, 'REVIEW_INDEX_REQUIRED'], [14, 'REVIEW_STORAGE_UNAVAILABLE']]) {
    const store = createReviewStore(() => { throw Object.assign(new Error('private-project-data'), { code }); });
    await assert.rejects(() => store.list({ userId: 'alice' }, 20), error => error.status === 503 && error.code === expected && !error.message.includes('private-project-data'));
  }
});

test('missing composite indexes preserve all own reviews, ordering, cursor boundaries and author isolation', async () => {
  const { reviews, db, setTime } = fixture();
  for (let id = 1; id <= 25; id++) {
    setTime(1000 + Math.floor(id / 3));
    await reviews.save(alice, id % 2 ? 'movie' : 'tv', id, { rating: 8 });
  }
  await reviews.save(bob, 'movie', 1, { rating: 5 });
  const expected = (await reviews.listMine('alice', { limit: 50 })).results.map(row => row.id);
  db.noCompositeIndexes = true;
  const collected = [];
  let cursor;
  do {
    const data = await reviews.listMine('alice', { limit: 10, ...(cursor ? { cursor } : {}) });
    collected.push(...data.results.map(row => row.id));
    cursor = data.next_cursor;
  } while (cursor);
  assert.deepEqual(collected, expected);
  const fallbackQueries = db.queries.filter(query => !query.orders.length);
  assert.equal(fallbackQueries.length, 3);
  assert.ok(fallbackQueries.every(query => JSON.stringify(query.filters) === JSON.stringify([['userId', 'alice']])));
  const first = await reviews.listMine('alice', { limit: 10 });
  db.records.delete('reviews/' + first.results.at(-1).id);
  const next = await reviews.listMine('alice', { limit: 10, cursor: first.next_cursor });
  assert.deepEqual(next.results.map(row => row.id), expected.slice(10, 20));
  assert.equal((await reviews.listMine('unknown')).results.length, 0);
});

test('fallback title queries retain both filters and never mask unrelated storage failures', async () => {
  const { reviews, db } = fixture();
  await reviews.save(alice, 'movie', 1, { rating: 8 });
  await reviews.save(bob, 'movie', 1, { rating: 5 });
  await reviews.save(alice, 'tv', 1, { rating: 9 });
  db.noCompositeIndexes = true;
  assert.equal((await reviews.listTitle('movie', 1)).results.length, 2);
  assert.deepEqual(db.queries.at(-1).filters, [['mediaType', 'movie'], ['tmdbId', 1]]);
  db.queryFailure = Object.assign(new Error('Unavailable'), { code: 14 });
  const before = db.queries.length;
  await assert.rejects(reviews.listMine('alice'), { code: 'REVIEW_STORAGE_UNAVAILABLE' });
  assert.equal(db.queries.length, before + 1);
});

test('HTTP review lifecycle requires login for writes, isolates authors and supports public listings/summary', async t => {
  const { reviews } = fixture();
  const auth = { async verify(token) {
    if (token === 'alice') return alice;
    if (token === 'bob') return bob;
    throw new AuthError(401, 'UNAUTHENTICATED', 'Invalid token');
  } };
  const app = express(); app.use(express.json()); app.use('/api/reviews', createReviewsRouter({ reviews, auth }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/reviews`;
  const headers = { Authorization: 'Bearer alice', 'Content-Type': 'application/json' };
  assert.equal((await fetch(base + '/movie/10/me', { method: 'PUT' })).status, 401);
  assert.equal((await fetch(base + '/mine')).status, 401);
  let response = await fetch(base + '/movie/10/me', { method: 'PUT', headers, body: JSON.stringify({ rating: 8, text: 'Good' }) });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  response = await fetch(base + '/movie/10/me', { method: 'PUT', headers, body: JSON.stringify({ rating: 9.5 }) });
  assert.equal(response.status, 200);
  assert.equal((await (await fetch(base + '/movie/10/summary')).json()).average_rating, 9.5);
  assert.equal((await (await fetch(base + '/movie/10')).json()).results.length, 1);
  assert.equal((await (await fetch(base + '/movie/10/me', { headers })).json()).review.rating, 9.5);
  assert.equal((await (await fetch(base + '/mine', { headers })).json()).results.length, 1);
  assert.equal((await fetch(base + '/movie/10/me', { method: 'DELETE', headers: { Authorization: 'Bearer bob' } })).status, 204);
  assert.equal((await (await fetch(base + '/movie/10/summary')).json()).count, 1);
  assert.equal((await fetch(base + '/movie/10/me?uid=bob', { method: 'DELETE', headers })).status, 400);
  assert.equal((await fetch(base + '/movie/10/me', { method: 'PUT', headers, body: JSON.stringify({ rating: 9, userId: 'bob' }) })).status, 400);
  assert.equal((await fetch(base + '/movie/10?limit=1&limit=2')).status, 400);
  assert.equal((await fetch(base + '/movie/10/me', { method: 'DELETE', headers })).status, 204);
  assert.equal((await (await fetch(base + '/movie/10/summary')).json()).average_rating, null);
});
