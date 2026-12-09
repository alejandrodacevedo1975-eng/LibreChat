import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('./nexus', import.meta.url));

export async function runNexusContainer(request, signal) {
  const argument = JSON.stringify(request);
  if (Buffer.byteLength(argument) > 32_768) throw new Error('nexus_fixture_limit');
  const { stdout } = await exec('/usr/bin/docker', [
    'run', '--rm', '--pull=never', '--init', '--network=none', '--read-only', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--user=65532:65532', '--pids-limit=32', '--memory=128m',
    '--cpus=1', '--tmpfs=/tmp:rw,nosuid,nodev,noexec,size=8m', '--mount',
    'type=bind,source=' + root + ',target=/fixture,readonly', '--workdir=/fixture',
    'python:3.12-slim', 'timeout', '12s', 'python', '-B', 'mission.py', argument,
  ], { signal, timeout: 18_000, maxBuffer: 96_000, env: { PATH: '/usr/bin:/bin' } });
  return JSON.parse(stdout);
}
