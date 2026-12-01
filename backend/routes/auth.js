'use strict';
const express = require('express');
const { authService } = require('../services/authService');
const { browserAuthConfig } = require('../config/firebaseWeb');
const { requireAuth, noStore, fields, privateErrorHandler, authRateLimit } = require('../middleware/auth');

function createAuthRouter(auth = authService, limiter = authRateLimit(), getBrowserConfig = browserAuthConfig) {
  const router = express.Router();
  router.use(noStore);
  router.get('/config', (_req, res) => res.json(getBrowserConfig()));
  router.post('/password-reset', limiter, async (req, res) => {
    fields(req.body, ['email']);
    res.status(202).json(await auth.resetPassword(req.body));
  });
  for (const action of ['signup', 'login', 'refresh']) {
    router.post(`/${action}`, limiter, async (req, res) => {
      fields(req.body, action === 'refresh' ? ['refreshToken'] : ['email', 'password']);
      res.status(action === 'signup' ? 201 : 200).json(await auth[action](req.body));
    });
  }
  router.get('/me', requireAuth(auth), async (req, res) => res.json(await auth.me(req.user.uid)));
  router.post('/logout', requireAuth(auth), async (req, res) => res.json(await auth.logout(req.user.uid)));
  router.use(privateErrorHandler);
  return router;
}
module.exports = { createAuthRouter };
