const express = require('express');
const tmdb = require('../clients/tmdbClient');
const { HttpError } = require('../middleware/errorHandler');

/** Treat an empty query value (e.g. "?window=") as "not provided". */
const optional = (value) => (value === '' ? undefined : value);

/**
 * Create the /api/trending router.
 * @param {Object} [client=tmdb] - tmdbClient (or a compatible object). Tests pass their own client.
 * @returns {import('express').Router}
 */
function createTrendingRouter(client = tmdb) {
  const router = express.Router();

  /**
   * GET /api/trending
   * Movies trending on TMDb today or this week.
   *
   * @param {'day'|'week'} [req.query.window='week'] - Trending period
   * @param {number} [req.query.page=1] - Page number, 1-500
   * @param {string} [req.query.language='en-US'] - Language of the results
   *
   * @example
   * GET /api/trending?window=day
   */
  router.get('/', async (req, res, next) => {
    try {
      const timeWindow = optional(req.query.window) ?? 'week';
      if (timeWindow !== 'day' && timeWindow !== 'week') {
        throw new HttpError(400, 'window must be "day" or "week"');
      }

      const data = await client.getTrendingMovies({
        timeWindow,
        page: optional(req.query.page),
        language: optional(req.query.language),
      });

      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = createTrendingRouter();
module.exports.createTrendingRouter = createTrendingRouter;
