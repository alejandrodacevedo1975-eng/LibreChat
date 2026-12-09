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

test('Groq FINANCE keeps the gross reservation even when reported usage is lower', async () => {
  const { groqInputAllowance, groqPilotLimits, validateGroqPilotPricing } =
    await import('../src/highlander/engineering/groqFinance.mts');
  const { engineeringMessages } = await import('../src/highlander/engineering/engines.mts');
  const prices = { model: groqPilotLimits.model, inputRate: 170000, outputRate: 360000 };
  assert.throws(() => validateGroqPilotPricing(prices), /key_unconfirmed/);
  assert.throws(() => validateGroqPilotPricing({ ...prices, dedicatedKeyConfirmed: true, outputRate: 1 }),
    /key_unconfirmed/);
  validateGroqPilotPricing({ ...prices, dedicatedKeyConfirmed: true });
  const calls = [];
  let durable = [];
  let invoked = 0;
  const quoteInput = (prompt) => groqInputAllowance(engineeringMessages(prompt));
  const firstQuote = finance.quoteMicroUsd({
    inputTokens: quoteInput('fixture'), outputTokens: 1000,
    inputRate: prices.inputRate, outputRate: prices.outputRate, fixedMicroUsd: 0,
  });
  const engine = { id: 'groq:fixture', tier: 'open', roles: ['analyze'],
    inputRate: prices.inputRate, outputRate: prices.outputRate, invoke: async () => {
      invoked++;
      assert.equal(durable.at(-1).state, 'reserved');
      assert.equal(durable.at(-1).reservation.microUsd, firstQuote);
      return { text: '{}', usage: { input: 1, output: 1 }, provenance: 'simulation' };
    } };
  const limits = { maxCalls: 5, maxTokens: 20_000, maxMicroUsd: firstQuote * 2 - 1,
    maxCredits: 100, microUsdPerCredit: 100, outputPerCall: 1000,
    conservative: { inputPerCall: 4000, quoteInput } };
  const request = createEngineeringCore([engine], limits, finance.quoteMicroUsd);
  const context = { calls, retain: async () => { durable = structuredClone(calls); }, signal: new AbortController().signal };
  await assert.rejects(request('analyze', 'é'.repeat(2000), context), /engineering_input_limit/);
  assert.equal(invoked, 0);
  assert.deepEqual(calls, []);
  await request('analyze', 'fixture', context);
  assert.equal(calls[0].microUsd, 1);
  assert.equal(calls[0].reservation.microUsd, firstQuote);
  await assert.rejects(request('analyze', 'fixture', context), /budget_or_engine_denied/);
  assert.equal(invoked, 1);
});

test('transport admission runs before the key and a 429 holds the reservation without retry', async () => {
  const { groqInputAllowance } = await import('../src/highlander/engineering/groqFinance.mts');
  const { engineeringMessages } = await import('../src/highlander/engineering/engines.mts');
  let keyReads = 0;
  let sends = 0;
  const invoke = createHttpEngineeringEngine({
    provider: 'groq', model: 'openai/gpt-oss-20b', enabled: true, authorize: () => true,
    admission: (messages, max) => groqInputAllowance(messages) <= 4000 && max <= 1000,
    bearer: async () => { keyReads++; return 'fixture-token'; },
    transport: async () => { sends++; return new Response(null, { status: 429 }); },
  });
  const signal = new AbortController().signal;
  await assert.rejects(invoke('é'.repeat(2000), 1000, signal), /provider_token_limit/);
  await assert.rejects(invoke('fixture', 1001, signal), /provider_token_limit/);
  assert.equal(keyReads, 0);
  const calls = [];
  const request = createEngineeringCore([{
    id: 'groq:fixture', tier: 'open', roles: ['analyze'], inputRate: 170000, outputRate: 360000, invoke,
  }], { maxCalls: 5, maxTokens: 20000, maxMicroUsd: 10000,
    maxCredits: 100, microUsdPerCredit: 100, outputPerCall: 1000,
    conservative: { inputPerCall: 4000, quoteInput: (prompt) => groqInputAllowance(engineeringMessages(prompt)) },
  }, finance.quoteMicroUsd);
  const context = { calls, retain: async () => {}, signal };
  await assert.rejects(request('analyze', 'fixture', context), /provider_unavailable/);
  await assert.rejects(request('analyze', 'fixture', context), /reservation_unresolved/);
  assert.equal(calls[0].state, 'reserved');
  assert.equal(sends, 1);
  assert.equal(keyReads, 1);
});

test('strict pilot blocks the sixth call and preserves anomalous usage without settling it', async () => {
  let sent = 0;
  const engine = { id: 'groq:fixture', tier: 'open', roles: ['analyze'],
    inputRate: 170000, outputRate: 360000, invoke: async () => {
      sent++;
      return { text: '{}', usage: { input: 20, output: 40 }, provenance: 'simulation', requestId: 'fixture-id' };
    } };
  const settings = { maxCalls: 5, maxTokens: 20_000, maxMicroUsd: 10_000, maxCredits: 100,
    microUsdPerCredit: 100, outputPerCall: 1000,
    conservative: { inputPerCall: 4000, quoteInput: () => 1500 } };
  const request = createEngineeringCore([engine], settings, finance.quoteMicroUsd);
  const context = { calls: [], retain: async () => {}, signal: new AbortController().signal };
  for (let i = 0; i < 5; i++) await request('analyze', 'fixture', context);
  await assert.rejects(request('analyze', 'fixture', context), /engineering_call_limit/);
  assert.equal(sent, 5);
  const anomalous = createEngineeringCore([engine], { ...settings, outputPerCall: 30 }, finance.quoteMicroUsd);
  const recorded = { ...context, calls: [] };
  await assert.rejects(anomalous('analyze', 'fixture', recorded), /outside_reservation/);
  assert.equal(recorded.calls[0].state, 'reserved');
  assert.deepEqual(recorded.calls[0].observed, { input: 20, output: 40 });
  assert.equal(recorded.calls[0].requestId, 'fixture-id');
});
