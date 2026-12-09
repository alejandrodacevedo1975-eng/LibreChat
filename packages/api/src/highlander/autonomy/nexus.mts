import type { createJobMemory } from './memory.mjs';

type Kind = 'marketing' | 'research';
type Owner = { user: string; tenant: string };
type Evidence = {
  review?: { objective_met?: boolean; final_status?: string; missing_checks?: unknown[] };
  result?: {
    top_videos?: { url?: string }[];
    deep_analysis?: { success?: boolean; video?: {url?: string} }[];
    ideas?: { ideas?: { title?: string }[] };
    reasoning?: { opportunities?: unknown[] };
    sources?: { success?: boolean; content?: string; url?: string }[];
  };
};
type Job = {
  id: string; owner: Owner; kind: Kind; topic: string;
  status: 'planned' | 'building' | 'completed' | 'failed' | 'cancelled';
  deadline: number; attempts: number; faults: string[]; result?: Evidence;
};
type Options = {
  memory: ReturnType<typeof createJobMemory<Job>>;
  guard: (owner: Owner) => boolean;
  finance: () => boolean;
  runOffline: (request: { kind: Kind; topic: string; attempt: number; previous?: string }, signal: AbortSignal)
    => Promise<Evidence>;
};

export const nexusBridgeTargets = Object.freeze({ openmanus: 'BUILDER', openhands: 'ENGINEERING' });

function validEvidence(kind: Kind, evidence: Evidence) {
  const data = evidence?.result;
  const review = evidence?.review;
  if (review?.objective_met !== true || review.final_status !== 'completed' ||
      !Array.isArray(review.missing_checks) || review.missing_checks.length ||
      !Array.isArray(data?.reasoning?.opportunities)) return false;
  if (kind === 'research') {
    return Array.isArray(data.sources) && data.sources.length > 0 &&
      data.sources.every((source) => source.success && source.url?.startsWith('https://example.invalid/') &&
        typeof source.content === 'string' && source.content.trim().length > 0);
  }
  return Array.isArray(data.top_videos) && data.top_videos.length > 0 &&
    data.top_videos.every((item) => item.url?.startsWith('https://www.youtube.com/watch?')) &&
    Array.isArray(data.deep_analysis) && data.deep_analysis.some((item) =>
      item.success && data.top_videos?.some((video) => video.url === item.video?.url)) &&
    Array.isArray(data.ideas?.ideas) && data.ideas.ideas.some((idea) => idea.title?.trim());
}

export function createNexusCore({ memory, guard, finance, runOffline }: Options) {
  return async (id: string, owner: Owner, kind: Kind, topic: string, external?: AbortSignal) => {
    if (!guard(owner) || !owner.user || !owner.tenant || !['marketing', 'research'].includes(kind) ||
        typeof topic !== 'string' || !topic.trim() || Buffer.byteLength(topic) > 500) {
      throw new Error('nexus_guard_denied');
    }
    return memory.withJob(id, async () => {
      const saved = await memory.load(id);
      if (saved && (saved.owner.user !== owner.user || saved.owner.tenant !== owner.tenant ||
          saved.kind !== kind || saved.topic !== topic)) throw new Error('nexus_job_unavailable');
      const job: Job = saved ?? { id, owner: { ...owner }, kind, topic, status: 'planned', deadline: Date.now() + 55_000, attempts: 0, faults: [] };
      if (['completed', 'failed', 'cancelled'].includes(job.status)) return job;
      const timeout = AbortSignal.timeout(Math.max(1, job.deadline - Date.now()));
      const signal = external ? AbortSignal.any([external, timeout]) : timeout;
      while (job.attempts < 2) {
        if (Date.now() >= job.deadline || signal.aborted || !guard(owner) || !finance()) {
          job.status = external?.aborted ? 'cancelled' : 'failed';
          if (!external?.aborted) job.faults.push('nexus_policy_or_time_denied');
          await memory.save(job);
          return job;
        }
        job.attempts++;
        job.status = 'building';
        await memory.save(job);
        try {
          const evidence = await runOffline({
            kind, topic, attempt: job.attempts, previous: job.faults[job.faults.length - 1],
          }, signal);
          signal.throwIfAborted();
          if (!validEvidence(kind, evidence)) {
            job.faults.push('nexus_qa_rejected');
          } else {
            job.result = evidence;
            job.status = 'completed';
            await memory.save(job);
            return job;
          }
        } catch {
          if (signal.aborted) {
            job.status = external?.aborted ? 'cancelled' : 'failed';
            if (!external?.aborted) job.faults.push('nexus_timeout');
            await memory.save(job);
            return job;
          }
          job.faults.push('nexus_worker_failed');
        }
        await memory.save(job);
      }
      job.status = 'failed';
      await memory.save(job);
      return job;
    });
  };
}
