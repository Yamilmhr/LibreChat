const express = require('express');
const { SystemCapabilities } = require('@librechat/data-schemas');
const { createAdminAccounts, GenerationJobManager } = require('@librechat/api');
const { requireCapability } = require('~/server/middleware/roles/capabilities');
const configMiddleware = require('~/server/middleware/config/app');
const { requireJwtAuth, checkBan } = require('~/server/middleware');
const db = require('~/models');

// Thin wiring over packages/api/src/admin/accounts: approval, suspension and credits of accounts.
const router = express.Router();
router.use(
  requireJwtAuth,
  checkBan,
  configMiddleware,
  createAdminAccounts({
    db,
    generationJobs: GenerationJobManager,
    requireAdmin: requireCapability(SystemCapabilities.MANAGE_USERS),
  }),
);

module.exports = router;
