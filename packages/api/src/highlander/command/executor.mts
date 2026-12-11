/**
 * HIGHLANDER COMMAND · ejecutor en proceso para CITY.
 *
 * - Corre dentro del servidor de la app (sin servicio aparte), una tarea a la vez,
 *   con intervalo configurable y arranque opt-in (HIGHLANDER_COMMAND_EXECUTOR_ENABLED=true).
 * - Persiste tareas, mensajes internos y libro de gastos en <HIGHLANDER_COMMAND_DIRECTORY>/executor.
 * - COMMAND delega pasos a agentes registrados de CITY; cada agente publica su resultado como
 *   mensaje interno y el siguiente agente recibe ese contexto.
 * - Control de gastos por tarea, por día (UTC) y global. Por defecto 0 USD: solo corren agentes
 *   sin gasto de API. Los agentes que requieren IA dejan la tarea «esperando autorización de gasto».
 * - Ningún agente de este módulo llama a un proveedor de IA. Un manejador de IA solo existe si se
 *   inyecta explícitamente (no hay ninguno conectado en este repositorio).
 * - CODE (trabajadores externos) sigue bloqueado: no forma parte de este registro.
 */
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';

import { acquireLocalScheduler } from '../autonomy/lease.mts';
import { bundle, compile, inspect, interpret } from '../autonomy/project.mts';
import type { ProjectPlan } from '../autonomy/project.mts';

export const executorAgents = Object.freeze({
  builder: { requiresAi: false, label: 'BUILDER' },
  qa: { requiresAi: false, label: 'QA' },
  guard: { requiresAi: false, label: 'GUARD' },
  finance: { requiresAi: false, label: 'FINANCE' },
  memory: { requiresAi: false, label: 'MEMORY' },
  research: { requiresAi: true, label: 'RESEARCH' },
  marketing: { requiresAi: true, label: 'MARKETING' },
  studio: { requiresAi: true, label: 'STUDIO' },
});
export type ExecutorAgent = keyof typeof executorAgents;
type Participant = ExecutorAgent | 'command';

export type TaskStatus = 'queued' | 'running' | 'awaiting_spend_authorization' | 'completed' | 'failed' | 'cancelled';
type StepStatus = 'pending' | 'running' | 'done' | 'failed';
type Step = {
  agent: ExecutorAgent;
  status: StepStatus;
  attempts: number;
  reservedMicroUsd: number;
  spentMicroUsd: number;
  summary?: string;
  data?: Record<string, unknown>;
  startedAt?: number;
  finishedAt?: number;
};
export type Task = {
  id: string;
  instruction: string;
  createdAt: number;
  updatedAt: number;
  status: TaskStatus;
  diagnosis?: string;
  cursor: number;
  steps: Step[];
  requiredMicroUsd: number;
  authorizedMicroUsd: number;
  spentMicroUsd: number;
  iterations: number;
  deadline?: number;
  artifact?: { sha256: string; bytes: number; plan: ProjectPlan };
};
export type Message = {
  id: string; at: number; taskId: string; from: Participant; to: Participant;
  kind: 'assign' | 'result' | 'handoff' | 'error' | 'authorization'; body: string;
};
type Ledger = { days: Record<string, { spentMicroUsd: number; reservedMicroUsd: number }>; globalSpentMicroUsd: number; globalReservedMicroUsd: number };
type Heartbeat = { at: number; outcome: string; taskId?: string } | null;
type State = { version: 1; tasks: Task[]; messages: Message[]; ledger: Ledger; heartbeat: Heartbeat };

export type Budgets = { taskMicroUsd: number; dayMicroUsd: number; globalMicroUsd: number; aiStepQuoteMicroUsd: number };
export type Limits = { intervalMs: number; stepTimeoutMs: number; taskTimeoutMs: number; maxAttemptsPerStep: number; maxIterationsPerTask: number };

type StepResult = { summary: string; data?: Record<string, unknown>; costMicroUsd: number };
type StepContext = {
  task: Task; step: Step; messages: Message[]; signal: AbortSignal;
  saveArtifact: (html: string, plan: ProjectPlan) => Promise<{ sha256: string; bytes: number }>;
  readArtifact: () => Promise<string | null>;
  overview: () => Promise<Record<string, unknown>>;
};
export type AiHandler = (context: StepContext & { reservedMicroUsd: number }) => Promise<StepResult>;
export type Observations = {
  security?: () => { alerts?: { type: string }[]; counts?: Record<string, number> } | null;
  usage?: () => { rows?: unknown[]; providerUsage?: { reportedInputTokens: number; reportedOutputTokens: number }[]; coverage?: string } | null;
};

const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const maxTasks = 500;
const maxActiveTasks = 50;
const maxMessages = 1_000;
const maxSteps = 6;
const stateLimit = 4 * 1_048_576;
const artifactLimit = 1_048_576;
const ceilings = { taskMicroUsd: 5_000_000, dayMicroUsd: 20_000_000, globalMicroUsd: 100_000_000, aiStepQuoteMicroUsd: 5_000_000 };
const active = new Set<TaskStatus>(['queued', 'running', 'awaiting_spend_authorization']);

function clampInteger(raw: string | undefined, fallback: number, min: number, max: number) {
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) return fallback;
  return value;
}

/** Lee los topes desde variables de entorno. Cualquier valor ausente o inválido vale 0 USD. */
export function budgetsFromEnv(env: Record<string, string | undefined>): Budgets {
  return {
    taskMicroUsd: clampInteger(env.HIGHLANDER_COMMAND_BUDGET_TASK_MICROUSD, 0, 0, ceilings.taskMicroUsd),
    dayMicroUsd: clampInteger(env.HIGHLANDER_COMMAND_BUDGET_DAY_MICROUSD, 0, 0, ceilings.dayMicroUsd),
    globalMicroUsd: clampInteger(env.HIGHLANDER_COMMAND_BUDGET_GLOBAL_MICROUSD, 0, 0, ceilings.globalMicroUsd),
    aiStepQuoteMicroUsd: clampInteger(env.HIGHLANDER_COMMAND_AI_STEP_QUOTE_MICROUSD, 10_000, 1, ceilings.aiStepQuoteMicroUsd),
  };
}

export function limitsFromEnv(env: Record<string, string | undefined>): Limits {
  return {
    intervalMs: clampInteger(env.HIGHLANDER_COMMAND_EXECUTOR_INTERVAL_MS, 15_000, 5_000, 3_600_000),
    stepTimeoutMs: clampInteger(env.HIGHLANDER_COMMAND_EXECUTOR_STEP_TIMEOUT_MS, 30_000, 1_000, 120_000),
    taskTimeoutMs: clampInteger(env.HIGHLANDER_COMMAND_EXECUTOR_TASK_TIMEOUT_MS, 240_000, 5_000, 1_800_000),
    maxAttemptsPerStep: 2,
    maxIterationsPerTask: maxSteps * 2,
  };
}

const utcDay = (at: number) => new Date(at).toISOString().slice(0, 10);
const clean = (value: string, size: number) => value.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, size);

type Options = {
  directory: string;
  /** Debe devolver true si la pausa global de COMMAND está activa o el propietario fue revocado. */
  halted: () => Promise<boolean>;
  budgets: Budgets;
  limits: Limits;
  observations?: Observations;
  aiHandlers?: Partial<Record<ExecutorAgent, AiHandler>>;
  now?: () => number;
  onError?: (code: string) => void;
};

export function createCommandExecutor(options: Options) {
  const commandRoot = options.directory;
  if (typeof commandRoot !== 'string' || !isAbsolute(commandRoot)) throw new Error('command_directory_invalid');
  const root = join(resolve(commandRoot), 'executor');
  const statePath = join(root, 'state.json');
  const artifacts = join(root, 'artifacts');
  const now = options.now ?? Date.now;
  const { budgets, limits } = options;
  let chain: Promise<unknown> = Promise.resolve();
  let ticking = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let lease: (() => Promise<void>) | undefined;
  let mode: 'stopped' | 'running' | 'standby' = 'stopped';

  async function privateDirectory(path: string) {
    await mkdir(path, { recursive: true, mode: 0o700 });
    const info = await lstat(path);
    if (!info.isDirectory() || (info.mode & 0o077) !== 0 || (await realpath(path)) !== path) {
      throw new Error('command_directory_invalid');
    }
  }

  async function read(): Promise<State> {
    await privateDirectory(root);
    let file;
    try {
      file = await open(statePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return { version: 1, tasks: [], messages: [],
        ledger: { days: {}, globalSpentMicroUsd: 0, globalReservedMicroUsd: 0 }, heartbeat: null };
    }
    try {
      const stat = await file.stat();
      if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > stateLimit) throw new Error('command_store_invalid');
      const state = JSON.parse(await file.readFile('utf8')) as State;
      if (state?.version !== 1 || !Array.isArray(state.tasks) || !Array.isArray(state.messages) || !state.ledger) {
        throw new Error('command_store_invalid');
      }
      return state;
    } finally {
      await file.close();
    }
  }

  async function write(state: State) {
    const payload = JSON.stringify(state);
    if (Buffer.byteLength(payload) > stateLimit) throw new Error('command_store_full');
    const tmp = join(root, randomUUID() + '.tmp');
    try {
      await writeFile(tmp, payload, { flag: 'wx', mode: 0o600, flush: true });
      await rename(tmp, statePath);
    } finally {
      await unlink(tmp).catch(() => undefined);
    }
  }

  async function crossProcessLock() {
    for (let attempt = 0; ; attempt++) {
      try {
        return await acquireLocalScheduler(join(root, 'store-lock'));
      } catch (error) {
        if ((error as Error).message !== 'autonomy_scheduler_locked' || attempt >= 40) throw error;
        await new Promise((done) => setTimeout(done, 25));
      }
    }
  }

  /** Serializa lectura-modificación-escritura dentro del proceso y entre procesos. */
  function mutate<T>(change: (state: State) => T | Promise<T>): Promise<T> {
    const run = chain.then(async () => {
      await privateDirectory(root);
      const release = await crossProcessLock();
      try {
        const state = await read();
        const result = await change(state);
        await write(state);
        return result;
      } finally {
        await release();
      }
    });
    chain = run.catch(() => undefined);
    return run;
  }

  function post(state: State, message: Omit<Message, 'id' | 'at'>) {
    const known = (who: Participant) => who === 'command' || Object.prototype.hasOwnProperty.call(executorAgents, who);
    if (!known(message.from) || !known(message.to) || message.from === message.to) throw new Error('command_invalid');
    state.messages.push({ ...message, body: clean(message.body, 1_000), id: randomUUID(), at: now() });
    while (state.messages.length > maxMessages) state.messages.shift();
  }

  function dayEntry(state: State, at = now()) {
    const day = utcDay(at);
    const entry = state.ledger.days[day] ??= { spentMicroUsd: 0, reservedMicroUsd: 0 };
    const keys = Object.keys(state.ledger.days).sort();
    while (keys.length > 62) delete state.ledger.days[keys.shift()!];
    return entry;
  }

  /** Comprueba los tres topes. Con presupuesto 0 cualquier importe positivo se rechaza. */
  function fits(state: State, task: Task, amount: number) {
    if (amount === 0) return true;
    const day = dayEntry(state);
    return task.spentMicroUsd + amount <= Math.min(task.authorizedMicroUsd, budgets.taskMicroUsd) &&
      day.spentMicroUsd + day.reservedMicroUsd + amount <= budgets.dayMicroUsd &&
      state.ledger.globalSpentMicroUsd + state.ledger.globalReservedMicroUsd + amount <= budgets.globalMicroUsd;
  }

  function rotate(state: State) {
    while (state.tasks.length > maxTasks) {
      const index = state.tasks.findIndex((task) => !active.has(task.status));
      if (index < 0) break;
      const [removed] = state.tasks.splice(index, 1);
      if (removed.artifact) void unlink(join(artifacts, removed.id + '.html')).catch(() => undefined);
    }
  }

  async function create(input: { id?: unknown; instruction?: unknown; agents?: unknown }) {
    const { instruction, agents } = input ?? {};
    const id = input?.id === undefined ? randomUUID() : input.id;
    if (typeof id !== 'string' || !idPattern.test(id) || typeof instruction !== 'string' || !instruction.trim() ||
        Buffer.byteLength(instruction) > 500 || /[\x00-\x1f\x7f]/.test(instruction) || !Array.isArray(agents) ||
        !agents.length || agents.length > maxSteps || new Set(agents).size !== agents.length ||
        !agents.every((agent) => typeof agent === 'string' && Object.prototype.hasOwnProperty.call(executorAgents, agent))) {
      throw new Error('command_invalid');
    }
    const selected = agents as ExecutorAgent[];
    if (selected.includes('qa') && (!selected.includes('builder') || selected.indexOf('qa') < selected.indexOf('builder'))) {
      throw new Error('command_invalid');
    }
    const required = selected.filter((agent) => executorAgents[agent].requiresAi).length * budgets.aiStepQuoteMicroUsd;
    return mutate((state) => {
      if (state.tasks.some((task) => task.id === id)) throw new Error('command_task_conflict');
      if (state.tasks.filter((task) => active.has(task.status)).length >= maxActiveTasks) throw new Error('command_inbox_full');
      const at = now();
      const task: Task = {
        id, instruction: instruction.trim(), createdAt: at, updatedAt: at,
        status: required > 0 ? 'awaiting_spend_authorization' : 'queued',
        diagnosis: required > 0 ? 'spend_authorization_required' : undefined,
        cursor: 0, requiredMicroUsd: required, authorizedMicroUsd: 0, spentMicroUsd: 0, iterations: 0,
        steps: selected.map((agent) => ({ agent, status: 'pending', attempts: 0, reservedMicroUsd: 0, spentMicroUsd: 0 })),
      };
      state.tasks.push(task);
      post(state, { taskId: id, from: 'command', to: selected[0], kind: 'assign', body: task.instruction });
      if (required > 0) {
        post(state, { taskId: id, from: selected.find((agent) => executorAgents[agent].requiresAi)!, to: 'command',
          kind: 'authorization', body: `Requiere autorización de gasto: hasta ${required} micro-USD` });
      }
      rotate(state);
      return summarize(task);
    });
  }

  async function authorizeSpend(id: string, approved: unknown, maxMicroUsd: unknown) {
    if (typeof approved !== 'boolean') throw new Error('command_invalid');
    return mutate((state) => {
      const task = state.tasks.find((item) => item.id === id);
      if (!task) throw new Error('command_task_not_found');
      if (task.status !== 'awaiting_spend_authorization') throw new Error('command_task_conflict');
      const agent = task.steps.find((step) => executorAgents[step.agent].requiresAi)?.agent ?? task.steps[0].agent;
      if (!approved) {
        task.status = 'cancelled';
        task.diagnosis = 'spend_rejected';
        task.updatedAt = now();
        post(state, { taskId: id, from: 'command', to: agent, kind: 'authorization', body: 'Gasto rechazado por el propietario' });
        return summarize(task);
      }
      if (!Number.isSafeInteger(maxMicroUsd) || (maxMicroUsd as number) < task.requiredMicroUsd) throw new Error('command_invalid');
      const amount = maxMicroUsd as number;
      const day = dayEntry(state);
      if (amount > budgets.taskMicroUsd ||
          day.spentMicroUsd + day.reservedMicroUsd + task.requiredMicroUsd > budgets.dayMicroUsd ||
          state.ledger.globalSpentMicroUsd + state.ledger.globalReservedMicroUsd + task.requiredMicroUsd > budgets.globalMicroUsd) {
        throw new Error('command_budget_denied');
      }
      task.authorizedMicroUsd = amount;
      task.status = 'queued';
      task.diagnosis = undefined;
      task.updatedAt = now();
      post(state, { taskId: id, from: 'command', to: agent, kind: 'authorization', body: `Gasto autorizado: hasta ${amount} micro-USD` });
      return summarize(task);
    });
  }

  async function cancel(id: string) {
    return mutate((state) => {
      const task = state.tasks.find((item) => item.id === id);
      if (!task) throw new Error('command_task_not_found');
      if (!active.has(task.status)) throw new Error('command_task_conflict');
      task.status = 'cancelled';
      task.diagnosis = 'cancelled_by_owner';
      task.updatedAt = now();
      return summarize(task);
    });
  }

  function summarize(task: Task) {
    return {
      id: task.id, instruction: task.instruction, status: task.status, diagnosis: task.diagnosis ?? null,
      createdAt: task.createdAt, updatedAt: task.updatedAt, progress: { done: task.cursor, total: task.steps.length },
      requiredMicroUsd: task.requiredMicroUsd, authorizedMicroUsd: task.authorizedMicroUsd, spentMicroUsd: task.spentMicroUsd,
      iterations: task.iterations,
      steps: task.steps.map(({ agent, status, attempts, summary, spentMicroUsd, data }) =>
        ({ agent, status, attempts, summary: summary ?? null, spentMicroUsd, data: data ?? null })),
      artifact: task.artifact ? { sha256: task.artifact.sha256, bytes: task.artifact.bytes } : null,
    };
  }

  async function view() {
    const state = await read();
    const day = state.ledger.days[utcDay(now())] ?? { spentMicroUsd: 0, reservedMicroUsd: 0 };
    return {
      mode, heartbeat: state.heartbeat, limits,
      budgets: { ...budgets, daySpentMicroUsd: day.spentMicroUsd, dayReservedMicroUsd: day.reservedMicroUsd,
        globalSpentMicroUsd: state.ledger.globalSpentMicroUsd, globalReservedMicroUsd: state.ledger.globalReservedMicroUsd },
      agents: Object.entries(executorAgents).map(([agent, info]) => ({ agent, ...info,
        connected: !info.requiresAi || typeof options.aiHandlers?.[agent as ExecutorAgent] === 'function' })),
      tasks: state.tasks.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map(summarize),
      messages: state.messages.slice(-100),
    };
  }

  async function artifact(id: string) {
    if (!idPattern.test(id)) return null;
    const state = await read();
    const task = state.tasks.find((item) => item.id === id);
    if (!task?.artifact) return null;
    const html = await readArtifactFile(id);
    if (html === null || createHash('sha256').update(html).digest('hex') !== task.artifact.sha256) return null;
    return html;
  }

  async function readArtifactFile(id: string) {
    let file;
    try {
      file = await open(join(artifacts, id + '.html'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch {
      return null;
    }
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > artifactLimit) return null;
      return await file.readFile('utf8');
    } finally {
      await file.close();
    }
  }

  // ---- Agentes deterministas (sin gasto de API) ----
  const handlers: Record<Exclude<ExecutorAgent, 'research' | 'marketing' | 'studio'>, (context: StepContext) => Promise<StepResult>> = {
    async builder({ task, saveArtifact }) {
      const plan = interpret(task.instruction);
      const files = compile(plan);
      if (inspect(plan, files, []).length) throw new Error('builder_verification_failed');
      const html = bundle(plan, files);
      const saved = await saveArtifact(html, plan);
      return { costMicroUsd: 0, summary: `Página «${clean(plan.title, 80)}» generada (${saved.bytes} bytes)`,
        data: { title: plan.title, sections: plan.sections, products: plan.products.length, sha256: saved.sha256, bytes: saved.bytes } };
    },
    async qa({ task, readArtifact }) {
      if (!task.artifact) throw new Error('qa_no_artifact');
      const html = await readArtifact();
      if (html === null) throw new Error('qa_artifact_missing');
      const digest = createHash('sha256').update(html).digest('hex');
      const expected = bundle(task.artifact.plan, compile(task.artifact.plan));
      const checks = {
        hash: digest === task.artifact.sha256,
        rebuild: createHash('sha256').update(expected).digest('hex') === digest,
        csp: html.includes('Content-Security-Policy'),
        language: html.includes('lang="es"'),
        externalScripts: !/<script[^>]+src=/i.test(html),
      };
      const passed = Object.values(checks).every(Boolean);
      if (!passed) throw new Error('qa_checks_failed');
      return { costMicroUsd: 0, summary: 'QA aprobado: hash, recompilación, CSP, español y sin scripts externos', data: checks };
    },
    async guard() {
      const security = options.observations?.security?.() ?? null;
      const usage = options.observations?.usage?.() ?? null;
      const alerts = security?.alerts?.map((alert) => clean(String(alert.type), 40)) ?? null;
      const tokens = usage?.providerUsage?.reduce((sum, item) => sum + item.reportedInputTokens + item.reportedOutputTokens, 0) ?? null;
      return { costMicroUsd: 0,
        summary: `GUARD: ${alerts === null ? 'monitor de seguridad apagado' : alerts.length + ' alertas'}; ` +
          `${usage === null ? 'monitor de uso apagado' : (usage.rows?.length ?? 0) + ' usuarios observados'}`,
        data: { alerts, securityCounts: security?.counts ?? null, observedUsers: usage ? usage.rows?.length ?? 0 : null,
          reportedTokens: tokens, scope: 'process', durable: false } };
    },
    async finance({ overview }) {
      const data = await overview();
      return { costMicroUsd: 0, summary: `FINANCE: gasto hoy ${data.daySpentMicroUsd} µUSD de ${data.dayMicroUsd}; ` +
        `global ${data.globalSpentMicroUsd} µUSD de ${data.globalMicroUsd}`, data };
    },
    async memory({ task, messages }) {
      const context = messages.filter((message) => message.taskId === task.id && message.kind === 'result');
      return { costMicroUsd: 0, summary: `MEMORY: ${context.length} resultados previos consolidados`,
        data: { results: context.map((message) => ({ from: message.from, body: message.body })) } };
    },
  };

  async function overview() {
    const state = await read();
    const today = utcDay(now());
    const day = state.ledger.days[today] ?? { spentMicroUsd: 0, reservedMicroUsd: 0 };
    const tasksToday = state.tasks.filter((task) => utcDay(task.createdAt) === today);
    const count = (status: TaskStatus) => tasksToday.filter((task) => task.status === status).length;
    return { day: today, dayMicroUsd: budgets.dayMicroUsd, daySpentMicroUsd: day.spentMicroUsd,
      globalMicroUsd: budgets.globalMicroUsd, globalSpentMicroUsd: state.ledger.globalSpentMicroUsd,
      taskMicroUsd: budgets.taskMicroUsd, tasksToday: tasksToday.length, completed: count('completed'),
      failed: count('failed'), awaitingSpend: count('awaiting_spend_authorization'), queued: count('queued') };
  }

  async function heartbeat(outcome: string, taskId?: string) {
    await mutate((state) => { state.heartbeat = { at: now(), outcome, taskId }; });
  }

  /** Ejecuta como máximo una tarea. Nunca se solapa consigo mismo. */
  async function tick() {
    if (ticking) return { outcome: 'busy' };
    ticking = true;
    let temporary: (() => Promise<void>) | undefined;
    try {
      if (!lease) {
        // Sin arranque, solo se ejecuta si ningún otro proceso tiene el ejecutor.
        await privateDirectory(root);
        try {
          temporary = await acquireLocalScheduler(join(root, 'lease'));
        } catch (error) {
          if ((error as Error).message === 'autonomy_scheduler_locked') return { outcome: 'standby' };
          throw error;
        }
      }
      if (await options.halted()) {
        await heartbeat('paused');
        return { outcome: 'paused' };
      }
      const picked = await mutate((state) => {
        // Recuperación: una tarea «running» sin ejecutor vivo vuelve a la cola.
        for (const task of state.tasks) {
          if (task.status !== 'running') continue;
          task.status = 'queued';
          const step = task.steps[task.cursor];
          if (step?.status === 'running') {
            step.status = 'pending';
            if (step.reservedMicroUsd > 0) {
              // Costo real desconocido tras una interrupción: se contabiliza como gastado.
              const day = dayEntry(state);
              day.reservedMicroUsd = Math.max(0, day.reservedMicroUsd - step.reservedMicroUsd);
              day.spentMicroUsd += step.reservedMicroUsd;
              state.ledger.globalReservedMicroUsd = Math.max(0, state.ledger.globalReservedMicroUsd - step.reservedMicroUsd);
              state.ledger.globalSpentMicroUsd += step.reservedMicroUsd;
              step.spentMicroUsd += step.reservedMicroUsd;
              task.spentMicroUsd += step.reservedMicroUsd;
              step.reservedMicroUsd = 0;
              task.diagnosis = 'reservation_unreconciled';
            }
          }
        }
        const task = state.tasks.filter((item) => item.status === 'queued').sort((a, b) => a.createdAt - b.createdAt)[0];
        if (!task) return null;
        task.status = 'running';
        task.deadline ??= now() + limits.taskTimeoutMs;
        task.updatedAt = now();
        return task.id;
      });
      if (!picked) {
        await heartbeat('idle');
        return { outcome: 'idle' };
      }
      const result = await runTask(picked);
      await heartbeat(result, picked);
      return { outcome: result, taskId: picked };
    } catch (error) {
      options.onError?.(/^[a-z_]{3,48}$/.test((error as Error).message) ? (error as Error).message : 'executor_failed');
      return { outcome: 'error' };
    } finally {
      if (temporary) await temporary().catch(() => undefined);
      ticking = false;
    }
  }

  async function finish(id: string, status: TaskStatus, diagnosis?: string) {
    await mutate((state) => {
      const task = state.tasks.find((item) => item.id === id);
      if (!task || task.status !== 'running') return;
      task.status = status;
      task.diagnosis = diagnosis;
      task.updatedAt = now();
      if (status === 'completed') {
        post(state, { taskId: id, from: task.steps[task.steps.length - 1].agent, to: 'command', kind: 'result',
          body: `Tarea completada: ${task.steps.length}/${task.steps.length} pasos verificados` });
      }
    });
    return status;
  }

  async function runTask(id: string): Promise<string> {
    for (;;) {
      if (await options.halted()) {
        await mutate((state) => {
          const task = state.tasks.find((item) => item.id === id);
          if (task?.status === 'running') { task.status = 'queued'; task.updatedAt = now(); }
        });
        return 'paused';
      }
      // Prepara el paso: comprueba cancelación, topes y reserva el gasto (si lo hay).
      const prepared = await mutate((state) => {
        const task = state.tasks.find((item) => item.id === id);
        if (!task || task.status !== 'running') return { stop: task?.status ?? 'missing' } as const;
        if (task.cursor >= task.steps.length) return { done: true } as const;
        if (now() >= (task.deadline ?? Infinity)) return { fail: 'task_timeout' } as const;
        if (task.iterations >= limits.maxIterationsPerTask) return { fail: 'iterations_exhausted' } as const;
        const step = task.steps[task.cursor];
        if (step.attempts >= limits.maxAttemptsPerStep) return { fail: 'attempts_exhausted' } as const;
        const ai = executorAgents[step.agent].requiresAi;
        const quote = ai ? budgets.aiStepQuoteMicroUsd : 0;
        if (ai && !fits(state, task, quote)) return { fail: 'budget_exceeded' } as const;
        if (quote > 0) {
          const day = dayEntry(state);
          day.reservedMicroUsd += quote;
          state.ledger.globalReservedMicroUsd += quote;
          step.reservedMicroUsd = quote;
        }
        step.attempts++;
        task.iterations++;
        step.status = 'running';
        step.startedAt = now();
        task.updatedAt = now();
        const previous = task.cursor > 0 ? task.steps[task.cursor - 1].agent : 'command';
        if (previous !== step.agent) {
          post(state, { taskId: id, from: previous, to: step.agent, kind: previous === 'command' ? 'assign' : 'handoff',
            body: previous === 'command' ? task.instruction : task.steps[task.cursor - 1].summary ?? 'Continúa la tarea' });
        }
        return { task: structuredClone(task), step: structuredClone(step), messages: state.messages.filter((m) => m.taskId === id) };
      });
      if ('stop' in prepared) return String(prepared.stop);
      if ('done' in prepared) return finish(id, 'completed');
      if ('fail' in prepared) return finish(id, 'failed', prepared.fail);

      const { task, step, messages } = prepared;
      const controller = new AbortController();
      const timeout = AbortSignal.timeout(Math.max(1, Math.min(limits.stepTimeoutMs, (task.deadline ?? Infinity) - now())));
      const signal = AbortSignal.any([controller.signal, timeout]);
      const watch = setInterval(() => {
        void (async () => {
          const state = await read();
          const current = state.tasks.find((item) => item.id === id);
          if (current?.status !== 'running' || await options.halted()) controller.abort();
        })().catch(() => controller.abort());
      }, 250);
      watch.unref?.();
      let outcome: StepResult | undefined;
      let failure = '';
      let artifactInfo: Task['artifact'];
      const context: StepContext = {
        task, step, messages, signal, overview,
        saveArtifact: async (html, plan) => {
          const bytes = Buffer.byteLength(html);
          if (bytes > artifactLimit) throw new Error('artifact_too_large');
          await privateDirectory(artifacts);
          const sha256 = createHash('sha256').update(html).digest('hex');
          const tmp = join(artifacts, randomUUID() + '.tmp');
          try {
            await writeFile(tmp, html, { flag: 'wx', mode: 0o600, flush: true });
            await rename(tmp, join(artifacts, id + '.html'));
          } finally {
            await unlink(tmp).catch(() => undefined);
          }
          artifactInfo = { sha256, bytes, plan };
          return { sha256, bytes };
        },
        readArtifact: () => readArtifactFile(id),
      };
      try {
        signal.throwIfAborted();
        const run = executorAgents[step.agent].requiresAi
          ? options.aiHandlers?.[step.agent]
            ? options.aiHandlers[step.agent]!({ ...context, reservedMicroUsd: step.reservedMicroUsd })
            : Promise.reject(new Error('ai_provider_not_connected'))
          : handlers[step.agent as keyof typeof handlers](context);
        outcome = await Promise.race([run, new Promise<never>((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('step_aborted')), { once: true });
        })]);
        if (!outcome || typeof outcome.summary !== 'string' || !Number.isSafeInteger(outcome.costMicroUsd) || outcome.costMicroUsd < 0) {
          throw new Error('step_result_invalid');
        }
      } catch (error) {
        const message = (error as Error).message;
        failure = /^[a-z_]{3,48}$/.test(message) ? message : 'step_failed';
        if (timeout.aborted) failure = 'step_timeout';
      } finally {
        clearInterval(watch);
      }

      const next = await mutate((state) => {
        const current = state.tasks.find((item) => item.id === id);
        if (!current) return 'missing';
        const live = current.steps[current.cursor];
        // Liquidación: libera la reserva y contabiliza solo el costo informado.
        const reserved = live.reservedMicroUsd;
        // Un paso de IA que falla o se interrumpe pudo consumir saldo: se contabiliza la reserva completa.
        const unreconciled = !outcome && reserved > 0 && failure !== 'ai_provider_not_connected';
        const cost = outcome?.costMicroUsd ?? (unreconciled ? reserved : 0);
        const day = dayEntry(state);
        day.reservedMicroUsd = Math.max(0, day.reservedMicroUsd - reserved);
        state.ledger.globalReservedMicroUsd = Math.max(0, state.ledger.globalReservedMicroUsd - reserved);
        day.spentMicroUsd += cost;
        state.ledger.globalSpentMicroUsd += cost;
        live.spentMicroUsd += cost;
        current.spentMicroUsd += cost;
        live.reservedMicroUsd = 0;
        live.finishedAt = now();
        current.updatedAt = now();
        if (cost > reserved) {
          live.status = 'failed';
          if (current.status === 'running') { current.status = 'failed'; current.diagnosis = 'budget_violation'; }
          post(state, { taskId: id, from: live.agent, to: 'command', kind: 'error', body: 'Costo superior a la reserva' });
          return 'failed';
        }
        if (current.status !== 'running') {
          live.status = 'pending';
          return current.status;
        }
        if (failure) {
          live.status = live.attempts >= limits.maxAttemptsPerStep ? 'failed' : 'pending';
          post(state, { taskId: id, from: live.agent, to: 'command', kind: 'error', body: failure });
          if (live.status === 'failed' || failure === 'ai_provider_not_connected') {
            live.status = 'failed';
            current.status = 'failed';
            current.diagnosis = failure;
            return 'failed';
          }
          return 'retry';
        }
        live.status = 'done';
        live.summary = clean(outcome!.summary, 300);
        live.data = outcome!.data;
        if (artifactInfo) current.artifact = artifactInfo;
        post(state, { taskId: id, from: live.agent, to: 'command', kind: 'result', body: live.summary });
        current.cursor++;
        return 'continue';
      });
      if (next === 'failed' || next === 'cancelled' || next === 'missing') return next;
      if (next === 'queued') return 'paused';
    }
  }

  async function start() {
    if (timer || mode === 'running') return mode;
    await privateDirectory(root);
    try {
      lease = await acquireLocalScheduler(join(root, 'lease'));
    } catch (error) {
      if ((error as Error).message !== 'autonomy_scheduler_locked') throw error;
      mode = 'standby';
      return mode;
    }
    mode = 'running';
    timer = setInterval(() => { void tick(); }, limits.intervalMs);
    timer.unref?.();
    void tick();
    return mode;
  }

  async function stop() {
    if (timer) clearInterval(timer);
    timer = undefined;
    while (ticking) await new Promise((done) => setTimeout(done, 20));
    if (lease) await lease();
    lease = undefined;
    mode = 'stopped';
  }

  return { create, authorizeSpend, cancel, view, artifact, tick, start, stop, status: () => mode,
    _readState: read, _readFile: (name: string) => readFile(join(root, name), 'utf8') };
}
