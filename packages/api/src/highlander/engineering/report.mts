import type { EngineeringJob } from './supervisor.mjs';

export function summarizeEngineering(jobs: EngineeringJob[]) {
  return jobs.slice(-128).map((job) => {
    const totals = { tokens: 0, estimatedMicroUsd: 0, estimatedCredits: 0, reservedMicroUsd: 0, simulations: 0 };
    for (const call of job.calls ?? []) {
      if (call.state === 'reserved') {
        totals.reservedMicroUsd += call.microUsd;
      } else {
        totals.tokens += call.input + call.output;
        totals.estimatedMicroUsd += call.microUsd;
        totals.estimatedCredits += call.credits;
        if (call.provenance === 'simulation') totals.simulations++;
      }
    }
    return {
      id: job.id, revision: job.revision, status: job.status, phase: job.phase, attempts: job.attempts,
      diagnosis: typeof job.diagnosis === 'string' && /^[a-z_]{3,45}$/.test(job.diagnosis) ? job.diagnosis : undefined,
      approvalsPending: !!job.review,
      ...totals,
    };
  });
}
