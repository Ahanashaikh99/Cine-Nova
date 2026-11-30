'use strict';
const express = require('express');
const { authService, AuthError } = require('../services/authService');
const { requireAuth, noStore, privateErrorHandler } = require('../middleware/auth');
const { createCommunityService } = require('../services/communityService');

function parseTitle(mediaType, tmdbId) {
  if (!['movie', 'tv'].includes(mediaType)) throw new AuthError(400, 'INVALID_ARGUMENT', 'mediaType must be movie or tv');
  const id = Number(tmdbId);
  if (!/^\d+$/.test(String(tmdbId)) || !Number.isSafeInteger(id) || id < 1) throw new AuthError(400, 'INVALID_ARGUMENT', 'tmdbId must be a positive number');
  return id;
}

/**
 * Discussions and watch-together plans, mounted at /api/community.
 * Reads are public; the viewer's own posts and plans are marked when they send a valid sign-in.
 */
function createCommunityRouter({ auth = authService, service = createCommunityService() } = {}) {
  const router = express.Router();
  const member = requireAuth(auth);

  async function viewer(req) {
    const match = /^Bearer ([^\s]+)$/i.exec(req.get('Authorization') || '');
    if (!match) return null;
    try { return await auth.verify(match[1]); } catch { return null; }
  }

  router.use(noStore);

  router.get('/:mediaType/:tmdbId/posts', async (req, res, next) => {
    try {
      const id = parseTitle(req.params.mediaType, req.params.tmdbId);
      const user = await viewer(req);
      res.json({ posts: await service.listPosts(req.params.mediaType, id, user?.uid) });
    } catch (error) { next(error); }
  });

  router.post('/:mediaType/:tmdbId/posts', member, async (req, res, next) => {
    try {
      const id = parseTitle(req.params.mediaType, req.params.tmdbId);
      res.status(201).json({ post: await service.addPost(req.user, req.params.mediaType, id, req.body) });
    } catch (error) { next(error); }
  });

  router.delete('/posts/:postId', member, async (req, res, next) => {
    try { await service.deletePost(req.user, req.params.postId); res.status(204).end(); } catch (error) { next(error); }
  });

  router.post('/posts/:postId/report', member, async (req, res, next) => {
    try { await service.reportPost(req.user, req.params.postId); res.status(204).end(); } catch (error) { next(error); }
  });

  router.get('/:mediaType/:tmdbId/plans', async (req, res, next) => {
    try {
      const id = parseTitle(req.params.mediaType, req.params.tmdbId);
      const user = await viewer(req);
      res.json({ plans: await service.listPlans(req.params.mediaType, id, user?.uid) });
    } catch (error) { next(error); }
  });

  router.post('/:mediaType/:tmdbId/plans', member, async (req, res, next) => {
    try {
      const id = parseTitle(req.params.mediaType, req.params.tmdbId);
      res.status(201).json({ plan: await service.createPlan(req.user, req.params.mediaType, id, req.body) });
    } catch (error) { next(error); }
  });

  router.post('/plans/:planId/join', member, async (req, res, next) => {
    try { res.json({ plan: await service.joinPlan(req.user, req.params.planId) }); } catch (error) { next(error); }
  });

  router.post('/plans/:planId/leave', member, async (req, res, next) => {
    try { res.json({ plan: await service.leavePlan(req.user, req.params.planId) }); } catch (error) { next(error); }
  });

  router.delete('/plans/:planId', member, async (req, res, next) => {
    try { await service.cancelPlan(req.user, req.params.planId); res.status(204).end(); } catch (error) { next(error); }
  });

  router.use(privateErrorHandler);
  return router;
}

module.exports = { createCommunityRouter };
