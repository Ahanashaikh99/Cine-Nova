'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createMockDb } = require('./helpers/mockFirestore');
const { AuthError } = require('../services/authService');
const { createCommunityService } = require('../services/communityService');
const { createCommunityRouter } = require('../routes/community');

const verifyAuth = {
  verify: async (token) => {
    if (!token.startsWith('token-')) throw new AuthError(401, 'UNAUTHENTICATED', 'Invalid token');
    return { uid: token.slice(6), name: token.slice(6) };
  },
};

function setup() {
  const db = createMockDb();
  let clock = Date.parse('2030-01-01T00:00:00Z');
  let ids = 0;
  const service = createCommunityService({ getDb: () => db, now: () => new Date(clock), newId: () => `id${++ids}` });
  const app = express();
  app.use(express.json());
  app.use('/api/community', createCommunityRouter({ auth: verifyAuth, service }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/community`;
  const call = (path, { user, method = 'GET', body } = {}) => fetch(base + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(user ? { Authorization: `Bearer token-${user}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { call, close: () => server.close(), advance: ms => { clock += ms; } };
}

const inOneDay = () => new Date(Date.parse('2030-01-02T18:00:00Z')).toISOString();

test('discussion: members post, reply one level deep, and reads are public', async () => {
  const app = setup();
  try {
    const first = await app.call('/movie/550/posts', { user: 'ann', method: 'POST', body: { body: 'The twist still gets me.' } });
    assert.equal(first.status, 201);
    const { post } = await first.json();
    assert.equal(post.authorName, 'ann');
    assert.equal(post.mine, true);
    const reply = await app.call('/movie/550/posts', { user: 'bob', method: 'POST', body: { body: 'Same here.', parentId: post.id } });
    assert.equal(reply.status, 201);
    const nested = await app.call('/movie/550/posts', { user: 'cy', method: 'POST', body: { body: 'Reply to reply', parentId: (await reply.json()).post.id } });
    assert.equal(nested.status, 400);
    const { posts } = await (await app.call('/movie/550/posts')).json();
    assert.deepEqual(posts.map(p => p.body), ['The twist still gets me.', 'Same here.']);
    assert.equal(posts[0].mine, false, 'anonymous readers get no ownership flags');
  } finally { app.close(); }
});

test('discussion: only the author can delete a post, and deleting it removes its replies', async () => {
  const app = setup();
  try {
    const { post } = await (await app.call('/movie/550/posts', { user: 'ann', method: 'POST', body: { body: 'Top' } })).json();
    await app.call('/movie/550/posts', { user: 'bob', method: 'POST', body: { body: 'Reply', parentId: post.id } });
    assert.equal((await app.call(`/posts/${post.id}`, { user: 'bob', method: 'DELETE' })).status, 403);
    assert.equal((await app.call(`/posts/${post.id}`, { user: 'ann', method: 'DELETE' })).status, 204);
    assert.deepEqual((await (await app.call('/movie/550/posts')).json()).posts, []);
  } finally { app.close(); }
});

test('discussion: writing and reporting need sign-in; bad input is rejected', async () => {
  const app = setup();
  try {
    assert.equal((await app.call('/movie/550/posts', { method: 'POST', body: { body: 'hi' } })).status, 401);
    assert.equal((await app.call('/movie/550/posts', { user: 'ann', method: 'POST', body: { body: '   ' } })).status, 400);
    assert.equal((await app.call('/movie/550/posts', { user: 'ann', method: 'POST', body: { body: 'x'.repeat(1001) } })).status, 400);
    assert.equal((await app.call('/movie/550/posts', { user: 'ann', method: 'POST', body: { body: '<b>hi</b>' } })).status, 201, 'text is stored as text');
    assert.equal((await app.call('/movie/abc/posts')).status, 400);
    assert.equal((await app.call('/book/550/posts')).status, 400);
    const { post } = await (await app.call('/movie/550/posts', { user: 'ann', method: 'POST', body: { body: 'Report me' } })).json();
    assert.equal((await app.call(`/posts/${post.id}/report`, { method: 'POST' })).status, 401);
    assert.equal((await app.call(`/posts/${post.id}/report`, { user: 'bob', method: 'POST' })).status, 204);
  } finally { app.close(); }
});

test('plans: host creates an online or in-person plan, others join and leave, and capacity is enforced', async () => {
  const app = setup();
  try {
    const created = await app.call('/movie/550/plans', { user: 'ann', method: 'POST', body: { when: inOneDay(), mode: 'offline', place: 'Riverside Cinema, Hall 3', maxPeople: 2, note: 'Popcorn on me' } });
    assert.equal(created.status, 201);
    const { plan } = await created.json();
    assert.equal(plan.isHost, true);
    assert.equal(plan.place, 'Riverside Cinema, Hall 3');
    assert.equal(plan.spotsLeft, 1);

    assert.equal((await app.call(`/plans/${plan.id}/join`, { user: 'bob', method: 'POST' })).status, 200);
    const full = await app.call(`/plans/${plan.id}/join`, { user: 'cy', method: 'POST' });
    assert.equal(full.status, 409);
    assert.equal((await full.json()).error.code, 'PLAN_FULL');

    const bobView = await (await app.call('/movie/550/plans', { user: 'bob' })).json();
    assert.equal(bobView.plans[0].joined, true);
    assert.equal(bobView.plans[0].going, 2);
    assert.equal((await app.call(`/plans/${plan.id}/leave`, { user: 'bob', method: 'POST' })).status, 200);
    assert.equal((await app.call(`/plans/${plan.id}/leave`, { user: 'ann', method: 'POST' })).status, 409, 'hosts cancel instead of leaving');
  } finally { app.close(); }
});

test('plans: online plans, validation, host-only cancel, and no joining after cancel or start', async () => {
  const app = setup();
  try {
    const online = await (await app.call('/movie/550/plans', { user: 'ann', method: 'POST', body: { when: inOneDay(), mode: 'online', maxPeople: 4 } })).json();
    assert.equal(online.plan.place, 'Online');
    const bad = [
      { when: '2029-12-31T10:00:00Z', mode: 'online', maxPeople: 2 },
      { when: inOneDay(), mode: 'maybe', maxPeople: 2 },
      { when: inOneDay(), mode: 'offline', maxPeople: 2 },
      { when: inOneDay(), mode: 'online', maxPeople: 1 },
      { when: inOneDay(), mode: 'online', maxPeople: 51 },
      { when: 'soon', mode: 'online', maxPeople: 2 },
    ];
    for (const body of bad) assert.equal((await app.call('/movie/550/plans', { user: 'ann', method: 'POST', body })).status, 400, JSON.stringify(body));

    assert.equal((await app.call(`/plans/${online.plan.id}`, { user: 'bob', method: 'DELETE' })).status, 403);
    assert.equal((await app.call(`/plans/${online.plan.id}`, { user: 'ann', method: 'DELETE' })).status, 204);
    assert.deepEqual((await (await app.call('/movie/550/plans')).json()).plans, [], 'cancelled plans are hidden');
    assert.equal((await app.call(`/plans/${online.plan.id}/join`, { user: 'bob', method: 'POST' })).status, 409);
  } finally { app.close(); }
});

test('plans: joining is refused once the start time has passed', async () => {
  const app = setup();
  try {
    const { plan } = await (await app.call('/movie/550/plans', { user: 'ann', method: 'POST', body: { when: inOneDay(), mode: 'online', maxPeople: 3 } })).json();
    app.advance(2 * 24 * 3600 * 1000);
    const late = await app.call(`/plans/${plan.id}/join`, { user: 'bob', method: 'POST' });
    assert.equal(late.status, 409);
    assert.equal((await late.json()).error.code, 'PLAN_STARTED');
  } finally { app.close(); }
});
