/**
 * HIGHLANDER CORE: deterministic, opt-in supervisor for initial chat requests.
 * Existing conversations, explicitly selected modes and tools keep their route.
 * No external classification call, credentials, DB writes or additional tools.
 */
const FAST = 'highlander-fast';
const PRO = 'highlander-pro';
const VISUAL = 'highlander-general';

const ROUTES = Object.freeze({
  [FAST]: Object.freeze({ endpoint: 'groq', model: 'openai/gpt-oss-20b' }),
  [PRO]: Object.freeze({ endpoint: 'groq', model: 'openai/gpt-oss-120b' }),
  [VISUAL]: Object.freeze({ endpoint: 'HIGHLANDER', model: 'openrouter/free' }),
});

function configuredRoute(config, name) {
  const target = ROUTES[name];
  const preset = config?.modelSpecs?.list?.find((item) => item.name === name)?.preset;
  if (preset?.endpoint !== target.endpoint || preset?.model !== target.model) {
    return null;
  }
  return { spec: name, endpoint: target.endpoint, model: target.model };
}

function chooseHighlanderRoute(body, config, env = process.env) {
  if (
    env.HIGHLANDER_CORE_ENABLED !== 'true' ||
    !body ||
    body.spec !== FAST ||
    body.endpoint !== ROUTES[FAST].endpoint ||
    (body.model != null && body.model !== ROUTES[FAST].model) ||
    (body.conversationId != null && body.conversationId !== 'new') ||
    body.isRegenerate ||
    body.isContinued ||
    body.editedContent != null ||
    body.addedConvo != null ||
    body.overrideParentMessageId != null ||
    body.ephemeralAgent?.execute_code ||
    body.ephemeralAgent?.file_search ||
    body.ephemeralAgent?.web_search ||
    body.ephemeralAgent?.skills ||
    body.ephemeralAgent?.artifacts ||
    body.ephemeralAgent?.mcp?.length ||
    !configuredRoute(config, FAST)
  ) {
    return null;
  }

  // The existing file authorization and editing pipeline remains responsible
  // for validating actual attachments and user ownership.
  if (body.files != null) {
    if (
      !Array.isArray(body.files) ||
      body.files.some((file) => typeof file?.type !== 'string' || !file.type)
    ) {
      return null;
    }
    if (body.files.some((file) => file.type.toLowerCase().startsWith('image/'))) {
      return configuredRoute(config, VISUAL);
    }
    // PDFs, documents and other files use the established processing path.
    if (body.files.length > 0) return null;
  }

  if (typeof body.text !== 'string') return null;
  const text = body.text.slice(0, 12000).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const advanced = /\b(razonamiento complejo|analisis exhaustivo|auditoria de codigo|audita el codigo|depura el codigo|arquitectura de software|arquitectura del sistema|demostracion matematica|razona paso a paso|complex reasoning|code audit|debug the code|software architecture|mathematical proof)\b/u;
  return advanced.test(text) ? configuredRoute(config, PRO) : null;
}

module.exports = { chooseHighlanderRoute };
