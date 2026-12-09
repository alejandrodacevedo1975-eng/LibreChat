import { closeSync, fstatSync, lstatSync, openSync, realpathSync, constants } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function consumeSupervisorQuota(directory: string, now = Date.now()) {
  const root = resolve(directory);
  if (!isAbsolute(directory) || realpathSync(root) !== root) throw new Error('command_directory_invalid');
  const info = lstatSync(root);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0) throw new Error('command_directory_invalid');
  const path = join(root, 'supervisor-quota.sqlite');
  const file = openSync(path, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    const stat = fstatSync(file);
    if (!stat.isFile() || (stat.mode & 0o077) !== 0) throw new Error('command_quota_invalid');
  } finally {
    closeSync(file);
  }
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout = 250; CREATE TABLE IF NOT EXISTS quota (id INTEGER PRIMARY KEY, minute INTEGER, used INTEGER)');
    const minute = Math.floor(now / 60_000);
    const { changes } = db.prepare(`
      INSERT INTO quota VALUES (1, ?, 1)
      ON CONFLICT(id) DO UPDATE SET minute = excluded.minute,
        used = CASE WHEN excluded.minute > quota.minute THEN 1 ELSE quota.used + 1 END
      WHERE excluded.minute > quota.minute OR (excluded.minute = quota.minute AND quota.used < 30)
    `).run(minute);
    return Number(changes) === 1;
  } finally {
    db.close();
  }
}
