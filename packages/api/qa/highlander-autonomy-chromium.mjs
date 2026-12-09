import { execFile } from 'node:child_process';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export async function dumpOfflineDom(html) {
  const directory = await mkdtemp('/tmp/highlander-browser-');
  try {
    // Chromium runs under a separate UID. The mount contains only a synthetic fixture.
    await chmod(directory, 0o755);
    await writeFile(join(directory, 'index.html'), html, { mode: 0o644 });
    const { stdout, stderr } = await run('docker', [
      'run', '--rm', '--pull=never', '--init', '--network=none', '--read-only', '--cap-drop=ALL',
      '--security-opt=no-new-privileges', '--pids-limit=128', '--memory=512m', '--cpus=1',
      '--tmpfs=/tmp:rw,nosuid,nodev,size=192m', '--volume', directory + ':/fixture:ro',
      'highlander-builder-browser', '--headless', '--no-sandbox', '--disable-dev-shm-usage',
      '--disable-background-networking', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND',
      '--no-first-run', '--user-data-dir=/tmp/chromium',
      '--dump-dom', 'file:///fixture/index.html',
    ], { timeout: 30_000, maxBuffer: 256_000 });
    if (!stdout.trim()) {
      throw new Error('Offline Chromium returned no DOM. Browser diagnostics: ' + stderr.slice(-2500));
    }
    return stdout;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
