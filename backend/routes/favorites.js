const express = require("express");
const { getFirebase } = require("../config/firebase");
const { requireAuth } = require("../middleware/auth");
const { authService } = require("../services/authService");
const { HttpError } = require("../middleware/errorHandler");

const COLLECTION = "favorites";

/** Firestore Timestamp, Date or ISO string -> ISO string (or null). */
function toIso(value) {
  if (!value) return null;
  const date = typeof value.toDate === "function" ? value.toDate() : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function parseTmdbId(value) {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(n) || n < 1) throw new HttpError(400, "tmdbId must be a positive integer");
  return n;
}

/** Shape sent to the frontend (never exposes the owner's uid). */
function toFavorite(data) {
  return {
    tmdbId: data.tmdbId,
    mediaType: data.mediaType,
    title: data.title,
    posterPath: data.posterPath ?? null,
    addedAt: toIso(data.addedAt),
  };
}

/**
 * Creates the /api/favorites router. Every route requires a signed-in user.
 * Document ID is `{uid}_{tmdbId}` (see docs/schema.md), so saving the same movie
 * twice can never create a duplicate and users can only touch their own documents.
 *
 * @param {Object} [options]
 * @param {Object} [options.db] - Firestore (or compatible mock). Tests pass their own; defaults to the server's Firestore.
 * @param {Function} [options.requireUser] - Auth middleware. Tests pass their own; defaults to Firebase token checks.
 */
function createFavoritesRouter({ db, requireUser = requireAuth(authService) } = {}) {
  const router = express.Router();
  // Resolved per request so that loading this module never requires Firebase credentials.
  const database = () => {
    if (db) return db;
    return getFirebase().db;
  };

  router.use(requireUser);

  /**
   * GET /api/favorites
   * @returns {{favorites: {tmdbId: number, mediaType: string, title: string, posterPath: string|null, addedAt: string|null}[]}}
   *   200 - The signed-in user's favorites, newest first
   */
  router.get("/", async (req, res, next) => {
    try {
      const snapshot = await database().collection(COLLECTION).where("userId", "==", req.user.uid).get();
      const favorites = snapshot.docs
        .map((doc) => toFavorite(doc.data()))
        .sort((a, b) => (b.addedAt || "").localeCompare(a.addedAt || ""));
      res.json({ favorites });
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /api/favorites
   * Body: { tmdbId: number, title: string, posterPath?: string|null, mediaType?: "movie" }
   * @returns 201 - Created, or 200 - Already saved (nothing changes)
   * @throws {HttpError} 400 - Invalid body, 401 - Not signed in
   */
  router.post("/", async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const tmdbId = parseTmdbId(body.tmdbId);

      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title || title.length > 300) throw new HttpError(400, "title must contain 1 to 300 characters");

      const posterPath = body.posterPath ?? null;
      if (posterPath !== null && !(typeof posterPath === "string" && /^\/[A-Za-z0-9._-]{1,200}$/.test(posterPath))) {
        throw new HttpError(400, "posterPath must be a TMDb poster path like /abc123.jpg, or null");
      }

      if (body.mediaType !== undefined && body.mediaType !== "movie") {
        throw new HttpError(400, 'mediaType must be "movie" (TV shows are not supported yet)');
      }

      const ref = database().collection(COLLECTION).doc(`${req.user.uid}_${tmdbId}`);
      const existing = await ref.get();
      if (existing.exists) {
        return res.status(200).json({ favorite: toFavorite(existing.data()), created: false });
      }

      const data = {
        userId: req.user.uid, // from the verified token, never from the request body
        tmdbId,
        mediaType: "movie",
        title,
        posterPath,
        addedAt: new Date(),
      };
      await ref.set(data);
      res.status(201).json({ favorite: toFavorite(data), created: true });
    } catch (err) {
      next(err);
    }
  });

  /**
   * DELETE /api/favorites/:tmdbId
   * Removes the movie from the signed-in user's favorites. Safe to repeat.
   * @returns 204 - No content
   */
  router.delete("/:tmdbId", async (req, res, next) => {
    try {
      const tmdbId = parseTmdbId(req.params.tmdbId);
      await database().collection(COLLECTION).doc(`${req.user.uid}_${tmdbId}`).delete();
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  return router;
}

// server.js uses the default router: app.use('/api/favorites', require('./routes/favorites'))
module.exports = createFavoritesRouter();
module.exports.createFavoritesRouter = createFavoritesRouter;
