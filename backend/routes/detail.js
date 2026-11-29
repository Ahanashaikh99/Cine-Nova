const express = require('express');
const tmdb = require('../tmdbClient');
const { HttpError } = require('../middleware/errorHandler');

/** Treat an empty query value (e.g. "?language=") as "not provided". */
const optional = (value) => (value === '' ? undefined : value);

/**
 * All cast members, sorted by billing order (TMDb `order`, 0 = lead role).
 * The full list is returned so the frontend can show the first few and expand the rest
 * ("show more") without another request.
 * @param {Object[]} cast - cast from tmdbClient.getMovieDetails
 * @returns {Object[]} Cast sorted by billing order; members without `order` come last
 */
function sortedCast(cast) {
  return [...cast].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
}

/**
 * Create the /api/detail router.
 * @param {Object} [client=tmdb] - tmdbClient (or a compatible object). Tests pass their own client.
 * @returns {import('express').Router}
 */
function createDetailsRouter(client = tmdb) {
  const router = express.Router();

  /**
   * GET /api/detail/:id
   * Detailed information for one movie: summary, ratings, cast, crew and trailers.
   *
   * @param {number} req.params.id - TMDb movie ID (IDs come from /api/search or /api/discover results)
   * @param {string} [req.query.language='en-US'] - Language of the text fields, e.g. en-US, ja-JP
   * @returns {Object} 200 - Movie details. `poster_path` and `profile_path` are relative paths (the frontend adds the image base URL)
   * @throws {Error} 400 - Invalid id or language (checked by tmdbClient)
   * @throws {HttpError} 404 - No movie with this ID on TMDb
   * @throws {Error} 429, 500, 502 or 504 - TMDb or server configuration problem (see the TMDb API Handoff Guide)
   *
   * @example
   * GET /api/detail/:id?language=ja-JP   (use an `id` from /api/search or /api/discover results)
   */
  router.get('/:id', async (req, res, next) => {
    try {
      // tmdbClient validates id and language, fetches details + credits + videos in one call, and caches the result
      let movie;
      try {
        movie = await client.getMovieDetails(req.params.id, { language: optional(req.query.language) });
      } catch (err) {
        if (err.status === 404) throw new HttpError(404, `Movie not found: ${req.params.id}`);
        throw err;
      }

      res.json({
        id: movie.id,
        title: movie.title,
        overview: movie.overview,
        tagline: movie.tagline,
        poster_path: movie.poster_path,
        release_date: movie.release_date,
        runtime: movie.runtime,
        genres: movie.genres,
        vote_average: movie.vote_average,
        vote_count: movie.vote_count,
        cast: sortedCast(movie.cast),
        // Full crew as TMDb returns it (job, department); the frontend can show the first few and expand the rest
        crew: movie.crew,
        trailers: movie.trailers,
        trailer: movie.trailer,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

// server.js uses the default router: app.use('/api/detail', require('./routes/detail'))
module.exports = createDetailsRouter();
module.exports.createDetailsRouter = createDetailsRouter;
