const { chooseHighlanderRoute } = require('./coreRouter');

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

describe('HIGHLANDER CORE initial route', () => {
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
