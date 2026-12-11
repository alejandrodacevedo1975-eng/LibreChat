const express = require('express');
const { isAbsolute } = require('node:path');
const { logger } = require('@librechat/data-schemas');
const { requireJwtAuth, checkBan } = require('~/server/middleware');
const demoImage = require('~/server/services/Highlander/demoImage');
const demoVideo = require('~/server/services/Highlander/demoVideo');

/**
 * HIGHLANDER STUDIO (entrada nativa /studio). Montar en /api/highlander/studio.
 * Apagado por defecto: requiere HIGHLANDER_STUDIO_ENABLED=true, lista de usuarios y créditos diarios > 0.
 * Imagen y video reutilizan demoImage/demoVideo (lista HIGHLANDER_DEMO_USER_IDS y tope global de por vida).
 * Historias/novelas/guiones usan el modelo de texto económico configurado (HIGHLANDER_STUDIO_TEXT_MODEL).
 */
const router = express.Router();
const env = process.env;
const users = new Set((env.HIGHLANDER_STUDIO_USER_IDS || '').split(',').map((id) => id.trim()).filter(Boolean));
const enabled = env.HIGHLANDER_STUDIO_ENABLED === 'true' &&
  Number(process.versions.node.split('.')[0]) >= 24 && users.size > 0 &&
  typeof env.RAILWAY_VOLUME_MOUNT_PATH === 'string' && isAbsolute(env.RAILWAY_VOLUME_MOUNT_PATH);

router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  res.set('X-Content-Type-Options', 'nosniff');
  return next();
});

if (!enabled) {
  // The client shows «STUDIO no está activado» for this answer. No generation code is reachable.
  router.get('/status', requireJwtAuth, checkBan, (_req, res) => res.json({ enabled: false }));
} else {
  const source = '../../../packages/api/src/highlander/autonomy';
  const { createStudioQuota, parseCredits } = require(source + '/studioQuota.mts');
  const { createOpenAICompatibleTextProvider } = require(source + '/studioText.mts');
  const { createStudioService } = require(source + '/studioService.mts');

  let textProvider = null;
  if (env.HIGHLANDER_STUDIO_TEXT_ENABLED === 'true' && env.HIGHLANDER_STUDIO_TEXT_MODEL && env.GROQ_API_KEY) {
    try {
      textProvider = createOpenAICompatibleTextProvider({
        baseUrl: env.HIGHLANDER_STUDIO_TEXT_BASE_URL || 'https://api.groq.com/openai/v1',
        apiKey: env.GROQ_API_KEY,
        model: env.HIGHLANDER_STUDIO_TEXT_MODEL,
      });
    } catch {
      logger.error('[highlander/studio] text provider misconfigured');
    }
  }
  const service = createStudioService({
    enabled: true,
    textEnabled: env.HIGHLANDER_STUDIO_TEXT_ENABLED === 'true',
    users,
    quota: createStudioQuota({
      root: env.RAILWAY_VOLUME_MOUNT_PATH,
      dailyCredits: parseCredits(env.HIGHLANDER_STUDIO_DAILY_CREDITS),
      globalDailyCredits: parseCredits(env.HIGHLANDER_STUDIO_GLOBAL_DAILY_CREDITS, 20000),
    }),
    textProvider,
    image: {
      available: (req) => demoImage.isStudioImageAvailable(req),
      admit: (req, prompt) => demoImage.admitStudio(req, prompt),
      generate: ({ req, prompt, signal }) => demoImage.generateDemoImage({ req, prompt, signal }),
    },
    video: {
      available: (req) => demoVideo.isStudioVideoAvailable(req),
      admit: (req, prompt) => demoVideo.admitStudio(req, prompt),
      submit: ({ req, prompt, signal }) => demoVideo.submitDemoVideo({ req, prompt, signal }),
      get: ({ req, id }) => demoVideo.getDemoVideo({ req, id }),
    },
    onUsage: ({ kind, credits, outcome }) => logger.info(`[highlander/studio] ${kind} credits=${credits} outcome=${outcome}`),
  });

  router.use(express.json({ limit: '16kb' }));
  router.use((req, res, next) => {
    if (!/^Bearer \S+$/i.test(req.get('Authorization') ?? '') || req.get('Sec-Fetch-Site') === 'cross-site') {
      return res.sendStatus(401);
    }
    return next();
  });
  router.use(requireJwtAuth, checkBan);

  // One generation per user at a time and a small global ceiling per process.
  const running = new Set();
  const generation = (handler) => async (req, res) => {
    const user = String(req.user?.id ?? req.user?._id ?? '');
    if (!req.is('application/json')) return res.sendStatus(415);
    if (running.has(user) || running.size >= 4) return res.status(429).json({ error: 'ocupado' });
    running.add(user);
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const result = await handler(req, controller.signal);
      const { status, ...body } = result;
      return res.status(status).json(body);
    } catch {
      logger.error('[highlander/studio] request failed');
      return res.status(503).json({ error: 'servicio_no_disponible' });
    } finally {
      running.delete(user);
    }
  };

  router.get('/status', async (req, res) => {
    try {
      res.json(await service.status(req));
    } catch {
      res.status(503).json({ enabled: false });
    }
  });
  router.post('/image', generation((req, signal) => service.generateImage(req, req.body?.prompt, signal)));
  router.post('/video', generation((req, signal) => service.generateVideo(req, req.body?.prompt, signal)));
  router.post('/text', generation((req, signal) => service.generateText(req, req.body, signal)));

  const reads = new Set();
  router.get('/video/:id', async (req, res) => {
    const id = req.params.id;
    if (reads.has(id) || reads.size >= 3) return res.status(429).json({ state: 'ocupado' });
    reads.add(id);
    try {
      const result = await service.videoStatus(req, id);
      if (result.status === 404) return res.sendStatus(404);
      if ('mp4' in result) return res.type('video/mp4').send(result.mp4);
      return res.json({ state: result.state });
    } catch {
      return res.status(502).json({ state: 'no_disponible' });
    } finally {
      reads.delete(id);
    }
  });
}

router.use((_req, res) => res.sendStatus(404));
module.exports = { router, studioEnabled: enabled };
