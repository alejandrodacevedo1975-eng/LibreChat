const express = require('express');
const { isAbsolute, join } = require('node:path');
const { requireJwtAuth, checkBan } = require('~/server/middleware');

const router = express.Router();
const directory = process.env.HIGHLANDER_ENGINEERING_QUEUE_DIRECTORY;
const owner = process.env.HIGHLANDER_ENGINEERING_QUEUE_OWNER;
const tenant = process.env.HIGHLANDER_ENGINEERING_QUEUE_TENANT || null;
const enabled = process.env.HIGHLANDER_ENGINEERING_QUEUE_ENABLED === 'true' &&
  !!directory && isAbsolute(directory) && !!owner && Number(process.versions.node.split('.')[0]) >= 24;

const principal = (user) => ({
  user: String(user?.id ?? user?._id ?? ''),
  tenant: user?.tenantId == null ? null : String(user.tenantId),
});
const canQueueEngineering = (user) => enabled && principal(user).user === owner && principal(user).tenant === tenant;
const summarize = (ticket) => ticket && ({
  id: ticket.id, status: ticket.status, createdAt: ticket.createdAt,
  diagnosis: typeof ticket.diagnosis === 'string' && /^[a-z_]{3,48}$/.test(ticket.diagnosis)
    ? ticket.diagnosis : undefined,
});
let readEngineeringQueue;
let readWorkerStates;
let commandMissions;

if (enabled) {
  const { createJobMemory } = require('../../../../packages/api/src/highlander/autonomy/memory.mts');
  const { acquireLocalScheduler } = require('../../../../packages/api/src/highlander/autonomy/lease.mts');
  const { commandMissionScope, createEngineeringQueue, missionAgents } = require('../../../../packages/api/src/highlander/engineering/queue.mts');
  const memory = createJobMemory(directory);
  const queue = createEngineeringQueue({
    directory, memory, acquireAdmission: () => acquireLocalScheduler(join(directory, '.admission')),
    authorize: (user) => user.user === owner && user.tenant === tenant,
  });
  const { summarizeMission } = require('../../../../packages/api/src/highlander/engineering/continuous.mts');
  const { summarizeWorkers } = require('../../../../packages/api/src/highlander/engineering/workerProfiles.mts');
  readWorkerStates = async (person = { user: owner, tenant }) => {
    if (person.user !== owner || person.tenant !== tenant) return null;
    const tickets = (await memory.list()).filter((ticket) =>
      ticket.owner?.user === person.user && ticket.owner?.tenant === person.tenant);
    return summarizeWorkers(tickets, missionAgents);
  };
  readEngineeringQueue = async () => (await memory.list()).slice(-128).map((ticket) => ({
    ...summarize(ticket),
    mission: summarizeMission(ticket),
  }));
  const owned = (ticket, person) => ticket.scope === commandMissionScope && ticket.mission &&
    ticket.owner.user === person.user && ticket.owner.tenant === person.tenant;
  commandMissions = {
    list: async (person) => (await memory.list()).filter((ticket) => owned(ticket, person))
      .sort((a, b) => b.createdAt - a.createdAt).map((ticket) => ({
        ...summarize(ticket), instruction: ticket.instruction, mission: summarizeMission(ticket),
      })),
    submit: (person, id, instruction, agents) => !Array.isArray(agents)
      ? { status: 400 } : queue.submit(person, id, commandMissionScope, instruction, agents),
    cancel: async (person, id) => {
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return false;
      const ticket = await memory.load(id);
      return !!ticket && owned(ticket, person) && queue.cancel(person, id);
    },
  };
  router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (!/^Bearer \S+$/i.test(req.get('Authorization') ?? '') || req.get('Sec-Fetch-Site') === 'cross-site') {
      return res.sendStatus(401);
    }
    return next();
  });
  router.use(requireJwtAuth, checkBan, (req, res, next) =>
    canQueueEngineering(req.user) ? next() : res.sendStatus(404));
  const route = (handler) => async (req, res) => {
    try { return await handler(req, res, principal(req.user)); }
    catch (error) { return res.sendStatus(error.message === 'autonomy_scheduler_locked' ? 409 : 503); }
  };
  router.get('/', route(async (req, res, person) =>
    res.json({ job: summarize(await queue.latest(person, req.query.scope)) })));
  router.post('/', route(async (req, res, person) => {
    if (!req.is('application/json')) return res.sendStatus(415);
    const { id, scope, instruction } = req.body ?? {};
    if (scope === commandMissionScope) return res.sendStatus(400);
    const result = await queue.submit(person, id, scope, instruction);
    return res.status(result.status).json({ job: summarize(result.ticket) });
  }));
  router.post('/:id/cancel', route(async (req, res, person) => {
    if (!req.is('application/json')) return res.sendStatus(415);
    return res.sendStatus(await queue.cancel(person, req.params.id) ? 202 : 404);
  }));
}

router.use((_req, res) => res.sendStatus(404));
module.exports = { router, canQueueEngineering, readEngineeringQueue, readWorkerStates, commandMissions };
