'use strict';
const { getFirebase } = require('../config/firebase');
const { AuthError } = require('./authService');

async function storage(action) {
  try { return await action(); }
  catch (error) {
    const disabled = error.code === 7 && /(?:Cloud Firestore API|firestore\.googleapis\.com).*(?:disabled|has not been used)/i.test(error.details || error.message || '');
    if (error.code === 5 || disabled) throw new AuthError(503, 'LIBRARY_NOT_CONFIGURED', 'Create the default Cloud Firestore database and enable its API');
    if (error.code === 7) throw new AuthError(503, 'LIBRARY_ACCESS_DENIED', 'The server cannot access the library database');
    if ([4, 14].includes(error.code)) throw new AuthError(503, 'LIBRARY_UNAVAILABLE', 'Library storage is temporarily unavailable');
    throw error;
  }
}

function createLibraryStore(getDb = () => getFirebase().db, now = Date.now) {
  // Separate collections isolate members, list types, and media without composite indexes.
  const collection = (db, uid, field, type) => db.collection('userLibraries').doc(encodeURIComponent(uid)).collection(`${field}_${type}`);
  return {
    save: (uid, field, type, id, item) => storage(async () => {
      const db = getDb();
      const ref = collection(db, uid, field, type).doc(String(id));
      await db.runTransaction(async tx => {
        const previous = (await tx.get(ref)).data();
        const timestamp = now();
        tx.set(ref, { item, createdAt: previous?.createdAt ?? timestamp, updatedAt: timestamp });
      });
    }),
    remove: (uid, field, type, id) => storage(async () => {
      await collection(getDb(), uid, field, type).doc(String(id)).delete();
    }),
    // Movies and TV shows together, newest first (or oldest first). Each type is read in full, which is fine for a personal library.
    listAll: (uid, field, { page, sortBy }) => storage(async () => {
      const direction = sortBy === 'created_at.asc' ? 'asc' : 'desc';
      const rows = [];
      for (const type of ['movie', 'tv']) {
        const snapshot = await collection(getDb(), uid, field, type).orderBy('createdAt', direction).limit(500).get();
        rows.push(...snapshot.docs.map(doc => doc.data()));
      }
      const time = value => (value?.toMillis ? value.toMillis() : new Date(value).getTime()) || 0;
      rows.sort((a, b) => (direction === 'asc' ? time(a.createdAt) - time(b.createdAt) : time(b.createdAt) - time(a.createdAt)));
      const total = rows.length;
      return { page, total_pages: Math.ceil(total / 20), total_results: total, results: rows.slice((page - 1) * 20, page * 20).map(row => row.item) };
    }),
    list: (uid, field, type, { page, sortBy }) => storage(async () => {
      const source = collection(getDb(), uid, field, type);
      const query = source.orderBy('createdAt', sortBy === 'created_at.asc' ? 'asc' : 'desc');
      const [count, rows] = await Promise.all([source.count().get(), query.offset((page - 1) * 20).limit(20).get()]);
      const total = count.data().count;
      return { page, total_pages: Math.ceil(total / 20), total_results: total, results: rows.docs.map(doc => doc.data().item) };
    }),
  };
}
module.exports = { createLibraryStore };
