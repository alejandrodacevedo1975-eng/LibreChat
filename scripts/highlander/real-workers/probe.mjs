import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

const run = promisify(execFile);
const workers = ['openhands', 'openmanus', 'agent-reach'];

export async function probeWorker(worker) {
  if (!workers.includes(worker)) throw new Error('worker_profile_invalid');
  const name = 'highlander-probe-' + randomUUID();
  const env = { PATH: '/usr/bin:/bin' };
  try {
    const { stdout } = await run('/usr/bin/docker', [
      'run', '--name', name, '--rm', '--pull=never', '--init', '--network=none',
      '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--user=65532:65532', '--pids-limit=64', '--memory=512m', '--cpus=1',
      '--tmpfs=/tmp:rw,nosuid,nodev,noexec,size=64m', 'highlander-profile-' + worker,
    ], { env, timeout: 35_000, maxBuffer: 131_072 });
    return stdout;
  } finally {
    await run('/usr/bin/docker', ['rm', '--force', name], { env, timeout: 6_000 }).catch(() => undefined);
  }
}

try {
  process.stdout.write(await probeWorker(process.argv[2]));
} catch (error) {
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 1;
}
