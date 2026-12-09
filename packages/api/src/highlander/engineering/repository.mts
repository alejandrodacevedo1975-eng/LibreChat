import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const git = promisify(execFile);
const shaPattern = /^[a-f0-9]{40}$/;
const protectedName = /auth|security|guard|finance|budget|credit|token|key|secret|session|pay|permission|role|policy|limit|config|credential|deploy|admin|access/i;

export type Policy = {
  repository: string;
  revision: string;
  source: string;
  test: string;
};
export type Snapshot = { revision: string; files: Record<string, string> };
export type Change = { path: string; before: string; after: string };

function applicationPath(value: string) {
  return /^src\/[a-z][a-z0-9-]{0,39}\.mjs$/.test(value) && !protectedName.test(value);
}

export function validatePolicy(policy: Policy) {
  if (
    typeof policy?.repository !== 'string' || !isAbsolute(policy.repository) ||
    typeof policy.revision !== 'string' || !shaPattern.test(policy.revision) || policy.revision.length !== 40 ||
    typeof policy.source !== 'string' || !applicationPath(policy.source) ||
    typeof policy.test !== 'string' || !/^test\/[a-z][a-z0-9-]{0,39}\.test\.mjs$/.test(policy.test) ||
    protectedName.test(policy.test)
  ) throw new Error('repository_policy_invalid');
}

export async function snapshot(policy: Policy): Promise<Snapshot> {
  validatePolicy(policy);
  const root = await realpath(policy.repository);
  if (root !== policy.repository || !(await lstat(join(root, '.git'))).isDirectory()) {
    throw new Error('repository_not_authorized');
  }
  const read = async (args: string[]) => (await git('/usr/bin/git', [
    '--no-optional-locks', '-c', 'core.hooksPath=/dev/null', '--git-dir=' + join(root, '.git'), ...args,
  ], {
    env: { PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
    timeout: 3000, maxBuffer: 65_536,
  })).stdout;
  if ((await read(['cat-file', '-t', policy.revision])).trim() !== 'commit') {
    throw new Error('repository_revision_not_commit');
  }
  const files: Record<string, string> = {};
  for (const path of [policy.source, policy.test]) {
    const entry = await read(['ls-tree', policy.revision, '--', path]);
    const match = /^100644 blob ([a-f0-9]{40})\t([^\n]+)\n$/.exec(entry);
    if (match?.[2] !== path) throw new Error('repository_unsafe_entry');
    const source = await read(['cat-file', 'blob', match[1]]);
    if (source.includes('\0') || source.includes('\uFFFD') || source.includes('\r')) {
      throw new Error('repository_unsupported_source');
    }
    files[path] = source;
  }
  return { revision: policy.revision, files };
}

const arithmetic = /^ {0,12}return left ([+*/-]) right;$/;

export function applyChange(policy: Policy, current: Snapshot, proposal: Change) {
  if (proposal?.path !== policy.source || !applicationPath(proposal.path)) {
    throw new Error('change_path_denied');
  }
  if (typeof proposal.before !== 'string' || typeof proposal.after !== 'string' ||
      [proposal.before, proposal.after].some((line) => line.includes('\n') || line.includes('\r')) ||
      !arithmetic.test(proposal.before) || !arithmetic.test(proposal.after) || proposal.before === proposal.after) {
    throw new Error('change_outside_pilot');
  }
  const source = current.files[policy.source];
  if (!/^export function add\(left, right\) \{\n  return left [+-] right;\n\}\n$/.test(source ?? '') ||
      !/^  return left [+-] right;$/.test(proposal.after)) throw new Error('change_outside_pilot');
  const lines = source.split('\n');
  const line = lines.indexOf(proposal.before);
  if (line < 0 || lines.lastIndexOf(proposal.before) !== line) throw new Error('change_precondition_failed');
  const head = lines.slice(Math.max(0, line - 1), line);
  const tail = lines.slice(line + 1, line + 2).filter((value) => value !== '' || line < lines.length - 2);
  const offset = line + 1 - head.length;
  const count = head.length + 1 + tail.length;
  lines[line] = proposal.after;
  const diff = [
    'diff --git a/' + proposal.path + ' b/' + proposal.path,
    '--- a/' + proposal.path, '+++ b/' + proposal.path,
    `@@ -${offset},${count} +${offset},${count} @@`, ...head.map((value) => ' ' + value),
    '-' + proposal.before, '+' + proposal.after, ...tail.map((value) => ' ' + value), '',
  ].join('\n');
  return { files: { ...current.files, [proposal.path]: lines.join('\n') }, diff };
}

/** Replace one authorized application module. Review and container checks still apply. */
export function applyModuleChange(policy: Policy, current: Snapshot, proposal: Change) {
  validatePolicy(policy);
  if (proposal?.path !== policy.source || !applicationPath(proposal.path)) {
    throw new Error('change_path_denied');
  }
  if (proposal.before !== current.files[policy.source]) throw new Error('change_precondition_failed');
  if (typeof proposal.after !== 'string' || !proposal.after.endsWith('\n') ||
      !proposal.before.endsWith('\n') || proposal.before === proposal.after ||
      Buffer.byteLength(proposal.after) > 8192 || Buffer.byteLength(proposal.before) > 8192 ||
      /[\x00\r]/.test(proposal.after)) throw new Error('change_outside_pilot');
  const before = proposal.before.slice(0, -1).split('\n');
  const after = proposal.after.slice(0, -1).split('\n');
  const diff = [
    'diff --git a/' + proposal.path + ' b/' + proposal.path,
    '--- a/' + proposal.path, '+++ b/' + proposal.path,
    `@@ -1,${before.length} +1,${after.length} @@`,
    ...before.map((line) => '-' + line), ...after.map((line) => '+' + line), '',
  ].join('\n');
  return { files: { ...current.files, [policy.source]: proposal.after }, diff };
}
