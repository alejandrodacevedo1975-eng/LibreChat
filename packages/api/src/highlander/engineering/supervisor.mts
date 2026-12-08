import { createHash, randomUUID } from 'node:crypto';
import type { Change, Policy, Snapshot, applyChange, snapshot } from './repository.mjs';
import type { Evidence } from './worker.mjs';
import type { Call, ManagedEngine } from './core.mjs';
import type { createJobMemory } from '../autonomy/memory.mjs';

type Status = 'planned' | 'building' | 'verifying' | 'completed' | 'failed' | 'cancelled';
type Phase = 'analyze' | 'baseline' | 'repair' | 'verify' | 'review';

export type EngineeringJob = {
  id: string;
  status: Status;
  phase: Phase;
  revision: string;
  policyHash: string;
  deadline: number;
  attempts: number;
  spendMicroUsd: number;
  calls?: Call[];
  modelAnalysis?: string;
  reviewFeedback?: string;
  analysis?: { source: string; test: string; mechanism: string };
  diagnosis?: string;
  change?: Change;
  evidence: { phase: 'baseline' | 'verify'; result: Evidence }[];
  review?: { changes: string; commitMessage: string; pullRequestTitle: string; pullRequestBody: string };
};

type Options = {
  memory: ReturnType<typeof createJobMemory<EngineeringJob>>;
  policy: Policy;
  read: typeof snapshot;
  guard: typeof applyChange;
  planner: (snapshot: Snapshot, policy: Policy, attempt: number) => Change | undefined;
  verify: (files: Record<string, string>, signal: AbortSignal) => Promise<Evidence>;
  checkBudget: () => boolean;
  stopped: (id: string) => Promise<boolean>;
  durationMs?: number;
  model?: { id: string; run: ManagedEngine; instruction: string; complex?: boolean };
};

export function planFixture(base: Snapshot, policy: Policy): Change | undefined {
  const source = base.files[policy.source];
  if (!/export function add\(left, right\) \{\n  return left - right;\n\}/.test(source)) return;
  return { path: policy.source, before: '  return left - right;', after: '  return left + right;' };
}

export function createEngineering(options: Options) {
  const policy = Object.freeze({ ...options.policy });
  const hash = createHash('sha256').update(JSON.stringify([
    policy.repository, policy.revision, policy.source, policy.test,
    ...(options.model ? [options.model.id, options.model.instruction, options.model.complex] : []),
  ])).digest('hex');
  const memory = options.memory;

  async function run(job: EngineeringJob, external?: AbortSignal) {
    const isActive = () => !['completed', 'failed', 'cancelled'].includes(job.status);
    if (!isActive()) return job;
    if (job.policyHash !== hash) throw new Error('engineering_policy_changed');

    const controller = new AbortController();
    const deadline = AbortSignal.timeout(Math.max(1, job.deadline - Date.now()));
    const signal = AbortSignal.any(external ? [external, deadline, controller.signal] : [deadline, controller.signal]);
    let polling: Promise<void> | undefined;
    const checkStop = async () => {
      if (await options.stopped(job.id)) controller.abort();
    };
    const timer = setInterval(() => {
      if (polling) return;
      polling = checkStop().catch(() => controller.abort()).finally(() => { polling = undefined; });
    }, 150);
    timer.unref();

    try {
      await checkStop();
      signal.throwIfAborted();
      const base = await options.read(policy);
      const ask = async (role: 'analyze' | 'build' | 'review', data: object) => {
        if (!options.model) throw new Error('engineering_model_unavailable');
        job.calls ??= [];
        return options.model.run(role, JSON.stringify({ instruction: options.model.instruction, role, ...data }), {
          calls: job.calls,
          retain: async () => {
            job.spendMicroUsd = job.calls?.filter((call) => call.state === 'settled')
              .reduce((sum, call) => sum + call.microUsd, 0) ?? 0;
            await memory.save(job);
          },
          signal,
        }, options.model.complex);
      };
      while (isActive()) {
        await checkStop();
        signal.throwIfAborted();
        if (!options.checkBudget()) {
          job.status = 'failed';
          job.diagnosis = 'budget_denied';
        } else if (job.phase === 'analyze') {
          job.analysis = { source: policy.source, test: policy.test, mechanism: 'ES module and Node test' };
          if (options.model) {
            const result = await ask('analyze', {
              format: '{ "summary": "bounded analysis" }', files: base.files,
            }) as { summary?: string } | null;
            if (typeof result?.summary !== 'string' || !result.summary.trim() || result.summary.length > 2000) {
              throw new Error('engineering_analysis_invalid');
            }
            job.modelAnalysis = result.summary;
          }
          job.phase = 'baseline';
          job.status = 'verifying';
        } else if (job.phase === 'baseline') {
          const result = await options.verify(base.files, signal);
          job.evidence.push({ phase: 'baseline', result });
          if (result.build === 0 && result.tests === 0) {
            job.diagnosis = 'baseline_passed';
            job.status = 'completed';
          } else {
            job.diagnosis = result.build === 0 ? 'baseline_test_failure' : 'baseline_build_failure';
            job.phase = 'repair';
            job.status = 'building';
          }
        } else if (job.phase === 'repair') {
          if (job.attempts >= 2) {
            job.status = 'failed';
            job.diagnosis = 'repair_limit';
          } else {
            job.attempts++;
            const change = options.model
              ? await ask('build', {
                  format: '{ "path": "authorized source", "replacement": "complete ES module with trailing newline" }',
                  source: policy.source, files: base.files, analysis: job.modelAnalysis,
                  attempt: job.attempts, evidence: job.evidence, feedback: job.reviewFeedback,
                  previous: job.change?.after,
                }).then((result) => {
                  const response = result as { path?: string; replacement?: string } | null;
                  if (typeof response?.path !== 'string' || typeof response.replacement !== 'string') {
                    throw new Error('engineering_proposal_invalid');
                  }
                  return { path: response.path, before: base.files[policy.source], after: response.replacement };
                })
              : options.planner(base, policy, job.attempts);
            if (!change) {
              job.status = 'failed';
              job.diagnosis = 'no_supported_repair';
            } else {
              options.guard(policy, base, change);
              job.change = change;
              job.phase = 'verify';
              job.status = 'verifying';
            }
          }
        } else if (job.phase === 'verify' && job.change) {
          const candidate = options.guard(policy, base, job.change);
          const result = await options.verify(candidate.files, signal);
          job.evidence.push({ phase: 'verify', result });
          if (result.build === 0 && result.tests === 0) {
            job.phase = 'review';
          } else {
            job.diagnosis = result.build === 0 ? 'candidate_test_failure' : 'candidate_build_failure';
            job.phase = 'repair';
            job.status = 'building';
          }
        } else if (job.phase === 'review' && job.change) {
          const candidate = options.guard(policy, base, job.change);
          if (!job.evidence.some((item) => item.phase === 'verify' && item.result.build === 0 && item.result.tests === 0)) {
            throw new Error('review_evidence_missing');
          }
          if (options.model) {
            const result = await ask('review', {
              format: '{ "accept": true, "reason": "bounded review" }',
              source: policy.source, diff: candidate.diff, evidence: job.evidence,
            }) as { accept?: boolean; reason?: string } | null;
            if (typeof result?.accept !== 'boolean' || typeof result.reason !== 'string' ||
                result.reason.length > 2000) throw new Error('engineering_review_invalid');
            job.reviewFeedback = result.reason;
            if (!result.accept) {
              job.status = 'building';
              job.phase = 'repair';
              job.diagnosis = 'candidate_review_rejected';
              await memory.save(job);
              continue;
            }
          }
          job.review = {
            changes: candidate.diff,
            commitMessage: options.model ? 'Address verified regression' : 'Correct arithmetic regression',
            pullRequestTitle: options.model ? 'Address verified regression' : 'Correct arithmetic regression',
            pullRequestBody: 'Base: ' + job.revision + '\n\nThe baseline failed. The candidate passed the isolated syntax check and tests. Publication requires operator authorization.',
          };
          job.diagnosis = 'verified_repair';
          job.status = 'completed';
        } else {
          throw new Error('engineering_checkpoint_invalid');
        }
        signal.throwIfAborted();
        await memory.save(job);
      }
    } catch (error) {
      job.status = external?.aborted || controller.signal.aborted ? 'cancelled' : 'failed';
      job.diagnosis = job.status === 'cancelled' ? 'operator_stop' : deadline.aborted ? 'deadline_exceeded' :
        error instanceof Error && /^[a-z_]{3,45}$/.test(error.message) ? error.message : 'engineering_execution_failed';
      delete job.review;
      await memory.save(job);
    } finally {
      clearInterval(timer);
      await polling;
    }
    return job;
  }

  return {
    async start(signal?: AbortSignal, id = randomUUID()) {
      if (await memory.load(id)) throw new Error('engineering_job_exists');
      const timeout = options.durationMs ?? 60_000;
      if (!Number.isSafeInteger(timeout) || timeout < 1000 || timeout > 600_000) {
        throw new Error('engineering_duration_invalid');
      }
      const job: EngineeringJob = {
        id, status: 'planned', phase: 'analyze', revision: policy.revision, policyHash: hash,
        deadline: Date.now() + timeout, attempts: 0, spendMicroUsd: 0, evidence: [],
      };
      await memory.save(job);
      return run(job, signal);
    },
    async resume(id: string, signal?: AbortSignal) {
      const job = await memory.load(id);
      if (!job || job.policyHash !== hash) throw new Error('engineering_job_unavailable');
      return run(job, signal);
    },
  };
}

export function renderEngineeringPanel(jobs: EngineeringJob[]) {
  const escape = (value: string) => value.replace(/[&<>]/g, (char) =>
    char === '&' ? '&amp;' : char === '<' ? '&lt;' : '&gt;');
  const rows = jobs.map((job) => {
    const checks = job.evidence.map(({ phase, result }) =>
      `${phase}: build ${result.build}, tests ${result.tests ?? '—'}`).join(' | ');
    return '<tr>' + [
      job.id, job.revision, job.phase, job.status, job.diagnosis ?? '', checks, String(job.spendMicroUsd),
    ].map((value) => '<td>' + escape(value) + '</td>').join('') + '</tr>';
  }).join('\n');
  return [
    '<!doctype html><html lang="es"><meta charset="utf-8">',
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; base-uri 'none'\">",
    '<title>HIGHLANDER ENGINEERING</title><h1>HIGHLANDER ENGINEERING</h1>',
    '<table><thead><tr><th>Trabajo</th><th>Revisión</th><th>Fase</th><th>Estado</th>',
    '<th>Diagnóstico</th><th>Pruebas</th><th>Costo (micro-USD)</th></tr></thead>',
    '<tbody>' + rows + '</tbody></table></html>',
  ].join('\n');
}
