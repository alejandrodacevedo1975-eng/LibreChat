/**
 * Opt-in HIGHLANDER supervisor. Selects one existing model, not additional LLM calls.
 * The caller must supply owner-scoped history for saved conversations.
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
  if (!target || preset?.endpoint !== target.endpoint || preset?.model !== target.model) {
    return null;
  }
  return { spec: name, endpoint: target.endpoint, model: target.model };
}

function isNew(body) {
  return body.conversationId == null || body.conversationId === 'new';
}

function canRoute(body, config, env = process.env) {
  if (env.HIGHLANDER_CORE_ENABLED !== 'true' || !body) return false;
  const route = Object.hasOwn(ROUTES, body.spec) && configuredRoute(config, body.spec);
  if (!route || body.endpoint !== route.endpoint ||
      (body.model != null && body.model !== route.model)) return false;
  if (
    body.isRegenerate || body.isContinued || body.isEdited ||
    body.editedContent != null || body.addedConvo != null ||
    body.overrideParentMessageId != null || body.overrideConvoId != null ||
    body.overrideUserMessageId != null || body.isTemporary ||
    body.ephemeralAgent?.execute_code || body.ephemeralAgent?.file_search ||
    body.ephemeralAgent?.web_search || body.ephemeralAgent?.skills ||
    body.ephemeralAgent?.artifacts || body.ephemeralAgent?.mcp?.length
  ) return false;
  if (body.files != null && (
    !Array.isArray(body.files) ||
    body.files.some((file) => typeof file?.type !== 'string' || !file.type)
  )) return false;
  // Preserve explicit non-default selections on a new chat.
  return !isNew(body) || body.spec === FAST;
}

function needsOwnedHistory(body, config, env = process.env) {
  return canRoute(body, config, env) && !isNew(body);
}

function hasNonTextHistory(messages) {
  return messages.some((message) =>
    (Array.isArray(message.files) && message.files.length > 0) ||
    (Array.isArray(message.content) && message.content.some(
      (part) => !part || !['text', 'think', 'thinking'].includes(part.type),
    )),
  );
}

function chooseHighlanderRoute(body, config, env = process.env, ownedHistory) {
  if (!canRoute(body, config, env)) return null;
  if (!isNew(body)) {
    if (!Array.isArray(ownedHistory) || ownedHistory.length === 0) return null;
    // Keep multimedia and tool context on the original provider.
    // The current image editor uses the original attachment authorization.
    if (body.spec === VISUAL || hasNonTextHistory(ownedHistory)) return null;
  }

  const files = body.files ?? [];
  if (files.some((file) => file.type.toLowerCase().startsWith('image/'))) {
    return configuredRoute(config, VISUAL);
  }
  // Do not change the established PDF and document processing pipeline.
  if (files.length > 0 || typeof body.text !== 'string') return null;

  const text = body.text.slice(0, 12000).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const advanced = /\b(razonamiento complejo|analisis exhaustivo|auditoria de codigo|audita el codigo|depura el codigo|arquitectura de software|arquitectura del sistema|demostracion matematica|razona paso a paso|complex reasoning|code audit|debug the code|software architecture|mathematical proof)\b/u;
  // Keep explicit or previously selected Pro for ordinary follow-ups.
  if (!advanced.test(text) || body.spec === PRO) return null;
  return configuredRoute(config, PRO);
}

module.exports = { chooseHighlanderRoute, needsOwnedHistory };
