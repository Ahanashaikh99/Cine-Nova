'use strict';
const express = require('express');
const { authService } = require('../services/authService');
const { libraryService } = require('../services/libraryService');
const { createRecommendationService } = require('../services/recommendationService');
const { requireAuth, noStore, fields, privateErrorHandler } = require('../middleware/auth');

function createAccountRouter({ auth = authService, library = libraryService, recommendations = createRecommendationService({ library }) } = {}) {
  const router = express.Router();
  router.use(noStore, requireAuth(auth));
  router.get('/', (req, res) => {
    fields(req.query, []);
    res.json({ uid: req.user.uid, email: req.user.email ?? null, phoneNumber: req.user.phone_number ?? null });
  });
  router.get('/recommendations', async (req, res) => {
    fields(req.query, ['source', 'page', 'page_size', 'language']);
    res.json(await recommendations.recommend(req.user.uid, req.query));
  });
  for (const field of ['favorite', 'watchlist']) {
    for (const [path, type] of [['movies', 'movie'], ['tv', 'tv'], ['all', 'all']]) {
      router.get(`/${field}/${path}`, async (req, res) => {
        fields(req.query, ['page', 'language', 'sort_by']);
        res.json(await library.list(req.user.uid, field, type, { page: req.query.page, language: req.query.language, sortBy: req.query.sort_by }));
      });
    }
    router.post(`/${field}`, async (req, res) => {
      fields(req.query, []);
      fields(req.body, ['media_type', 'media_id', field, 'language']);
      res.json(await library.set(req.user.uid, field, req.body));
    });
  }
  router.use(privateErrorHandler);
  return router;
}
module.exports = { createAccountRouter };
