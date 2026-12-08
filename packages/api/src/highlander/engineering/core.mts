import type { Engine, Role, Usage, Result } from './engines.mjs';

export type Call = {
  engine: string; role: Role; state: 'reserved' | 'settled';
  input: number; output: number; microUsd: number; credits: number;
  provenance?: Result['provenance'];
  requestId?: string;
  reservation?: Usage & { microUsd: number; credits: number };
  observed?: Usage;
};

export type Limits = {
  maxCalls: number; maxTokens: number; maxMicroUsd: number; maxCredits: number;
  microUsdPerCredit: number; outputPerCall: number; allowPremium?: boolean;
  conservative?: { inputPerCall: number; quoteInput: (prompt: string) => number };
};

type Quote = (args: {
  inputTokens: number; outputTokens: number; inputRate: number; outputRate: number; fixedMicroUsd: number;
}) => number;

export type Context = {
  calls: Call[];
  retain: () => Promise<void>;
  signal: AbortSignal;
};

export function createEngineeringCore(engines: Engine[], limits: Limits, quote: Quote) {
  const policy = Object.freeze({ ...limits });
  if (![policy.maxCalls, policy.maxTokens, policy.maxMicroUsd, policy.maxCredits,
    policy.microUsdPerCredit, policy.outputPerCall].every((value) => Number.isSafeInteger(value) && value >= 0) ||
    policy.microUsdPerCredit < 1 || policy.outputPerCall < 1 || policy.outputPerCall > 4096) {
    throw new Error('engineering_limits_invalid');
  }
  const conservative = policy.conservative && Object.freeze({ ...policy.conservative });
  if (conservative && (!Number.isSafeInteger(conservative.inputPerCall) || conservative.inputPerCall < 1)) {
    throw new Error('engineering_limits_invalid');
  }
  const roster = engines.map((engine) => Object.freeze({ ...engine, roles: [...engine.roles] }));
  const priority = { open: 0, standard: 1, premium: 2 };
  const estimate = (engine: Engine, usage: Usage) => {
    const microUsd = quote({
      inputTokens: usage.input, outputTokens: usage.output,
      inputRate: engine.inputRate, outputRate: engine.outputRate, fixedMicroUsd: 0,
    });
    return { microUsd, credits: Math.ceil(microUsd / policy.microUsdPerCredit) };
  };

  return async (role: Role, prompt: string, context: Context, complex = false): Promise<unknown> => {
    context.signal.throwIfAborted();
    if (context.calls.some((call) => call.state === 'reserved')) throw new Error('engineering_reservation_unresolved');
    if (context.calls.length >= policy.maxCalls) throw new Error('engineering_call_limit');
    const allowance = {
      input: conservative ? conservative.quoteInput(prompt) : Buffer.byteLength(prompt, 'utf8') + 1024,
      output: policy.outputPerCall,
    };
    if (!Number.isSafeInteger(allowance.input) || allowance.input < 1 ||
        (conservative && allowance.input > conservative.inputPerCall)) {
      throw new Error('engineering_input_limit');
    }
    const totals = context.calls.reduce((sum, call) => {
      const accounted = conservative ? call.reservation : call;
      if (!accounted || ![accounted.input, accounted.output, accounted.microUsd, accounted.credits]
        .every((value) => Number.isSafeInteger(value) && value >= 0)) {
        throw new Error('engineering_ledger_invalid');
      }
      return {
        tokens: sum.tokens + accounted.input + accounted.output,
        microUsd: sum.microUsd + accounted.microUsd,
        credits: sum.credits + accounted.credits,
      };
    }, { tokens: 0, microUsd: 0, credits: 0 });
    if (totals.tokens + allowance.input + allowance.output > policy.maxTokens) {
      throw new Error('engineering_token_limit');
    }
    const author = [...context.calls].reverse().find((call) => call.role === 'build')?.engine;
    const ranked = roster
      .filter((engine) => engine.roles.includes(role) && (engine.tier !== 'premium' || (complex && policy.allowPremium)))
      .map((engine) => ({ engine, ...estimate(engine, allowance) }))
      .filter((item) => item.microUsd + totals.microUsd <= policy.maxMicroUsd &&
        item.credits + totals.credits <= policy.maxCredits)
      .sort((a, b) =>
        priority[a.engine.tier] - priority[b.engine.tier] ||
        Number(role === 'review' && a.engine.id === author) - Number(role === 'review' && b.engine.id === author) ||
        a.microUsd - b.microUsd ||
        a.engine.id.localeCompare(b.engine.id),
      );
    const selected = ranked[0];
    if (!selected) throw new Error('engineering_budget_or_engine_denied');
    const entry: Call = {
      engine: selected.engine.id, role, state: 'reserved', ...allowance,
      microUsd: selected.microUsd, credits: selected.credits,
      ...(conservative ? { reservation: {
        ...allowance, microUsd: selected.microUsd, credits: selected.credits,
      } } : {}),
    };
    context.calls.push(entry);
    await context.retain();
    context.signal.throwIfAborted();
    const result = await selected.engine.invoke(prompt, allowance.output, context.signal);
    const { input, output } = result.usage;
    if (!Number.isSafeInteger(input) || !Number.isSafeInteger(output) ||
        input < 0 || output < 0 || input > allowance.input || output > allowance.output ||
        (result.provenance !== 'simulation' && result.provenance !== 'provider')) {
      if (conservative && [input, output].every((value) => Number.isSafeInteger(value) && value >= 0)) {
        entry.observed = { input, output };
        entry.provenance = result.provenance;
        if (result.requestId) entry.requestId = result.requestId;
        await context.retain();
      }
      throw new Error('engineering_usage_outside_reservation');
    }
    Object.assign(entry, { input, output, ...estimate(selected.engine, result.usage),
      state: 'settled', provenance: result.provenance,
      ...(result.requestId ? { requestId: result.requestId } : {}) });
    await context.retain();
    if (typeof result.text !== 'string' || Buffer.byteLength(result.text, 'utf8') > 32_768) {
      throw new Error('engine_response_invalid');
    }
    return JSON.parse(result.text);
  };
}

export type ManagedEngine = ReturnType<typeof createEngineeringCore>;
