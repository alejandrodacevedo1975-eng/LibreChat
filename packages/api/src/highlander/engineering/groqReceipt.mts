import type { EngineeringJob } from './supervisor.mjs';

type Receipt = {
  requestId: string;
  input: number;
  output: number;
  billedMicroUsd: number;
};

const nonnegative = (value: number) => Number.isSafeInteger(value) && value >= 0;

export function reconcileGroqPilot(job: EngineeringJob, receipts: Receipt[]) {
  const calls = job.calls ?? [];
  if (calls.length === 0 || calls.length > 5 ||
      calls.some((call) => typeof call.engine !== 'string' ||
        !call.engine.startsWith('groq:') || call.provenance === 'simulation')) {
    throw new Error('groq_receipt_job_invalid');
  }
  const settled = calls.filter((call) => call.state === 'settled');
  const totals = settled.reduce((sum, call) => ({
    inputTokens: sum.inputTokens + call.input, outputTokens: sum.outputTokens + call.output,
    estimatedMicroUsd: sum.estimatedMicroUsd + call.microUsd,
  }), { inputTokens: 0, outputTokens: 0, estimatedMicroUsd: 0 });
  const base = { jobId: job.id, ...totals, calls: calls.length };
  const ids = new Set(settled.map((call) => call.requestId));
  if (settled.length !== calls.length || ids.has(undefined) || ids.size !== calls.length ||
      !Array.isArray(receipts) || receipts.length !== calls.length ||
      new Set(receipts.map((receipt) => receipt?.requestId)).size !== calls.length) {
    return { ...base, actualCostMicroUsd: null, status: 'pending_provider_evidence' };
  }
  let billed = 0;
  for (const call of calls) {
    const receipt = receipts.find((item) => item?.requestId === call.requestId);
    if (!receipt || receipt.input !== call.input || receipt.output !== call.output ||
        !nonnegative(receipt.billedMicroUsd)) {
      return { ...base, actualCostMicroUsd: null, status: 'pending_provider_evidence' };
    }
    billed += receipt.billedMicroUsd;
    if (!nonnegative(billed)) throw new Error('groq_receipt_cost_invalid');
  }
  return {
    ...base, actualCostMicroUsd: billed,
    status: billed > 10_000 ? 'operator_receipt_over_budget' : 'operator_receipt_matched',
  };
}
