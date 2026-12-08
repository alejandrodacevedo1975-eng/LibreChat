import assert from 'node:assert/strict';
import test from 'node:test';
import { createEngineeringCore } from '../src/highlander/engineering/core.mts';
import { createHttpEngineeringEngine } from '../src/highlander/engineering/engines.mts';
import { reconcileGroqPilot } from '../src/highlander/engineering/groqReceipt.mts';
import finance from '../../../api/server/services/Highlander/guardFinance.js';

test('Groq mock preserves the request ID and token counts without opening a real transport', async () => {
  const engine = createHttpEngineeringEngine({
    provider: 'groq', model: 'openai/gpt-oss-20b',
    enabled: true, authorize: () => true, bearer: async () => 'fixture-token',
    transport: async (url, request) => {
      assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
      assert.equal(JSON.parse(request.body).max_completion_tokens, 1000);
      return Response.json({
        id: 'chatcmpl-fixture', choices: [{ message: { content: '{}' } }],
        usage: { prompt_tokens: 400, completion_tokens: 100 },
      }, { headers: { 'x-request-id': 'req-fixture' } });
    },
  });
  const limits = {
    maxCalls: 5, maxTokens: 20_000, maxMicroUsd: 10_000, maxCredits: 100,
    microUsdPerCredit: 100, outputPerCall: 1000,
  };
  const ask = createEngineeringCore([{
    id: 'groq:openai/gpt-oss-20b', tier: 'open', roles: ['analyze'],
    inputRate: 170000, outputRate: 360000, invoke: engine,
  }], limits, finance.quoteMicroUsd);
  const calls = [];
  await ask('analyze', 'fixture', { calls, retain: async () => {}, signal: new AbortController().signal });
  assert.equal(calls[0].requestId, 'req-fixture');
  assert.equal(calls[0].microUsd, 104);
  assert.equal(calls[0].provenance, 'simulation');
  assert.throws(() => reconcileGroqPilot({ id: 'fixture', calls }, []), /job_invalid/);
});

test('operator receipt distinguishes an estimate, actual amount, missing records and overruns', () => {
  const call = {
    engine: 'groq:openai/gpt-oss-20b', state: 'settled', requestId: 'req-fixture',
    provenance: 'provider', input: 400, output: 100, microUsd: 104,
  };
  const job = { id: 'fixture', calls: [call] };
  assert.equal(reconcileGroqPilot(job, []).actualCostMicroUsd, null);
  const receipt = { requestId: call.requestId, input: 400, output: 100, billedMicroUsd: 105 };
  assert.equal(reconcileGroqPilot(job, [receipt]).actualCostMicroUsd, 105);
  assert.equal(reconcileGroqPilot(job, [receipt]).estimatedMicroUsd, 104);
  assert.equal(reconcileGroqPilot(job, [{ ...receipt, output: 99 }]).actualCostMicroUsd, null);
  assert.equal(reconcileGroqPilot(job, [{ ...receipt, billedMicroUsd: 10_001 }]).status,
    'operator_receipt_over_budget');
  assert.equal(reconcileGroqPilot({ ...job, calls: [{ ...call, state: 'reserved' }] }, [receipt]).actualCostMicroUsd, null);
});
