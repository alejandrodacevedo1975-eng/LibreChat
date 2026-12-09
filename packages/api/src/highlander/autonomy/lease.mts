import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export async function acquireLocalScheduler(directory: string) {
  if (process.platform !== 'linux') throw new Error('autonomy_linux_required');
  const root = resolve(directory);
  await mkdir(root, { recursive: true, mode: 0o700 });
  const info = await lstat(root);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0 || (await realpath(root)) !== root) {
    throw new Error('autonomy_private_directory_required');
  }
  const file = await open(
    join(root, '.scheduler'),
    constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    0o600,
  );
  try {
    const stat = await file.stat();
    if (!stat.isFile() || (stat.mode & 0o077) !== 0) throw new Error('autonomy_invalid_lease');
    // flock takes the lock on the shared open file description. The parent keeps it until exit.
    await new Promise<void>((resolveLock, reject) => {
      const worker = spawn('/usr/bin/flock', ['--exclusive', '--nonblock', '3'], {
        stdio: ['ignore', 'ignore', 'ignore', file.fd],
        env: {},
        signal: AbortSignal.timeout(1_000),
      });
      worker.once('error', reject);
      worker.once('exit', (code) => {
        if (code === 0) resolveLock();
        else reject(new Error('autonomy_scheduler_locked'));
      });
    });
    return () => file.close();
  } catch (error) {
    await file.close();
    throw error;
  }
}
