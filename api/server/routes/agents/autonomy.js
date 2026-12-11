const express = require('express');
const { isAbsolute, join } = require('node:path');
const { logger } = require('@librechat/data-schemas');
const { requireJwtAuth, checkBan } = require('~/server/middleware');
const { checkBudget } = require('~/server/services/Highlander/guardFinance');

const router = express.Router();
router.use('/engineering', require('./engineeringQueue').router);
const directory = process.env.HIGHLANDER_AUTONOMY_CHAT_DIRECTORY;
const users = new Set(
  (process.env.HIGHLANDER_AUTONOMY_CHAT_USERS || '').split(',').map((id) => id.trim()).filter(Boolean),
);
const enabled =
  process.env.HIGHLANDER_AUTONOMY_CHAT_ENABLED === 'true' &&
  Number(process.versions.node.split('.')[0]) >= 24 &&
  process.platform === 'linux' &&
  !!directory &&
  isAbsolute(directory) &&
  users.size > 0;

function canUseAutonomy(user) {
  return enabled && users.has(String(user?.id ?? user?._id ?? ''));
}

if (enabled) {
  const source = '../../../../packages/api/src/highlander/autonomy';
  const { createAutonomyChat } = require(source + '/chat.mts');
  const { createJobMemory } = require(source + '/memory.mts');
  const web = require(source + '/web.mts');
  const { createProjectBuilder } = require(source + '/project.mts');
  const { acquireLocalScheduler } = require(source + '/lease.mts');
  const jobsDirectory = join(directory, 'chat-jobs');
  const { createJobArchiver } = require(source + '/builderService.mts');
  const { createPublicationStore } = require(source + '/builderPublish.mts');
  const publications = createPublicationStore(join(directory, 'builder'));
  const limit = (name) => { const n = Number(process.env[name]); return Number.isSafeInteger(n) && n > 0 ? n : undefined; };
  const zero = { cap: 0, spent: 0, reserved: 0 };
  const scopes = { userDay: zero, userMonth: zero, platformDay: zero, platformMonth: zero };
  const service = createAutonomyChat({
    memory: createJobMemory(jobsDirectory),
    web,
    projectBuilder: createProjectBuilder(),
    dynamic: process.env.HIGHLANDER_AUTONOMY_DYNAMIC_BUILDER === 'true',
    authorize: (principal) => users.has(principal.user),
    checkBudget: () => checkBudget({ quote: 0, scopes }).allowed,
    reportError: () => logger.error('[highlander/autonomy] scheduler failed'),
    limits: {
      perUser: limit('HIGHLANDER_AUTONOMY_MAX_JOBS_PER_USER'),
      perUserDaily: limit('HIGHLANDER_AUTONOMY_MAX_JOBS_PER_DAY'),
      global: limit('HIGHLANDER_AUTONOMY_MAX_JOBS_GLOBAL'),
    },
    archive: createJobArchiver(jobsDirectory),
    isProtected: async (id) => (await publications.protectedJobs()).has(id),
  });
  const ready = acquireLocalScheduler(jobsDirectory).then((release) => {
    service.recover();
    return release;
  }, () => {
    logger.error('[highlander/autonomy] scheduler unavailable');
    return false;
  });

  router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    // Cross-origin forms cannot set a bearer header. The existing JWT middleware verifies it.
    if (!/^Bearer \S+$/i.test(req.get('Authorization') ?? '') || req.get('Sec-Fetch-Site') === 'cross-site') {
      return res.sendStatus(401);
    }
    return next();
  });
  router.use(requireJwtAuth, checkBan, (req, res, next) => {
    return canUseAutonomy(req.user) ? next() : res.sendStatus(404);
  });

  const principal = (req) => ({
    user: String(req.user.id ?? req.user._id),
    tenant: req.user.tenantId == null ? null : String(req.user.tenantId),
  });
  const route = (handler) => async (req, res) => {
    try {
      if (!(await ready)) return res.sendStatus(503);
      await handler(req, res, principal(req));
    } catch {
      logger.error('[highlander/autonomy] request failed');
      res.sendStatus(503);
    }
  };

  router.post('/', route(async (req, res, owner) => {
    if (!req.is('application/json')) return res.sendStatus(415);
    const { scope, instruction, id, parentId, mode } = req.body ?? {};
    const result = await service.start(owner, scope, instruction, id, parentId, mode);
    return res.status(result.status).json('job' in result ? { job: result.job } : {});
  }));
  router.get('/', route(async (req, res, owner) => {
    res.json({ job: await service.latest(owner, req.query.scope) });
  }));
  router.get('/:id', route(async (req, res, owner) => {
    const result = await service.get(owner, req.params.id, 'status');
    res.status(result.status).json('job' in result ? { job: result.job } : {});
  }));
  router.post('/:id/cancel', route(async (req, res, owner) => {
    if (!req.is('application/json')) return res.sendStatus(415);
    const result = await service.get(owner, req.params.id, 'cancel');
    return res.status(result.status).json('job' in result ? { job: result.job } : {});
  }));
  router.get('/:id/versions', route(async (req, res, owner) => {
    const result = await service.get(owner, req.params.id, 'versions');
    return res.status(result.status).json('versions' in result ? { versions: result.versions } : {});
  }));
  router.get('/:id/files', route(async (req, res, owner) => {
    const result = await service.get(owner, req.params.id, 'files');
    return res.status(result.status).json('files' in result ? { files: result.files } : {});
  }));
  router.get('/:id/artifact', route(async (req, res, owner) => {
    const result = await service.get(owner, req.params.id, 'artifact');
    if (!('html' in result)) return res.sendStatus(result.status);
    if (req.query.download === '1') {
      res.set('Content-Security-Policy', "sandbox; default-src 'none'");
      res.attachment('highlander-app.html');
      return res.type('application/octet-stream').send(result.html);
    }
    return res.json({ html: result.html });
  }));
}

router.use((_req, res) => res.sendStatus(404));
module.exports = { router, canUseAutonomy };
