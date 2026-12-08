import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import type { Ticket } from './queue.mjs';

export const maxPilotMicroUsd = 10_000;
export type PilotPermit = {
  consent: 'AUTHORIZED_SINGLE_SYNTHETIC_TRIAL';
  provider: 'groq' | 'openrouter'; model: string;
  jobId: string; owner: string; tenant: string | null; revision: string; instructionSha256: string;
  expiresAt: number; maxMicroUsd: number; inputRate: number; outputRate: number;
  providerHardCapConfirmed: true;
  dedicatedKeyConfirmed?: boolean;
};

export const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export function verifyPermit(permit: PilotPermit, ticket: Ticket, revision: string, now = Date.now()) {
  if (!permit || permit.consent !== 'AUTHORIZED_SINGLE_SYNTHETIC_TRIAL' ||
      !['groq', 'openrouter'].includes(permit.provider) ||
      typeof permit.model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{1,100}$/.test(permit.model) ||
      permit.jobId !== ticket.id || permit.owner !== ticket.owner.user || permit.tenant !== ticket.owner.tenant ||
      permit.revision !== revision || permit.instructionSha256 !== digest(ticket.instruction) ||
      !Number.isSafeInteger(permit.expiresAt) || permit.expiresAt <= now || permit.expiresAt > now + 3_600_000 ||
      ![permit.maxMicroUsd, permit.inputRate, permit.outputRate].every((number) =>
        Number.isSafeInteger(number) && number > 0) || permit.maxMicroUsd > maxPilotMicroUsd ||
      permit.providerHardCapConfirmed !== true) throw new Error('engineering_pilot_not_authorized');
}

/** An ambiguous or partial marker fails closed. There is no automatic reset. */
export async function claimPilot(directory: string, permit: PilotPermit) {
  const path = join(directory, '.single-trial');
  const claim = digest(JSON.stringify(permit));
  try {
    const handle = await open(path, 'wx', 0o600);
    try {
      await handle.writeFile(claim);
      await handle.sync();
      const dir = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY);
      try { await dir.sync(); } finally { await dir.close(); }
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size !== 64 || (stat.mode & 0o077) !== 0 ||
          await handle.readFile('utf8') !== claim) throw new Error('engineering_pilot_already_claimed');
    } finally {
      await handle.close();
    }
  }
}
