const express = require('express');
const { SystemCapabilities } = require('@librechat/data-schemas');
const { requireJwtAuth } = require('~/server/middleware');
const { requireCapability } = require('~/server/middleware/roles/capabilities');
const { monitor } = require('~/server/services/Highlander/securityRuntime');
const { providerCostMonitor } = require('~/server/services/Highlander/providerCostRuntime');
const { usageMonitor } = require('~/server/services/Highlander/usageRuntime');
const { isSecurityOperator } = require('~/server/services/Highlander/securityMonitor');

const router = express.Router();
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  return next();
});
router.use(requireJwtAuth, requireCapability(SystemCapabilities.ACCESS_ADMIN), (req, res, next) => {
  if (!isSecurityOperator(req.user, process.env.HIGHLANDER_SECURITY_OPERATOR_IDS)) {
    return res.sendStatus(403);
  }
  return next();
});
router.get('/', (_req, res) => {
  if (process.env.HIGHLANDER_SECURITY_MONITOR !== 'true') return res.sendStatus(404);
  return res.json(monitor.snapshot());
});
router.get('/usage', (_req, res) => {
  if (process.env.HIGHLANDER_USAGE_MONITOR !== 'true') return res.sendStatus(404);
  return res.json(usageMonitor.snapshot());
});
router.get('/provider-costs', (_req, res) => {
  if (process.env.HIGHLANDER_PROVIDER_COST_MONITOR !== 'true') return res.sendStatus(404);
  return res.json(providerCostMonitor.snapshot());
});
router.get('/studio', async (_req, res) => {
  const { readStudioReport } = require('~/server/services/Highlander/studioBridge');
  const result = await readStudioReport();
  if (result.state !== 'ok') return res.sendStatus(503);
  return res.json(result.value);
});
module.exports = router;
