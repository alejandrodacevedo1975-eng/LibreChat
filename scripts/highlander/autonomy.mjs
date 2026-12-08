import { constants } from 'node:fs';
import { open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import finance from '../../api/server/services/Highlander/guardFinance.js';
import { createCore } from '../../packages/api/src/highlander/autonomy/core.mts';
import { createJobMemory } from '../../packages/api/src/highlander/autonomy/memory.mts';

export async function main(args, io = console) {
  const [command, directory, argument, ...extra] = args;
  if (!['start', 'resume'].includes(command) || !directory || !argument || extra.length) {
    io.error('Uso: node scripts/highlander/autonomy.mjs start|resume DIRECTORIO INSTRUCCIÓN|ID');
    return 2;
  }

  const principal = Object.freeze({ user: 'fixture-user', tenant: 'fixture-tenant' });
  const zero = { cap: 0, spent: 0, reserved: 0 };
  const scopes = { userDay: zero, userMonth: zero, platformDay: zero, platformMonth: zero };
  const core = createCore({
    memory: createJobMemory(directory),
    authorize: (identity) => identity.user === principal.user && identity.tenant === principal.tenant,
    checkBudget: () => finance.checkBudget({ quote: 0, scopes }).allowed,
  });
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  try {
    const job = await core[command](argument, principal, controller.signal);
    const { artifact, ...summary } = job;
    if (artifact) {
      const output = join(directory, `${job.id}.cjs`);
      try {
        await writeFile(output, artifact, { mode: 0o600, flag: 'wx' });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        const existing = await open(output, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
          const stat = await existing.stat();
          if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size !== Buffer.byteLength(artifact) ||
              (await existing.readFile('utf8')) !== artifact) {
            throw new Error('artifact_path_conflict');
          }
        } finally {
          await existing.close();
        }
      }
      io.log(JSON.stringify({ ...summary, output }));
      return 0;
    } else {
      io.log(JSON.stringify(summary));
      return 1;
    }
  } catch (error) {
    io.error(error.message);
    return 1;
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
