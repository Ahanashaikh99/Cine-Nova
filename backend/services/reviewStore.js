'use strict';
const { createHash } = require('node:crypto');
const { FieldPath } = require('firebase-admin/firestore');
const { getFirebase } = require('../config/firebase');
const { AuthError } = require('./authService');

const reviewId = (uid, mediaType, tmdbId) => createHash('sha256').update(JSON.stringify([uid, mediaType, tmdbId])).digest('hex');

function createReviewStore(getDb = () => getFirebase().db, now = Date.now) {
  async function storage(action) {
    try { return await action(); }
    catch (error) {
      if (error.code === 9) throw new AuthError(503, 'REVIEW_INDEX_REQUIRED', 'Deploy the Firestore review indexes before listing reviews');
      if ([4, 14].includes(error.code)) throw new AuthError(503, 'REVIEW_STORAGE_UNAVAILABLE', 'Review storage is temporarily unavailable');
      throw error;
    }
  }
  const reviewRef = (db, uid, type, id) => db.collection('reviews').doc(reviewId(uid, type, id));
  const summaryRef = (db, type, id) => db.collection('reviewStats').doc(`${type}_${id}`);

  async function mutate(uid, mediaType, tmdbId, input) {
    return storage(async () => {
      const db = getDb();
      return db.runTransaction(async tx => {
        const ref = reviewRef(db, uid, mediaType, tmdbId);
        const statsRef = summaryRef(db, mediaType, tmdbId);
        // Both reads precede all writes. Firestore retries when another writer changes these documents.
        const previous = (await tx.get(ref)).data();
        const stats = (await tx.get(statsRef)).data() || { count: 0, ratingSum: 0 };
        if (previous && previous.userId !== uid) throw new AuthError(403, 'REVIEW_FORBIDDEN', 'Only the author can change this review');
        if (input === null && !previous) return { deleted: false };
        if (!Number.isInteger(stats.count) || stats.count < (previous ? 1 : 0) || !Number.isFinite(stats.ratingSum)) {
          throw new AuthError(503, 'REVIEW_STATS_INCONSISTENT', 'Review statistics require repair');
        }
        const timestamp = now();
        const count = stats.count + (input === null ? -1 : previous ? 0 : 1);
        const ratingSum = stats.ratingSum - (previous?.rating ?? 0) + (input?.rating ?? 0);
        tx.set(statsRef, { mediaType, tmdbId, count, ratingSum, updatedAt: timestamp });
        if (input === null) {
          tx.delete(ref);
          return { deleted: true };
        }
        const data = { userId: uid, mediaType, tmdbId, ...input, createdAt: previous?.createdAt ?? timestamp, updatedAt: timestamp };
        tx.set(ref, data);
        return { created: !previous, review: { id: ref.id, ...data } };
      });
    });
  }
  return {
    save: (uid, type, id, input) => mutate(uid, type, id, input),
    remove: (uid, type, id) => mutate(uid, type, id, null),
    getOwn: (uid, type, id) => storage(async () => {
      const ref = reviewRef(getDb(), uid, type, id);
      const data = (await ref.get()).data();
      return data ? { id: ref.id, ...data } : null;
    }),
    summary: (type, id) => storage(async () => (await summaryRef(getDb(), type, id).get()).data() || { count: 0, ratingSum: 0 }),
    list: (filter, limit, cursor) => storage(async () => {
      let source = getDb().collection('reviews');
      if (filter.userId !== undefined) source = source.where('userId', '==', filter.userId);
      else source = source.where('mediaType', '==', filter.mediaType).where('tmdbId', '==', filter.tmdbId);
      let query = source.orderBy('createdAt', 'desc').orderBy(FieldPath.documentId(), 'desc');
      if (cursor) query = query.startAfter(cursor.createdAt, cursor.id);
      const rows = snapshot => snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      try { return rows(await query.limit(limit + 1).get()); }
      catch (error) {
        if (error.code !== 9 || !/index/i.test(error.details || error.message || '')) throw error;
        // Until composite indexes are ready, equality queries use automatic indexes.
        // Keep ownership/title filters in Firestore; never scan the global review collection.
        // Read the complete matching set before slicing so no reviews are silently dropped.
        const matches = rows(await source.get());
        matches.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
        return matches.filter(row => !cursor || row.createdAt < cursor.createdAt
          || (row.createdAt === cursor.createdAt && row.id < cursor.id)).slice(0, limit + 1);
      }
    }),
  };
}
module.exports = { createReviewStore, reviewId };
