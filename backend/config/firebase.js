const fs = require("fs");
const path = require("path");

/**
 * In-memory stand-in for Firestore, used when serviceAccountKey.json is missing
 * (local development and automated tests). Supports the calls our routes use:
 *   collection(name).doc(id).set/get/delete
 *   collection(name).where(field, "==", value).get()
 *   collection(name).limit(n).get()          (health check)
 */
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

let db = null;
let isMock = false;
const keyPath = path.resolve(__dirname, "../serviceAccountKey.json");

if (fs.existsSync(keyPath)) {
  try {
    const { initializeApp, cert } = require("firebase-admin/app");
    const { getFirestore } = require("firebase-admin/firestore");
    const serviceAccount = require(keyPath);
    initializeApp({ credential: cert(serviceAccount) });
    db = getFirestore();
  } catch (err) {
    console.warn("[Firebase] Error initializing Firebase:", err.message);
  }
} else {
  // Graceful fallback when local dev doesn't have the private serviceAccountKey.json
  db = createMockDb();
  isMock = true;
}

module.exports = { db, isMock, createMockDb };
