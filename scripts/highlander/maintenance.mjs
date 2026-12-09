import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const git = promisify(execFile);
const inventory = ['docs/highlander-autonomy.md', 'docs/highlander-engineering.md',
  'packages/api/src/highlander/engineering', 'packages/api/qa/highlander-engineering.node.mjs'];

export async function prepareMaintenance(repository, revision) {
  if (!isAbsolute(repository) || !/^[a-f0-9]{40}$/.test(revision) || revision.length !== 40 ||
      await realpath(repository) !== repository || !(await lstat(join(repository, '.git'))).isDirectory()) {
    throw new Error('maintenance_policy_invalid');
  }
  const { stdout } = await git('/usr/bin/git', [
    '--no-optional-locks', '-c', 'core.hooksPath=/dev/null', '--git-dir=' + join(repository, '.git'),
    'ls-tree', '--name-only', revision, '--', ...inventory,
  ], {
    env: { PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
    timeout: 3000, maxBuffer: 8192,
  });
  const present = stdout.trim().split('\n').filter((path) => inventory.includes(path));
  return {
    revision, present, missing: inventory.filter((path) => !present.includes(path)),
    pullRequestTitle: 'Review HIGHLANDER engineering coverage',
    pullRequestBody: 'Read-only inventory at ' + revision + '. Review the listed documentation and test coverage locally. Changes and publication require operator authorization.',
    publication: 'operator_only',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [, , repository, revision] = process.argv;
    if (!repository || !revision) throw new Error('maintenance_policy_invalid');
    console.log(JSON.stringify(await prepareMaintenance(repository, revision), null, 2));
  } catch {
    console.error('maintenance_inventory_failed');
    process.exitCode = 1;
  }
}
