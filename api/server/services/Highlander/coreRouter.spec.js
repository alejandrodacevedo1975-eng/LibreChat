const {
  chooseHighlanderRoute,
  needsOwnedHistory,
  chooseVisionFallback,
  needsVisionHistory,
} = require('./coreRouter');

const routes = [
  { name: 'highlander-fast', preset: { endpoint: 'groq', model: 'openai/gpt-oss-20b' } },
  { name: 'highlander-pro', preset: { endpoint: 'groq', model: 'openai/gpt-oss-120b' } },
  { name: 'highlander-general', preset: { endpoint: 'HIGHLANDER', model: 'openrouter/free' } },
];
const config = { modelSpecs: { list: routes } };
const env = { HIGHLANDER_CORE_ENABLED: 'true' };
const base = { endpoint: 'groq', spec: 'highlander-fast', model: 'openai/gpt-oss-20b', conversationId: 'new' };
const select = (body, cfg = config, flags = env) =>
  chooseHighlanderRoute({ ...base, ...body }, cfg, flags);

describe('HIGHLANDER CORE routing', () => {
  test('disabled by default', () => {
    expect(select({ text: 'Auditoría de código' }, config, {})).toBeNull();
  });
  test('ordinary chat keeps the fast route', () => {
    expect(select({ text: 'Hola, ¿cómo estás?' })).toBeNull();
  });
  test('complex reasoning selects Pro', () => {
    expect(select({ text: 'Haz una auditoría de código' })).toEqual({
      spec: 'highlander-pro', endpoint: 'groq', model: 'openai/gpt-oss-120b',
    });
  });
  test('photo selects the existing visual path before text rules', () => {
    expect(select({ text: 'Análisis exhaustivo', files: [{ type: 'image/jpeg' }] })).toEqual({
      spec: 'highlander-general', endpoint: 'HIGHLANDER', model: 'openrouter/free',
    });
  });
  test('PDF keeps existing file processing', () => {
    expect(select({ text: 'Análisis exhaustivo', files: [{ type: 'application/pdf' }] })).toBeNull();
  });
  test('malformed attachments do not change the route', () => {
    expect(select({ text: 'Auditoría de código', files: [{ file_id: 'id' }] })).toBeNull();
  });
  test.each([
    { conversationId: 'existing' }, { isRegenerate: true }, { isContinued: true },
    { editedContent: [] }, { addedConvo: {} }, { overrideParentMessageId: 'x' },
    { ephemeralAgent: { execute_code: true } }, { ephemeralAgent: { mcp: ['server'] } },
    { ephemeralAgent: { web_search: true } }, { ephemeralAgent: { file_search: true } },
    { spec: 'highlander-pro', model: 'openai/gpt-oss-120b' },
    { endpoint: 'agents' }, { model: 'unapproved' },
  ])('preserves existing mode, permissions or history: %j', (overrides) => {
    expect(select({ text: 'Auditoría de código', ...overrides })).toBeNull();
  });
  test('missing or changed configured target cannot be selected', () => {
    expect(select({ text: 'Auditoría de código' }, { modelSpecs: { list: [routes[0]] } })).toBeNull();
    expect(select({ files: [{ type: 'image/png' }] }, {
      modelSpecs: { list: [routes[0], { ...routes[2], preset: { endpoint: 'HIGHLANDER', model: 'unexpected' } }] },
    })).toBeNull();
  });
  test('router does not mutate the request', () => {
    const body = Object.freeze({ ...base, text: 'Auditoría de código' });
    chooseHighlanderRoute(body, config, env);
    expect(body.spec).toBe('highlander-fast');
  });
});

describe('HIGHLANDER CORE authenticated follow-ups', () => {
  const saved = { ...base, conversationId: 'existing', text: 'Auditoría de código' };
  const history = [{ content: [{ type: 'text' }] }];
  const selectSaved = (overrides, ownedHistory = history) =>
    chooseHighlanderRoute({ ...saved, ...overrides }, config, env, ownedHistory);

  test('requests history only for supported saved conversations', () => {
    expect(needsOwnedHistory(saved, config, env)).toBe(true);
    expect(needsOwnedHistory(base, config, env)).toBe(false);
    expect(needsOwnedHistory(saved, config, {})).toBe(false);
  });
  test('selects Pro on a text-only follow-up', () => {
    expect(selectSaved({})).toEqual({
      spec: 'highlander-pro', endpoint: 'groq', model: 'openai/gpt-oss-120b',
    });
  });
  test('routes a new photo in a text-only chat to the existing visual path', () => {
    expect(selectSaved({ files: [{ type: 'image/jpeg' }] })).toEqual({
      spec: 'highlander-general', endpoint: 'HIGHLANDER', model: 'openrouter/free',
    });
  });
  test.each([
    [[]], [null], [[{ files: [{ type: 'application/pdf' }] }]],
    [[{ content: [{ type: 'tool_call' }] }]],
    [[{ content: [{ type: 'image_url' }] }]],
  ])('retains original model with missing or complex history', (ownedHistory) => {
    expect(selectSaved({}, ownedHistory)).toBeNull();
  });
  test('retains visual model and previously selected Pro for normal follow-up', () => {
    expect(selectSaved({ spec: 'highlander-general', endpoint: 'HIGHLANDER', model: 'openrouter/free' })).toBeNull();
    expect(selectSaved({ spec: 'highlander-pro', model: 'openai/gpt-oss-120b', text: 'Hola' })).toBeNull();
  });
  test.each([
    { isTemporary: true }, { isEdited: true }, { overrideConvoId: 'x' },
    { overrideUserMessageId: 'x' }, { spec: 'constructor' },
  ])('retains original route for special or invalid requests', (overrides) => {
    expect(selectSaved(overrides)).toBeNull();
  });
});

describe('HIGHLANDER always-on vision fallback (CORE off)', () => {
  const visual = { spec: 'highlander-general', endpoint: 'HIGHLANDER', model: 'openrouter/free' };
  test('photo on the default text mode goes to the visual mode without CORE', () => {
    expect(chooseVisionFallback({ ...base, files: [{ type: 'image/jpeg' }] }, config, {})).toEqual(
      visual,
    );
  });
  test('text and PDF requests keep their route', () => {
    expect(chooseVisionFallback({ ...base, text: 'hola' }, config, {})).toBeNull();
    expect(chooseVisionFallback({ ...base, files: [{ type: 'application/pdf' }] }, config, {})).toBeNull();
  });
  test('follow-ups that would resend earlier photos go to the visual mode', () => {
    const body = { ...base, conversationId: 'saved' };
    expect(needsVisionHistory(body, config, {})).toBe(true);
    expect(chooseVisionFallback(body, config, {}, [{ files: [{ type: 'image/png' }] }])).toEqual(visual);
    expect(chooseVisionFallback(body, config, {}, [{ files: [{ type: 'text/plain' }] }])).toBeNull();
  });
  test('can be disabled', () => {
    expect(
      chooseVisionFallback({ ...base, files: [{ type: 'image/png' }] }, config, {
        HIGHLANDER_VISION_FALLBACK: 'false',
      }),
    ).toBeNull();
  });
});
