import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';

const operations = ['sum', 'product'] as const;
type Operation = (typeof operations)[number];
type Phase = 'build' | 'verify' | 'correct';
type Status = 'planned' | 'building' | 'verifying' | 'completed' | 'failed' | 'cancelled';

export interface Principal {
  user: string;
  tenant: string;
}

interface Plan {
  operation: Operation;
  instruction: string;
}

interface Job {
  id: string;
  status: Status;
  owner: Principal;
  plan: Plan;
  next: Phase;
  implementation?: Operation;
  checks: { passed: boolean; exitCode: number }[];
  corrections: number;
  steps: number;
  deadline: number;
  failure?: string;
  artifact?: string;
}

interface Memory {
  load(id: string): Promise<Job | null | undefined>;
  save(job: Job): Promise<void>;
  withJob<T>(id: string, action: () => Promise<T>): Promise<T>;
}

interface Options {
  memory: Memory;
  authorize: (principal: Principal) => boolean;
  checkBudget: () => boolean;
  maxCorrections?: number;
  timeoutMs?: number;
}

function plan(instruction: string): Plan {
  if (typeof instruction !== 'string' || instruction.length > 250) {
    throw new Error('instruction_invalid');
  }
  const normalized = instruction.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const sum = /\b(sum|suma|sumar|sume)\b/u.test(normalized);
  const product = /\b(product|producto|multiplica|multiplicar|multiplique|multiplicacion)\b/u.test(
    normalized,
  );
  if (sum === product) {
    throw new Error('instruction_requires_one_operation');
  }
  return { operation: sum ? 'sum' : 'product', instruction: instruction.trim() };
}

function build(implementation: Operation): string {
  const operator = implementation === 'sum' ? '+' : '*';
  return [
    "'use strict';",
    'const [left, right] = process.argv.slice(2).map(Number);',
    'if (process.argv.length !== 4 || ![left, right].every(Number.isFinite)) {',
    '  process.exitCode = 2;',
    '} else {',
    `  console.log(left ${operator} right);`,
    '}',
    '',
  ].join('\n');
}

function runFixture(entry: string, args: string[], signal: AbortSignal) {
  return new Promise<{ output: string; exitCode: number }>((resolve, reject) => {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(1_000)]);
    deadline.throwIfAborted();
    const worker = new Worker(entry, {
      argv: args,
      env: {},
      execArgv: [],
      stdout: true,
      stderr: true,
      resourceLimits: { maxOldGenerationSizeMb: 16, stackSizeMb: 2 },
    });
    let output = '';
    let failure: Error | undefined;
    const stop = () => {
      failure ??= new Error('fixture_cancelled');
      void worker.terminate();
    };

    deadline.addEventListener('abort', stop, { once: true });
    worker.stdout.on('data', (chunk: Buffer) => {
      if (Buffer.byteLength(output) + chunk.length > 4096) {
        stop();
      } else {
        output += chunk.toString('utf8');
      }
    });
    worker.stderr.resume();
    worker.once('error', (error) => { failure = error; });
    worker.once('exit', (exitCode) => {
      deadline.removeEventListener('abort', stop);
      if (failure) reject(failure);
      else resolve({ output, exitCode });
    });
  });
}

async function verify(
  implementation: Operation,
  expected: Operation,
  signal: AbortSignal,
): Promise<{ passed: boolean; exitCode: number }> {
  // Execute only the checked-in template with its allowlisted arithmetic operator.
  const directory = await mkdtemp(join(tmpdir(), 'highlander-qa-'));
  const entry = join(directory, 'app.cjs');
  try {
    await writeFile(entry, build(implementation), { mode: 0o600, flag: 'wx', signal });
    const examples = [[2, 3], [-2, 4], [0, 5]];
    for (const [left, right] of examples) {
      const value = expected === 'sum' ? left + right : left * right;
      const { output, exitCode } = await runFixture(entry, [String(left), String(right)], signal);
      if (exitCode !== 0 || output.trim() !== String(value)) {
        return { passed: false, exitCode };
      }
    }
    return { passed: true, exitCode: 0 };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export function createCore({ memory, authorize, checkBudget, maxCorrections = 1, timeoutMs = 10_000 }: Options) {
  if (
    !Number.isInteger(maxCorrections) || maxCorrections < 0 || maxCorrections > 2 ||
    !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000
  ) {
    throw new Error('execution_limits_invalid');
  }

  function requireAuthorization(principal: Principal) {
    if (!principal?.user || !principal.tenant || !authorize(principal)) {
      throw new Error('execution_denied');
    }
  }

  async function execute(job: Job, signal?: AbortSignal): Promise<Job> {
    while (job.status !== 'completed' && job.status !== 'failed' && job.status !== 'cancelled') {
      const remaining = job.deadline - Date.now();
      if (signal?.aborted || remaining <= 0 || job.steps >= 2 + 2 * maxCorrections) {
        job.status = signal?.aborted ? 'cancelled' : 'failed';
        job.failure = signal?.aborted ? 'cancelled' : 'execution_limit';
        await memory.save(job);
        break;
      }
      requireAuthorization(job.owner);
      if (!checkBudget()) {
        job.status = 'failed';
        job.failure = 'budget_denied';
        await memory.save(job);
        break;
      }

      // Persist the consumed step before invoking a worker, including after an interrupted run.
      job.steps++;
      job.status = job.next === 'verify' ? 'verifying' : 'building';
      await memory.save(job);
      if (job.next === 'build') {
        job.implementation = job.plan.operation === 'sum' ? 'product' : 'sum';
        job.next = 'verify';
      } else if (job.next === 'correct') {
        job.corrections++;
        job.implementation = job.plan.operation;
        job.next = 'verify';
      } else {
        const implementation = job.implementation;
        if (!implementation || !operations.includes(implementation)) {
          throw new Error('checkpoint_invalid');
        }
        const stepSignal = AbortSignal.timeout(Math.max(1, job.deadline - Date.now()));
        try {
          const result = await verify(
            implementation,
            job.plan.operation,
            signal ? AbortSignal.any([signal, stepSignal]) : stepSignal,
          );
          job.checks.push(result);
          if (result.passed) {
            job.artifact = build(implementation);
            job.status = 'completed';
          } else if (job.corrections >= maxCorrections) {
            job.status = 'failed';
            job.failure = 'qa_failed';
          } else {
            job.next = 'correct';
          }
        } catch {
          job.status = signal?.aborted ? 'cancelled' : 'failed';
          job.failure = signal?.aborted ? 'cancelled' : 'verification_execution_failed';
        }
      }
      await memory.save(job);
    }
    return job;
  }

  return {
    async start(instruction: string, principal: Principal, signal?: AbortSignal) {
      requireAuthorization(principal);
      const id = randomUUID();
      return memory.withJob(id, async () => {
        const job: Job = {
          id,
          owner: { user: principal.user, tenant: principal.tenant },
          plan: plan(instruction),
          status: 'planned',
          next: 'build',
          checks: [],
          corrections: 0,
          steps: 0,
          deadline: Date.now() + timeoutMs,
        };
        await memory.save(job);
        return execute(job, signal);
      });
    },

    async resume(id: string, principal: Principal, signal?: AbortSignal) {
      requireAuthorization(principal);
      return memory.withJob(id, async () => {
        const job = await memory.load(id);
        if (!job || job.owner.user !== principal.user || job.owner.tenant !== principal.tenant) {
          throw new Error('job_unavailable');
        }
        return execute(job, signal);
      });
    },
  };
}

export type { Job };
