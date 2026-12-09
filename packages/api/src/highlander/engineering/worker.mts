import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import type { Policy } from './repository.mjs';

export type Evidence = { build: number; tests: number | null };
const execute = promisify(execFile);
const image = 'node:24-bookworm-slim';

export function createContainerVerifier(policy: Policy, docker = '/usr/bin/docker', restricted = false) {
  return async (files: Record<string, string>, signal: AbortSignal): Promise<Evidence> => {
    const root = await mkdtemp(join(tmpdir(), 'highlander-engineering-'));
    try {
      await chmod(root, 0o755);
      for (const path of [policy.source, policy.test]) {
        const destination = join(root, path);
        await mkdir(dirname(destination), { recursive: true, mode: 0o755 });
        await writeFile(destination, files[path], { flag: 'wx', mode: 0o644 });
      }
      const config = await mkdtemp(join(tmpdir(), 'highlander-docker-config-'));
      try {
        const env = { PATH: '/usr/bin:/bin', DOCKER_CONFIG: config };
        async function command(args: string[]) {
          signal.throwIfAborted();
          const name = 'highlander-engineering-' + randomUUID();
          try {
            await execute(docker, ['run', '--rm', '--pull=never', '--init', '--name=' + name,
              '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
              '--user=65532:65532', '--pids-limit=64', '--memory=256m', '--cpus=1',
              '--tmpfs=/tmp:rw,nosuid,nodev,noexec,size=8m', '--mount',
              'type=bind,source=' + root + ',target=/project,readonly', '--workdir=/project',
              '--entrypoint=/usr/bin/timeout', image, '8s', 'node', ...args,
            ], { env, signal, timeout: 12_000, maxBuffer: 8192 });
            return 0;
          } catch (error) {
            signal.throwIfAborted();
            const failure = error as { code?: string | number; killed?: boolean; signal?: string | null };
            if (failure.code !== 1 || failure.killed || failure.signal) throw new Error('isolated_runner_unavailable');
            return 1;
          } finally {
            await execute(docker, ['rm', '-f', name], { env, timeout: 3000, maxBuffer: 4096 }).catch(() => undefined);
          }
        }
        const build = await command(['--check', policy.source]);
        return { build, tests: build === 0 ? await command([...(restricted ? ['--permission', '--allow-fs-read=/project'] : []), '--test', ...(restricted ? ['--test-isolation=none'] : []), policy.test]) : null };
      } finally {
        await rm(config, { recursive: true, force: true });
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };
}
