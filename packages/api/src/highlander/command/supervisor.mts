import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

const tools = ['panel', 'report', 'users', 'usage', 'agents', 'missions',
  'incidents', 'authorizations', 'propose', 'assign'] as const;
type Tool = (typeof tools)[number];
type Grant = {
  id: string; tenant: string | null; sha256?: string; issuedAt?: number; expiresAt?: number;
  renewalKey?: string;
  tools: Tool[];
  presets?: Record<string, { instruction: string; agents: string[] }>;
};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const names = ['engineering', 'builder', 'marketing', 'research'];

export const renewableReadTools = ['panel', 'agents', 'report'] as const;

export function supervisorAssertion(key: string, tool: string, now = Date.now()) {
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('command_assertion_key_invalid');
  const minute = Math.floor(now / 60_000);
  const mac = createHmac('sha256', Buffer.from(key, 'hex')).update(`highlander-command:v1:${minute}:${tool}`).digest('hex');
  return `Bearer r1.${minute}.${mac}`;
}

export async function authenticateSupervisor(
  path: string, authorization: string, now = Date.now(), tool = '',
): Promise<Grant | null> {
  const token = /^Bearer ([0-9a-f]{64})$/.exec(authorization)?.[1];
  const assertion = /^Bearer r1\.(\d{1,12})\.([0-9a-f]{64})$/.exec(authorization);
  if ((!token && !assertion) || !isAbsolute(path)) return null;
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > 16_384) return null;
    const grant: Grant = JSON.parse(await file.readFile('utf8'));
    if (!grant || typeof grant.id !== 'string' || !/^[\w-]{1,100}$/.test(grant.id) ||
        !Array.isArray(grant.tools) || !grant.tools.length || !grant.tools.every((item) => tools.includes(item))) return null;
    if (grant.renewalKey !== undefined) {
      if (!assertion || typeof grant.renewalKey !== 'string' || !/^[0-9a-f]{64}$/.test(grant.renewalKey) ||
          !grant.tools.every((item) => renewableReadTools.some((readTool) => readTool === item)) ||
          !grant.tools.includes(tool as Tool)) return null;
      const minute = Number(assertion[1]);
      const current = Math.floor(now / 60_000);
      if (minute !== current && minute !== current - 1) return null;
      const expected = supervisorAssertion(grant.renewalKey, tool, minute * 60_000);
      if (authorization.length !== expected.length ||
          !timingSafeEqual(Buffer.from(authorization), Buffer.from(expected))) return null;
      return { id: grant.id, tenant: grant.tenant, tools: grant.tools };
    }
    if (!token || typeof grant.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(grant.sha256) ||
        typeof grant.issuedAt !== 'number' || typeof grant.expiresAt !== 'number' ||
        !Number.isSafeInteger(grant.issuedAt) || !Number.isSafeInteger(grant.expiresAt) ||
        grant.issuedAt > now || now >= grant.expiresAt || grant.expiresAt - grant.issuedAt > 3_600_000) return null;
    const digest = createHash('sha256').update(token).digest();
    return timingSafeEqual(digest, Buffer.from(grant.sha256, 'hex'))
      ? { id: grant.id, tenant: grant.tenant, tools: grant.tools, presets: grant.presets } : null;
  } finally {
    await file.close();
  }
}

export function supervisorTool(grant: Grant, tool: string, input: Record<string, unknown>) {
  if (!grant.tools.includes(tool as Tool)) throw new Error('command_denied');
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('command_invalid');
  const keys = Object.keys(input);
  if (tool === 'assign') {
    const { id, preset } = input;
    if (keys.length !== 2 || typeof id !== 'string' || !uuid.test(id) || typeof preset !== 'string' ||
        !grant.presets || !Object.hasOwn(grant.presets, preset)) throw new Error('command_invalid');
    const approved = grant.presets[preset];
    if (!approved || typeof approved.instruction !== 'string' || !approved.instruction.trim() ||
        Buffer.byteLength(approved.instruction) > 500 || !Array.isArray(approved.agents) ||
        !approved.agents.length || new Set(approved.agents).size !== approved.agents.length ||
        !approved.agents.every((agent) => names.includes(agent))) throw new Error('command_invalid');
    return { kind: 'assign' as const, id, instruction: approved.instruction, agents: approved.agents };
  }
  if (tool === 'propose') {
    if (keys.length !== 2 || typeof input.domain !== 'string' || typeof input.summary !== 'string') {
      throw new Error('command_invalid');
    }
    return { kind: 'propose' as const, domain: input.domain, summary: input.summary };
  }
  if (keys.length) throw new Error('command_invalid');
  return { kind: 'read' as const, tool };
}
