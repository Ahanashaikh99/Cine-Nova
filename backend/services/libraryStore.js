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
