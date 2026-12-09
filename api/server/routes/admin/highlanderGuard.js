const express = require('express');
const { lstat } = require('node:fs/promises');
const { isAbsolute } = require('node:path');
const { SystemCapabilities } = require('@librechat/data-schemas');
const { requireJwtAuth, checkBan } = require('~/server/middleware');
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
const commandEnabled = process.env.HIGHLANDER_COMMAND_ENABLED === 'true';
const commandPath = process.env.HIGHLANDER_COMMAND_DIRECTORY;
const commandOwner = process.env.HIGHLANDER_COMMAND_OWNER_ID;
const commandTenant = process.env.HIGHLANDER_COMMAND_TENANT_ID || null;
const commandReady = commandEnabled && commandPath && isAbsolute(commandPath) && commandOwner &&
  Number(process.versions.node.split('.')[0]) >= 24;
function canUseHighlanderCommand(user) {
  return !!commandReady && String(user?.id ?? user?._id ?? '') === commandOwner &&
    (user?.tenantId == null ? null : String(user.tenantId)) === commandTenant;
}
if (commandReady) {
  const { commandRole, commandStore, dailyReport, domains } =
    require('../../../../packages/api/src/highlander/command/control.mts');
  const command = commandStore(commandPath);
  const sameScope = process.env.HIGHLANDER_ENGINEERING_QUEUE_OWNER === commandOwner &&
    (process.env.HIGHLANDER_ENGINEERING_QUEUE_TENANT || null) === commandTenant;
  const bearer = (req, res, next) => {
    if (!/^Bearer \S+$/i.test(req.get('Authorization') ?? '') || req.get('Sec-Fetch-Site') === 'cross-site') {
      return res.sendStatus(401);
    }
    return next();
  };
  const commandRoute = (handler) => [bearer, requireJwtAuth, checkBan, async (req, res) => {
    const id = String(req.user?.id ?? req.user?._id ?? '');
    const tenant = req.user?.tenantId == null ? null : String(req.user.tenantId);
    const role = commandRole(id, commandOwner, process.env.HIGHLANDER_COMMAND_SUPERVISOR_IDS ?? '',
      process.env.HIGHLANDER_COMMAND_AGENT_IDS ?? '');
    if (tenant !== commandTenant || !role) return res.sendStatus(403);
    try {
      return await handler(req, res, id, role);
    } catch (error) {
      const status = {
        command_invalid: 400, command_denied: 403, command_budget_denied: 403,
        command_inbox_full: 409, command_store_full: 409, autonomy_scheduler_locked: 409,
      };
      return res.sendStatus(Object.hasOwn(status, error.message) ? status[error.message] : 503);
    }
  }];
  router.get('/command', ...commandRoute(async (_req, res, id, role) => {
    const state = await command.view(id, role);
    const { readWorkerStates } = require('../agents/engineeringQueue');
    return res.json({ ...state, domains, budgetMicroUsd: 0,
      workers: sameScope && readWorkerStates ? await readWorkerStates() : null });
  }));
  const ownerRoute = (handler) => commandRoute(async (req, res, id, role) => {
    if (role !== 'owner' || await command.revoked(id)) return res.sendStatus(403);
    return handler(req, res, { user: id, tenant: commandTenant });
  });
  router.post('/command/interpret', ...ownerRoute(async (req, res) => {
    if (!req.is('application/json')) return res.sendStatus(415);
    const { interpretCommand } = require('../../../../packages/api/src/highlander/command/conversation.mts');
    return res.json(interpretCommand(req.body?.instruction));
  }));
  router.get('/command/missions', ...ownerRoute(async (_req, res, person) => {
    const { commandMissions } = require('../agents/engineeringQueue');
    return res.json({ missions: sameScope && commandMissions ? await commandMissions.list(person) : null });
  }));
  router.post('/command/missions', ...ownerRoute(async (req, res, person) => {
    if (!req.is('application/json')) return res.sendStatus(415);
    const { commandMissions } = require('../agents/engineeringQueue');
    if (!sameScope || !commandMissions || await command.paused()) return res.sendStatus(503);
    const { id, instruction, agents } = req.body ?? {};
    const result = await commandMissions.submit(person, id, instruction, agents);
    return res.status(result.status).json({ id: result.ticket?.id });
  }));
  router.post('/command/missions/:id/cancel', ...ownerRoute(async (req, res, person) => {
    if (!req.is('application/json')) return res.sendStatus(415);
    const { commandMissions } = require('../agents/engineeringQueue');
    if (!sameScope || !commandMissions) return res.sendStatus(503);
    return res.sendStatus(await commandMissions.cancel(person, req.params.id) ? 202 : 404);
  }));
  router.get('/command/reports/:day', ...commandRoute(async (req, res, id, role) => {
    if (role !== 'owner' || await command.revoked(id)) return res.sendStatus(403);
    const queuePath = process.env.HIGHLANDER_ENGINEERING_QUEUE_DIRECTORY;
    const sameOwner = process.env.HIGHLANDER_ENGINEERING_QUEUE_OWNER === id &&
      (process.env.HIGHLANDER_ENGINEERING_QUEUE_TENANT || null) === commandTenant;
    const { createJobMemory } = require('../../../../packages/api/src/highlander/autonomy/memory.mts');
    const enabled = process.env.HIGHLANDER_ENGINEERING_QUEUE_ENABLED === 'true';
    const tickets = enabled && sameOwner && queuePath && isAbsolute(queuePath)
      ? (await createJobMemory(queuePath).list()).filter((job) =>
        job.owner?.user === id && job.owner?.tenant === commandTenant)
      : undefined;
    const report = dailyReport(req.params.day, tickets);
    const operator = isSecurityOperator(req.user, process.env.HIGHLANDER_SECURITY_OPERATOR_IDS);
    const usage = operator && process.env.HIGHLANDER_USAGE_MONITOR === 'true' ? usageMonitor.snapshot() : null;
    const costs = operator && process.env.HIGHLANDER_PROVIDER_COST_MONITOR === 'true'
      ? providerCostMonitor.snapshot() : null;
    const security = operator && process.env.HIGHLANDER_SECURITY_MONITOR === 'true' ? monitor.snapshot() : null;
    return res.json({ ...report, observations: {
      usage: usage?.dayUtc === report.day ? {
        scope: 'process', durable: false, coverage: usage.coverage,
        providers: usage.providerUsage, observedUsers: usage.rows.length,
        missingEntries: usage.missingEntries, droppedObservations: usage.droppedObservations,
      } : null,
      providerCosts: costs?.dayUtc === report.day ? costs : null,
      securityWindow: security?.windowStart?.slice(0, 10) === report.day ? security : null,
    } });
  }));
  router.post('/command', ...commandRoute(async (req, res, id, role) => {
    if (!req.is('application/json')) return res.sendStatus(415);
    return res.json(await command.mutate(id, role, req.body));
  }));
}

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
router.get('/engineering', async (_req, res) => {
  if (process.env.HIGHLANDER_ENGINEERING_MONITOR_ENABLED !== 'true') return res.sendStatus(404);
  const directory = process.env.HIGHLANDER_ENGINEERING_REPORT_DIRECTORY;
  if (!directory || !isAbsolute(directory) || Number(process.versions.node.split('.')[0]) < 24) {
    return res.sendStatus(503);
  }
  try {
    if (!(await lstat(directory)).isDirectory()) return res.sendStatus(503);
    const { createJobMemory } = require('../../../../packages/api/src/highlander/autonomy/memory.mts');
    const { summarizeEngineering } = require('../../../../packages/api/src/highlander/engineering/report.mts');
    const { readEngineeringQueue, readWorkerStates } = require('../agents/engineeringQueue');
    return res.json({
      jobs: summarizeEngineering(await createJobMemory(directory).list()),
      queue: readEngineeringQueue ? await readEngineeringQueue() : [],
      workers: readWorkerStates ? await readWorkerStates() : [],
    });
  } catch {
    return res.sendStatus(503);
  }
});
module.exports = router;
module.exports.canUseHighlanderCommand = canUseHighlanderCommand;
