'use strict';
// In-memory stand-in for Firestore, used only by automated tests (see tests/favorites.test.js).
function createMockDb() {
  const store = new Map(); // collection name -> Map(doc id -> data)
  const table = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name);
  };
  const snapshot = (id, data) => ({
    id,
    exists: data !== undefined,
    data: () => (data === undefined ? undefined : { ...data }),
  });

  return {
    runTransaction: async (action) => action({ get: ref => ref.get(), set: (ref, data) => ref.set(data) }),
    collection: (name) => ({
      doc: (id) => ({
        id,
        set: async (data) => {
          table(name).set(id, { ...data });
        },
        get: async () => snapshot(id, table(name).get(id)),
        delete: async () => {
          table(name).delete(id);
        },
      }),
      where: (field, op, value) => {
        if (op !== "==") throw new Error(`Mock Firestore only supports "==" (got "${op}")`);
        return {
          get: async () => ({
            docs: [...table(name)]
              .filter(([, data]) => data[field] === value)
              .map(([id, data]) => snapshot(id, data)),
          }),
        };
      },
      limit: () => ({
        get: async () => [{ id: "mock_doc" }],
      }),
    }),
  };
}

module.exports = { createMockDb };
