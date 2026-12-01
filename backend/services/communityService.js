'use strict';
// Discussion threads and "watch together" plans for each movie or TV show.
// Reads are public. Writing requires a signed-in member, and members can only change their own content.
const { randomUUID } = require('node:crypto');
const { getFirebase } = require('../config/firebase');
const { AuthError } = require('./authService');

const POSTS = 'communityPosts';
const PLANS = 'communityPlans';
const REPORTS = 'communityReports';
const LIMITS = { post: 1000, place: 200, note: 500, minPeople: 2, maxPeople: 50, maxDaysAhead: 365 };

const fail = (status, code, message) => { throw new AuthError(status, code, message); };
const key = (mediaType, tmdbId) => `${mediaType}:${tmdbId}`;
const millis = value => (value?.toMillis ? value.toMillis() : new Date(value).getTime()) || 0;
const iso = value => { const date = value?.toDate ? value.toDate() : new Date(value); return Number.isNaN(date.getTime()) ? null : date.toISOString(); };
const displayName = user => (typeof user.name === 'string' && user.name.trim().slice(0, 60)) || 'Member';

function text(value, max, field, { optional = false } = {}) {
  if (value === undefined || value === null) {
    if (optional) return '';
    fail(400, 'INVALID_ARGUMENT', `${field} is required`);
  }
  if (typeof value !== 'string') fail(400, 'INVALID_ARGUMENT', `${field} must be text`);
  const trimmed = value.trim();
  if (!trimmed && !optional) fail(400, 'INVALID_ARGUMENT', `${field} is required`);
  if (trimmed.length > max) fail(400, 'INVALID_ARGUMENT', `${field} must be ${max} characters or fewer`);
  return trimmed;
}

function createCommunityService({ getDb = () => getFirebase().db, now = () => new Date(), newId = () => randomUUID() } = {}) {
  const posts = () => getDb().collection(POSTS);
  const plans = () => getDb().collection(PLANS);

  async function postById(id) {
    const snapshot = await posts().doc(id).get();
    return snapshot.exists ? { id, ...snapshot.data() } : null;
  }

  function shapePost(post, uid) {
    return { id: post.id, parentId: post.parentId ?? null, authorName: post.authorName, body: post.body,
      createdAt: iso(post.createdAt), mine: Boolean(uid) && post.authorUid === uid };
  }

  function shapePlan(plan, uid) {
    const attendees = plan.attendees || [];
    const start = millis(plan.when);
    return {
      id: plan.id, host: plan.hostName, when: plan.when, mode: plan.mode, place: plan.place, note: plan.note || '',
      maxPeople: plan.maxPeople, going: attendees.length, spotsLeft: plan.maxPeople - attendees.length,
      attendees: attendees.map(a => a.name), status: plan.status, past: start <= now().getTime(),
      isHost: Boolean(uid) && plan.hostUid === uid,
      joined: Boolean(uid) && attendees.some(a => a.uid === uid),
    };
  }

  return {
    async listPosts(mediaType, tmdbId, viewerUid) {
      const snapshot = await posts().where('key', '==', key(mediaType, tmdbId)).get();
      return snapshot.docs
        .map(doc => ({ id: doc.id, ...doc.data() }))
        .sort((a, b) => millis(a.createdAt) - millis(b.createdAt))
        .map(post => shapePost(post, viewerUid));
    },

    async addPost(user, mediaType, tmdbId, input = {}) {
      const body = text(input.body, LIMITS.post, 'Post');
      let parentId = null;
      if (input.parentId !== undefined && input.parentId !== null) {
        if (typeof input.parentId !== 'string' || !input.parentId) fail(400, 'INVALID_ARGUMENT', 'parentId must be a post id');
        const parent = await postById(input.parentId);
        if (!parent || parent.key !== key(mediaType, tmdbId)) fail(404, 'NOT_FOUND', 'The post you are replying to no longer exists');
        if (parent.parentId) fail(400, 'INVALID_ARGUMENT', 'Replies can only be added to a top-level post');
        parentId = parent.id;
      }
      const id = newId();
      const data = { key: key(mediaType, tmdbId), parentId, authorUid: user.uid, authorName: displayName(user), body, createdAt: now() };
      await posts().doc(id).set(data);
      return shapePost({ id, ...data }, user.uid);
    },

    async deletePost(user, postId) {
      const post = await postById(postId);
      if (!post) fail(404, 'NOT_FOUND', 'This post no longer exists');
      if (post.authorUid !== user.uid) fail(403, 'FORBIDDEN', 'You can only delete your own posts');
      // Deleting a top-level post also removes its replies, so no reply is left without its thread.
      const replies = await posts().where('parentId', '==', postId).get();
      for (const doc of replies.docs) await posts().doc(doc.id).delete();
      await posts().doc(postId).delete();
    },

    async reportPost(user, postId) {
      const post = await postById(postId);
      if (!post) fail(404, 'NOT_FOUND', 'This post no longer exists');
      await getDb().collection(REPORTS).doc(`${postId}_${user.uid}`).set({ postId, reporterUid: user.uid, createdAt: now() });
    },

    async listPlans(mediaType, tmdbId, viewerUid) {
      const snapshot = await plans().where('key', '==', key(mediaType, tmdbId)).get();
      return snapshot.docs
        .map(doc => ({ id: doc.id, ...doc.data() }))
        .filter(plan => plan.status === 'open')
        .sort((a, b) => millis(a.when) - millis(b.when))
        .map(plan => shapePlan(plan, viewerUid));
    },

    async createPlan(user, mediaType, tmdbId, input = {}) {
      const when = iso(typeof input.when === 'string' ? input.when : null);
      if (!when) fail(400, 'INVALID_ARGUMENT', 'when must be a date and time');
      const delta = millis(when) - now().getTime();
      if (delta <= 0) fail(400, 'INVALID_ARGUMENT', 'Pick a time in the future');
      if (delta > LIMITS.maxDaysAhead * 864e5) fail(400, 'INVALID_ARGUMENT', 'Pick a time within the next year');
      if (input.mode !== 'online' && input.mode !== 'offline') fail(400, 'INVALID_ARGUMENT', 'mode must be online or offline');
      const place = input.mode === 'online' ? 'Online' : text(input.place, LIMITS.place, 'Place');
      const maxPeople = Number(input.maxPeople);
      if (!Number.isSafeInteger(maxPeople) || maxPeople < LIMITS.minPeople || maxPeople > LIMITS.maxPeople) {
        fail(400, 'INVALID_ARGUMENT', `maxPeople must be a whole number from ${LIMITS.minPeople} to ${LIMITS.maxPeople}`);
      }
      const note = text(input.note, LIMITS.note, 'Note', { optional: true });
      const id = newId();
      const data = { key: key(mediaType, tmdbId), hostUid: user.uid, hostName: displayName(user), when, mode: input.mode, place,
        maxPeople, note, status: 'open', attendees: [{ uid: user.uid, name: displayName(user) }], createdAt: now() };
      await plans().doc(id).set(data);
      return shapePlan({ id, ...data }, user.uid);
    },

    async joinPlan(user, planId) {
      return getDb().runTransaction(async tx => {
        const ref = plans().doc(planId);
        const snapshot = await tx.get(ref);
        if (!snapshot.exists) fail(404, 'NOT_FOUND', 'This plan no longer exists');
        const plan = snapshot.data();
        if (plan.status !== 'open') fail(409, 'PLAN_CLOSED', 'This plan was cancelled');
        if (millis(plan.when) <= now().getTime()) fail(409, 'PLAN_STARTED', 'This plan has already started');
        const attendees = plan.attendees || [];
        if (attendees.some(a => a.uid === user.uid)) return shapePlan({ id: planId, ...plan }, user.uid);
        if (attendees.length >= plan.maxPeople) fail(409, 'PLAN_FULL', 'This plan is full');
        const updated = { ...plan, attendees: [...attendees, { uid: user.uid, name: displayName(user) }] };
        tx.set(ref, updated);
        return shapePlan({ id: planId, ...updated }, user.uid);
      });
    },

    async leavePlan(user, planId) {
      return getDb().runTransaction(async tx => {
        const ref = plans().doc(planId);
        const snapshot = await tx.get(ref);
        if (!snapshot.exists) fail(404, 'NOT_FOUND', 'This plan no longer exists');
        const plan = snapshot.data();
        if (plan.hostUid === user.uid) fail(409, 'HOST_CANNOT_LEAVE', 'Hosts can cancel the plan instead of leaving it');
        const attendees = plan.attendees || [];
        const updated = { ...plan, attendees: attendees.filter(a => a.uid !== user.uid) };
        if (updated.attendees.length !== attendees.length) tx.set(ref, updated);
        return shapePlan({ id: planId, ...updated }, user.uid);
      });
    },

    async cancelPlan(user, planId) {
      const snapshot = await plans().doc(planId).get();
      if (!snapshot.exists) fail(404, 'NOT_FOUND', 'This plan no longer exists');
      const plan = snapshot.data();
      if (plan.hostUid !== user.uid) fail(403, 'FORBIDDEN', 'Only the host can cancel this plan');
      await plans().doc(planId).set({ ...plan, status: 'cancelled' });
    },
  };
}

module.exports = { createCommunityService, COMMUNITY_LIMITS: LIMITS };
