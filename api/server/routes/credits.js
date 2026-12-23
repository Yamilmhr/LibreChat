const express = require('express');
const { logger, SystemCapabilities } = require('@librechat/data-schemas');
const { createCredits, limiterCache, removePorts } = require('@librechat/api');
const { requireCapability } = require('~/server/middleware/roles/capabilities');
const { requireJwtAuth, checkBan } = require('~/server/middleware');
const configMiddleware = require('~/server/middleware/config/app');
const { getAppConfig } = require('~/server/services/Config/app');
const db = require('~/models');

// Thin wiring over packages/api/src/credits: credit requests, admin review and card payments.
const credits = createCredits({
  db,
  env: process.env,
  logger,
  loadConfig: (tenantId) => getAppConfig({ tenantId }),
  requireAdmin: requireCapability(SystemCapabilities.MANAGE_USERS),
  limiter: { limiterCache, removePorts },
});

const router = express.Router();
router.use(requireJwtAuth, checkBan, configMiddleware, credits.router);

module.exports = { router, webhook: credits.webhook };
