import { setImmediate as yieldTurn } from 'node:timers/promises';
import type { Diagnostic, ProjectFiles, ProjectPlan, Section, createProjectBuilder } from './project.mjs';
import type * as Web from './web.mjs';
import type { createJobMemory } from './memory.mjs';

interface Principal { user: string; tenant: string | null }
type Status = 'planned' | 'building' | 'verifying' | 'completed' | 'failed' | 'cancelled';
interface Job {
  id: string;
  scope: string;
  owner: Principal;
  instruction: string;
  status: Status;
  createdAt: number;
  deadline: number;
  attempts: number;
  html?: string;
  project?: {
    id: string;
    revision: number;
    parentId?: string;
    mode?: 'revise' | 'continue';
    plan?: ProjectPlan;
    required: Section[];
    files?: ProjectFiles;
    diagnostics: Diagnostic[];
  };
}

interface Options {
  memory: ReturnType<typeof createJobMemory<Job>>;
  web: typeof Web;
  projectBuilder?: ReturnType<typeof createProjectBuilder>;
  dynamic?: boolean;
  authorize: (principal: Principal) => boolean;
  checkBudget: () => boolean;
  reportError: () => void;
}

const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const validId = (value: string) => value.length === 36 && idPattern.test(value);
const active = (job: Job) => ['planned', 'building', 'verifying'].includes(job.status);
const summary = ({ id, status, scope, project }: Job) => ({
  id, status, scope,
  ...(project ? { projectId: project.id, revision: project.revision, diagnostics: project.diagnostics } : {}),
});
const maxRecords = 128;

export function createAutonomyChat({
  memory, web, projectBuilder, dynamic = false, authorize, checkBudget, reportError,
}: Options) {
  const { buildWeb, planWeb, verifyWeb } = web;
  // The pilot runs one scheduler per private directory. All mutations use this queue.
  let tail: Promise<object | undefined> = Promise.resolve(undefined);
  let running = false;
  let wakeRequested = false;

  function serialize<T extends object | undefined>(operation: () => Promise<T>) {
    const next = tail.then(operation);
    tail = next.catch(() => undefined);
    return next;
  }

  function owns(job: Job, principal: Principal) {
    return job.owner.user === principal.user && job.owner.tenant === principal.tenant;
  }

  async function stepProject(job: Job) {
    const project = job.project;
    if (!project || !projectBuilder) throw new Error('project_builder_unavailable');
    if (job.status === 'planned') {
      const parent = project.parentId ? await memory.load(project.parentId) : null;
      const previous = parent?.project?.plan;
      project.plan = project.mode === 'continue' && previous
        ? previous : projectBuilder.plan(job.instruction, previous);
      project.required = [...project.plan.sections];
      job.status = 'building';
    } else if (job.status === 'building' && project.plan) {
      job.attempts++;
      project.files = projectBuilder.build(project.plan, project.diagnostics);
      job.status = 'verifying';
    } else if (project.plan && project.files) {
      const diagnostics = projectBuilder.inspect(project.plan, project.files, project.required);
      if (diagnostics.length === 0) {
        job.status = 'completed';
        return;
      }
      project.diagnostics = diagnostics;
      delete project.files;
      job.status = job.attempts < 2 ? 'building' : 'failed';
    } else {
      job.status = 'failed';
    }
  }

  async function step() {
    const job = (await memory.listPending()).sort((a, b) => a.createdAt - b.createdAt)[0];
    if (!job) return undefined;
    if (!authorize(job.owner) || !checkBudget() || Date.now() >= job.deadline) {
      job.status = 'failed';
      delete job.html;
      if (job.project) delete job.project.files;
    } else if (job.project) {
      try {
        await stepProject(job);
      } catch {
        delete job.project.files;
        job.project.diagnostics = ['build_error'];
        job.status = job.project.plan && job.attempts > 0 && job.attempts < 2 ? 'building' : 'failed';
      }
    } else if (job.status === 'planned') {
      job.status = 'building';
    } else if (job.status === 'building') {
      job.attempts++;
      job.html = buildWeb(planWeb(job.instruction));
      job.status = 'verifying';
    } else if (job.html && verifyWeb(planWeb(job.instruction), job.html)) {
      job.status = 'completed';
    } else {
      delete job.html;
      job.status = job.attempts < 2 ? 'building' : 'failed';
    }
    await memory.save(job);
    return job;
  }

  async function drain() {
    try {
      do {
        wakeRequested = false;
        while (await serialize(step)) await yieldTurn();
      } while (wakeRequested);
    } catch {
      reportError();
    } finally {
      running = false;
    }
  }

  function recover() {
    wakeRequested = true;
    if (running) return;
    running = true;
    void drain();
  }

  return {
    recover,
    async start(
      principal: Principal, scope: string, instruction: string, id: string,
      parentId?: string, mode?: 'revise' | 'continue',
    ) {
      if (!authorize(principal)) return { status: 403 as const };
      if (
        typeof instruction !== 'string' || (mode !== 'continue' && !instruction.trim()) || instruction.length > 500 ||
        typeof scope !== 'string' || (scope !== 'new' && !validId(scope)) ||
        typeof id !== 'string' || !validId(id) ||
        (parentId !== undefined && (typeof parentId !== 'string' || !validId(parentId))) ||
        (mode !== undefined && (mode !== 'revise' && mode !== 'continue')) ||
        (!!parentId !== !!mode) || (mode !== undefined && (!dynamic || !projectBuilder))
      ) return { status: 400 as const };

      const result = await serialize(async () => {
        const parent = parentId ? await memory.load(parentId) : null;
        if (parentId && (!parent || !owns(parent, principal) || parent.scope !== scope || !parent.project)) {
          return { status: 404 as const };
        }
        if (parent && (mode === 'revise' ? parent.status !== 'completed' : !['failed', 'cancelled'].includes(parent.status))) {
          return { status: 409 as const };
        }
        const requestInstruction = mode === 'continue' && parent ? parent.instruction : instruction;
        const existing = await memory.load(id);
        if (existing) {
          if (
            !owns(existing, principal) || existing.scope !== scope || existing.instruction !== requestInstruction ||
            existing.project?.parentId !== parentId || existing.project?.mode !== mode
          ) {
            return { status: 409 as const };
          }
          return { status: 202 as const, job: summary(existing) };
        }

        const now = Date.now();
        const jobs = await memory.list();
        if (
          !checkBudget() || jobs.length >= maxRecords || jobs.some((job) => active(job) && owns(job, principal)) ||
          jobs.filter((job) => owns(job, principal) && now - job.createdAt < 60_000).length >= 3
        ) return { status: 429 as const };
        const job: Job = {
          id, owner: { ...principal }, scope, instruction: requestInstruction, status: 'planned',
          createdAt: now, deadline: now + 30_000, attempts: 0,
          ...(dynamic && projectBuilder ? { project: {
            id: parent?.project?.id ?? id,
            revision: 1 + Math.max(0, ...jobs.filter((job) =>
              parent?.project && job.project?.id === parent.project.id && owns(job, principal),
            ).map((job) => job.project?.revision ?? 0)),
            parentId, mode, required: [], diagnostics: [],
          } } : {}),
        };
        await memory.save(job);
        return { status: 202 as const, job: summary(job) };
      });
      if (result.status === 202) recover();
      return result;
    },

    async latest(principal: Principal, scope: string) {
      if (!authorize(principal)) return null;
      const jobs = await serialize(() => memory.list());
      const latest = jobs.filter((job) => job.scope === scope && owns(job, principal))
        .sort((a, b) => b.createdAt - a.createdAt)[0];
      return latest ? summary(latest) : null;
    },

    async get(principal: Principal, id: string, action: 'status' | 'cancel' | 'artifact' | 'versions' | 'files') {
      if (!authorize(principal) || !validId(id)) return { status: 404 as const };
      return serialize(async () => {
        const job = await memory.load(id);
        if (!job || !owns(job, principal)) return { status: 404 as const };
        if (action === 'versions') {
          if (!job.project) return { status: 404 as const };
          const versions = (await memory.list()).filter((record) =>
            owns(record, principal) && record.project?.id === job.project?.id,
          ).map(summary).sort((first, second) => (second.revision ?? 0) - (first.revision ?? 0));
          return { status: 200 as const, versions };
        }
        if ((action === 'artifact' || action === 'files') && job.project) {
          const { plan, files, required } = job.project;
          if (!projectBuilder || job.status !== 'completed' || !plan || !files ||
              projectBuilder.inspect(plan, files, required).length) return { status: 404 as const };
          if (action === 'files') return { status: 200 as const, files };
          return { status: 200 as const, html: projectBuilder.bundle(plan, files) };
        }
        if (action === 'files') return { status: 404 as const };
        if (action === 'artifact') {
          if (job.status !== 'completed' || !job.html || !verifyWeb(planWeb(job.instruction), job.html)) {
            return { status: 404 as const };
          }
          return { status: 200 as const, html: job.html };
        }
        if (action === 'cancel' && active(job)) {
          job.status = 'cancelled';
          delete job.html;
          if (job.project) delete job.project.files;
          await memory.save(job);
        }
        return { status: 200 as const, job: summary(job) };
      });
    },
  };
}

