import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import finance from '../../api/server/services/Highlander/guardFinance.js';
import { acquireLocalScheduler } from '../../packages/api/src/highlander/autonomy/lease.mts';
import { createJobMemory } from '../../packages/api/src/highlander/autonomy/memory.mts';
import { createNexusCore } from '../../packages/api/src/highlander/autonomy/nexus.mts';
import { runNexusContainer } from './nexus-worker.mjs';

async function loadFixture(path) {
  if (!path || !isAbsolute(path)) throw new Error('nexus_fixture_path_invalid');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || (info.mode & 0o077) !== 0 || info.size > 32768) {
      throw new Error('nexus_fixture_invalid');
    }
    return JSON.parse(await file.readFile('utf8'));
  } finally {
    await file.close();
  }
}

async function main() {
  const [, , directory, id, fixturePath] = process.argv;
  if (!directory || !isAbsolute(directory)) throw new Error('nexus_memory_required');
  const { owner, kind, topic, fixtures } = await loadFixture(fixturePath);
  if (!owner || typeof owner.user !== 'string' || typeof owner.tenant !== 'string') {
    throw new Error('nexus_owner_required');
  }
  const release = await acquireLocalScheduler(directory);
  const stop = new AbortController();
  const cancel = () => stop.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    const memory = createJobMemory(directory);
    const zero = { cap: 0, spent: 0, reserved: 0 };
    const scopes = { userDay: zero, userMonth: zero, platformDay: zero, platformMonth: zero };
    const handle = createNexusCore({
      // The process owns the directory flock through the whole mission.
      memory: { ...memory, withJob: (_job, action) => action() },
      guard: (principal) => principal.user === owner.user && principal.tenant === owner.tenant,
      finance: () => finance.checkBudget({ quote: 0, scopes }).allowed,
      runOffline: (request, signal) => runNexusContainer({ ...request, fixtures }, signal),
    });
    const result = await handle(id, owner, kind, topic, stop.signal);
    console.log(JSON.stringify(result));
    if (result.status !== 'completed') process.exitCode = 1;
  } finally {
    process.removeListener('SIGINT', cancel);
    process.removeListener('SIGTERM', cancel);
    await release();
  }
}

main().catch((error) => {
  console.error(/^[a-z_]{3,48}$/.test(error.message) ? error.message : 'nexus_operation_failed');
  process.exitCode = 1;
});
