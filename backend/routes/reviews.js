'use strict';
const express = require('express');
const { authService } = require('../services/authService');
const { createReviewService } = require('../services/reviewService');
const { requireAuth, fields, noStore, privateErrorHandler } = require('../middleware/auth');

function createReviewsRouter({ auth = authService, reviews = createReviewService() } = {}) {
  const router = express.Router();
  router.use(noStore);
  const authenticated = requireAuth(auth);
  router.get('/mine', authenticated, async (req, res) => {
    res.json(await reviews.listMine(req.user.uid, fields(req.query, ['limit', 'cursor'])));
  });
  router.get('/:mediaType/:tmdbId/summary', async (req, res) => {
    fields(req.query, []);
    res.json(await reviews.summary(req.params.mediaType, req.params.tmdbId));
  });
  router.get('/:mediaType/:tmdbId/me', authenticated, async (req, res) => {
    fields(req.query, []);
    res.json(await reviews.getOwn(req.user.uid, req.params.mediaType, req.params.tmdbId));
  });
  router.put('/:mediaType/:tmdbId/me', authenticated, async (req, res) => {
    fields(req.query, []);
    const data = await reviews.save(req.user, req.params.mediaType, req.params.tmdbId, fields(req.body, ['rating', 'text']));
    res.status(data.created ? 201 : 200).json(data);
  });
  router.delete('/:mediaType/:tmdbId/me', authenticated, async (req, res) => {
    fields(req.query, []);
    fields(req.body ?? {}, []);
    await reviews.remove(req.user.uid, req.params.mediaType, req.params.tmdbId);
    res.status(204).end();
  });
  router.get('/:mediaType/:tmdbId', async (req, res) => {
    res.json(await reviews.listTitle(req.params.mediaType, req.params.tmdbId, fields(req.query, ['limit', 'cursor'])));
  });
  router.use(privateErrorHandler);
  return router;
}
module.exports = { createReviewsRouter };
