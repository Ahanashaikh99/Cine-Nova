// True when a Firebase web app is configured. Otherwise the app runs in dev mode
// (demo user, no real login) against the backend's in-memory database.
export const firebaseEnabled = Boolean(
  import.meta.env.VITE_FIREBASE_API_KEY && import.meta.env.VITE_FIREBASE_PROJECT_ID,
)
