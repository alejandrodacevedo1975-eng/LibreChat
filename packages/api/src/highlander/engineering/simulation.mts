import { createHash } from 'node:crypto';
import type { Engine } from './engines.mjs';

type Replay = {
  instruction: string;
  analysis: string;
  proposals: { path: string; replacement: string }[];
  review: { accept: boolean; reason: string };
};

export function prepareSimulation(value: unknown) {
  if (!value || typeof value !== 'object') throw new Error('engineering_simulation_invalid');
  const data = value as Replay;
  if (typeof data.instruction !== 'string' || !data.instruction.trim() || data.instruction.length > 500 ||
      typeof data.analysis !== 'string' || !data.analysis.trim() || data.analysis.length > 2000 ||
      !Array.isArray(data.proposals) || !data.proposals.length || data.proposals.length > 2 ||
      data.proposals.some((item) => !item || typeof item.path !== 'string' || item.path.length > 100 ||
        typeof item.replacement !== 'string' || Buffer.byteLength(item.replacement) > 8192) ||
      typeof data.review?.accept !== 'boolean' || typeof data.review?.reason !== 'string' ||
      data.review.reason.length > 2000) throw new Error('engineering_simulation_invalid');
  const replay: Replay = structuredClone(data);
  const engine = (id: string, roles: Engine['roles']): Engine => ({
    id, tier: 'open', roles, inputRate: 0, outputRate: 0,
    async invoke(prompt, maxOutput, signal) {
      signal.throwIfAborted();
      const request = JSON.parse(prompt);
      const output = request.role === 'analyze' ? { summary: replay.analysis } :
        request.role === 'review' ? replay.review : replay.proposals[request.attempt - 1];
      if (!output) throw new Error('engineering_simulation_exhausted');
      const text = JSON.stringify(output);
      const usage = { input: Buffer.byteLength(prompt), output: Buffer.byteLength(text) };
      if (usage.output > maxOutput) throw new Error('engineering_simulation_output_limit');
      return { text, usage, provenance: 'simulation' };
    },
  });
  return {
    id: 'replay-' + createHash('sha256').update(JSON.stringify(replay)).digest('hex'),
    instruction: replay.instruction,
    engines: [engine('simulated-author', ['analyze', 'build']), engine('simulated-reviewer', ['review'])],
  };
}
