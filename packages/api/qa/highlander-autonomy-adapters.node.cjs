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
