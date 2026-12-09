const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createCodexAdapter, createMuseAdapter } = require('../src/highlander/autonomy/adapters.mts');

const outputSchema = { type: 'object' };

test('Codex y Muse se mantienen desactivados sin un ejecutor configurado', async () => {
  await assert.rejects(createCodexAdapter().execute({ phase: 'build' }), { code: 'CODEX_DISABLED' });
  await assert.rejects(createMuseAdapter().execute({ phase: 'build', enabled: true }), {
    code: 'MUSE_DISABLED',
  });
});

test('el puente SDK solo acepta la salida validada y fija las opciones de aislamiento', async () => {
  const signal = new AbortController().signal;
  const expected = { operation: 'sum' };
  const adapter = createCodexAdapter({
    outputSchema,
    validateOutput: (value) => value?.operation === 'sum',
    runInWorker: async (options, callback) => {
      assert.equal(options.signal, signal);
      return callback({
        workingDirectory: '/synthetic-checkout',
        client: {
          startThread(threadOptions) {
            assert.deepEqual(threadOptions, {
              workingDirectory: '/synthetic-checkout',
              sandboxMode: 'read-only',
              approvalPolicy: 'never',
              networkAccessEnabled: false,
              webSearchMode: 'disabled',
            });
            return {
              async run(prompt, turnOptions) {
                assert.match(prompt, /Construye una suma/);
                assert.deepEqual(turnOptions, { outputSchema, signal });
                return { finalResponse: JSON.stringify(expected) };
              },
            };
          },
        },
      });
    },
  });
  assert.deepEqual(
    await adapter.execute({ phase: 'build', instruction: 'Construye una suma', signal }),
    expected,
  );
  await assert.rejects(adapter.execute({ phase: 'deploy', signal }), { code: 'CODEX_PHASE' });
});

test('el puente rechaza cancelaciones y resultados fuera del contrato', async () => {
  let calls = 0;
  const adapter = createCodexAdapter({
    outputSchema,
    validateOutput: () => false,
    runInWorker: async () => {
      calls += 1;
      return '{"unexpected":true}';
    },
  });
  await assert.rejects(adapter.execute({ phase: 'correct' }), { code: 'CODEX_OUTPUT' });
  await assert.rejects(
    adapter.execute({ phase: 'build', signal: AbortSignal.abort() }),
    { name: 'AbortError' },
  );
  assert.equal(calls, 1);
});

test('official SDK is loaded only through the authorized worker boundary', async () => {
  const { createOfficialCodexAdapter } = require('../src/highlander/autonomy/adapters.mts');
  const events = [];
  const options = {
    outputSchema: { type: 'object' },
    validateOutput: (value) => value?.artifact === 'verified',
    withAuthorizedWorker: async (_request, invoke) => {
      events.push('authorized');
      return invoke({ workingDirectory: '/isolated', environment: { PATH: '/isolated/bin' } });
    },
    loadSdk: async () => {
      events.push('loaded');
      return {
        Codex: class {
          constructor(options) {
            assert.deepEqual(options, { env: { PATH: '/isolated/bin' } });
          }
          startThread(options) {
            assert.equal(options.networkAccessEnabled, false);
            assert.equal(options.approvalPolicy, 'never');
            return { run: async () => ({ finalResponse: '{"artifact":"verified"}' }) };
          }
        },
      };
    },
  };
  await assert.rejects(createOfficialCodexAdapter(options).execute({ phase: 'build' }), {
    code: 'CODEX_DISABLED',
  });
  assert.deepEqual(events, []);
  const denied = createOfficialCodexAdapter({
    ...options, enabled: true, withAuthorizedWorker: async () => { throw new Error('budget_denied'); },
  });
  await assert.rejects(denied.execute({ phase: 'build' }), /budget_denied/);
  assert.deepEqual(events, []);
  const adapter = createOfficialCodexAdapter({ ...options, enabled: true });
  assert.deepEqual(await adapter.execute({ phase: 'build' }), { artifact: 'verified' });
  assert.deepEqual(events, ['authorized', 'loaded']);
});
