const express = require('express');
const {
  usageDeps,
  limiterCache,
  removePorts,
  createFollowUpsRouter,
  createFollowUpsService,
} = require('@librechat/api');
const { requireJwtAuth, checkBan } = require('~/server/middleware');
const configMiddleware = require('~/server/middleware/config/app');
const db = require('~/models');

const router = express.Router();

router.use(requireJwtAuth);
router.use(checkBan);
router.use(configMiddleware);
router.use(
  createFollowUpsRouter({
    generate: createFollowUpsService({
      getMessageTurn: db.getMessageTurn,
      db: { getUserKey: db.getUserKey, getUserKeyValues: db.getUserKeyValues },
      usage: usageDeps(db),
    }),
    limiter: { limiterCache, removePorts },
  }),
);

module.exports = router;
