const express = require('express');
const { isAbsolute, join } = require('node:path');
const { logger } = require('@librechat/data-schemas');
const { requireJwtAuth, checkBan } = require('~/server/middleware');

/**
 * HIGHLANDER BUILDER: catálogo por proyecto, vista previa con catálogo y publicación.
 *  - router        → montar en /api/highlander/builder (autenticado, misma lista de usuarios que /build)
 *  - publicRouter  → montar en /p (solo lectura, páginas publicadas)
 * La publicación solo existe con HIGHLANDER_BUILDER_PUBLISH_ENABLED=true (por defecto apagada).
 */
const router = express.Router();
const publicRouter = express.Router();
const directory = process.env.HIGHLANDER_AUTONOMY_CHAT_DIRECTORY;
const users = new Set(
  (process.env.HIGHLANDER_AUTONOMY_CHAT_USERS || '').split(',').map((id) => id.trim()).filter(Boolean),
);
const enabled =
  process.env.HIGHLANDER_AUTONOMY_CHAT_ENABLED === 'true' &&
  process.env.HIGHLANDER_AUTONOMY_DYNAMIC_BUILDER === 'true' &&
  Number(process.versions.node.split('.')[0]) >= 24 &&
  process.platform === 'linux' &&
  !!directory &&
  isAbsolute(directory) &&
  users.size > 0;
const publishEnabled = enabled && process.env.HIGHLANDER_BUILDER_PUBLISH_ENABLED === 'true';
const positive = (value, fallback) => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : fallback;
};

if (enabled) {
  const source = '../../../packages/api/src/highlander/autonomy';
  const { createJobMemory } = require(source + '/memory.mts');
  const { createBuilderService } = require(source + '/builderService.mts');
  const { publicHeaders } = require(source + '/builderPublish.mts');
  const service = createBuilderService({
    directory,
    // Read-only use of the chat job checkpoints (atomic rename writes by the scheduler).
    memory: createJobMemory(join(directory, 'chat-jobs')),
    publishEnabled,
    publicationLimits: { maxPerUser: positive(process.env.HIGHLANDER_BUILDER_PUBLISH_MAX_PER_USER, 3) },
  });

  router.use(express.json({ limit: '256kb' }));
  router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    if (!/^Bearer \S+$/i.test(req.get('Authorization') ?? '') || req.get('Sec-Fetch-Site') === 'cross-site') {
      return res.sendStatus(401);
    }
    return next();
  });
  router.use(requireJwtAuth, checkBan, (req, res, next) =>
    users.has(String(req.user?.id ?? req.user?._id ?? '')) ? next() : res.sendStatus(404));

  const principal = (req) => ({
    user: String(req.user.id ?? req.user._id),
    tenant: req.user.tenantId == null ? null : String(req.user.tenantId),
  });
  const route = (handler) => async (req, res) => {
    try {
      await handler(req, res, principal(req));
    } catch {
      logger.error('[highlander/builder] request failed');
      res.sendStatus(503);
    }
  };
  const reply = (res, result, key) =>
    res.status(result.status).json(key in result ? { [key]: result[key] } : 'error' in result ? { error: result.error } : {});

  router.get('/config', route(async (_req, res) => res.json(service.config())));
  router.get('/publications', route(async (_req, res, owner) =>
    reply(res, await service.listPublications(owner), 'publications')));
  router.delete('/publications/:slug', route(async (req, res, owner) =>
    reply(res, await service.unpublish(owner, req.params.slug), 'publication')));
  router.get('/:jobId/catalog', route(async (req, res, owner) =>
    reply(res, await service.getCatalog(owner, req.params.jobId), 'catalog')));
  router.put('/:jobId/catalog', route(async (req, res, owner) => {
    if (!req.is('application/json')) return res.sendStatus(415);
    const { products, version } = req.body ?? {};
    return reply(res, await service.putCatalog(owner, req.params.jobId, products, version), 'catalog');
  }));
  router.get('/:jobId/preview', route(async (req, res, owner) =>
    reply(res, await service.preview(owner, req.params.jobId), 'html')));
  router.post('/:jobId/publish', route(async (req, res, owner) => {
    if (!req.is('application/json')) return res.sendStatus(415);
    return reply(res, await service.publish(owner, req.params.jobId, req.body?.slug), 'publication');
  }));

  if (publishEnabled) {
    // At most a few renders at once per process; pages are small and compiled deterministically.
    let rendering = 0;
    publicRouter.get('/:slug', async (req, res) => {
      if (rendering >= 8) return res.status(503).set('Retry-After', '2').end();
      rendering++;
      try {
        const html = await service.renderPublic(req.params.slug);
        if (!html) return res.status(404).type('text/plain').send('Página no encontrada');
        res.set(publicHeaders(html));
        return res.send(html);
      } catch {
        logger.error('[highlander/builder] public page failed');
        return res.sendStatus(503);
      } finally {
        rendering--;
      }
    });
  }
}

router.use((_req, res) => res.sendStatus(404));
publicRouter.use((_req, res) => res.status(404).type('text/plain').send('Página no encontrada'));
module.exports = { router, publicRouter, builderEnabled: enabled, builderPublishEnabled: publishEnabled };
