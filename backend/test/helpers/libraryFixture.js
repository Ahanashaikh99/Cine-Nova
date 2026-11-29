'use strict';

// Minimal Firestore test double; application storage and service code stay real.
function libraryDb() {
  const records = new Map();
  let tail = Promise.resolve();
  function source(path) {
    return {
      doc(id) {
        const key = `${path}/${id}`;
        return { key, collection: name => source(`${key}/${name}`),
          get: async () => ({ data: () => structuredClone(records.get(key)) }),
          delete: async () => { records.delete(key); } };
      },
      count: () => ({ get: async () => ({ data: () => ({ count: [...records.keys()].filter(key => key.startsWith(path + '/') && !key.slice(path.length + 1).includes('/')).length }) }) }),
      orderBy(field, direction) {
        let offset = 0, limit = Infinity;
        const query = {
          offset(value) { offset = value; return query; },
          limit(value) { limit = value; return query; },
          async get() {
            const rows = [...records].filter(([key]) => key.startsWith(path + '/') && !key.slice(path.length + 1).includes('/'));
            rows.sort(([ak, a], [bk, b]) => ((a[field] - b[field]) || ak.localeCompare(bk)) * (direction === 'asc' ? 1 : -1));
            return { docs: rows.slice(offset, offset + limit).map(([, data]) => ({ data: () => structuredClone(data) })) };
          },
        };
        return query;
      },
    };
  }
  return { records, collection: source,
    runTransaction(action) {
      const work = tail.then(() => action({ get: ref => ref.get(), set: (ref, data) => records.set(ref.key, structuredClone(data)) }));
      tail = work.catch(() => {});
      return work;
    },
  };
}
module.exports = { libraryDb };
