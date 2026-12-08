import { constants } from 'node:fs';
import { mkdir, lstat, open, readdir, realpath, rename, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';

interface JobRecord {
  id: string;
  status: string;
}

const jobIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const pending = new Set(['planned', 'building', 'verifying']);
const terminal = new Set(['completed', 'failed', 'cancelled']);
const maxRecordBytes = 1024 * 1024;

function assertId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || id.length !== 36 || !jobIdPattern.test(id)) {
    throw new TypeError('Invalid job ID');
  }
}

function assertRecord(job: JobRecord | null, id: string) {
  if (job?.id !== id || !(pending.has(job.status) || terminal.has(job.status))) {
    throw new TypeError('Invalid job record');
  }
}

/**
 * Local checkpoint store for a trusted, private directory on one host.
 * Run the load/execute/save cycle under withJob. An abandoned lock requires
 * operator verification that the original worker has stopped before removal.
 */
export function createJobMemory<T extends JobRecord>(directory: string) {
  const root = resolve(directory);

  async function ensureDirectory() {
    await mkdir(root, { recursive: true, mode: 0o700 });
    const stat = await lstat(root);
    if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 || (await realpath(root)) !== root) {
      throw new Error('Job memory requires a private directory without symlinks');
    }
  }

  async function load(id: string): Promise<T | null> {
    assertId(id);
    await ensureDirectory();
    let file: FileHandle | undefined;
    try {
      file = await open(
        join(root, id + '.json'),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > maxRecordBytes || (stat.mode & 0o077) !== 0) {
        throw new Error('Invalid job memory file');
      }
      const job = JSON.parse(await file.readFile('utf8'));
      assertRecord(job, id);
      return job;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw error;
    } finally {
      await file?.close();
    }
  }

  async function save(job: T) {
    const id = job?.id;
    assertId(id);
    assertRecord(job, id);
    const payload = JSON.stringify(job);
    if (Buffer.byteLength(payload) > maxRecordBytes) {
      throw new RangeError('Job checkpoint exceeds the memory limit');
    }
    await ensureDirectory();
    const tempPath = join(root, '.' + randomUUID() + '.tmp');
    const file = await open(tempPath, 'wx', 0o600);
    try {
      try {
        await file.writeFile(payload);
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(tempPath, join(root, id + '.json'));
      const folder = await open(root, constants.O_RDONLY | constants.O_DIRECTORY);
      try {
        await folder.sync();
      } finally {
        await folder.close();
      }
    } finally {
      await unlink(tempPath).catch((error) => {
        if (error.code !== 'ENOENT') {
          throw error;
        }
      });
    }
  }

  async function list() {
    await ensureDirectory();
    const jobs: T[] = [];
    for (const filename of (await readdir(root)).sort()) {
      const id = filename.slice(0, -5);
      if (filename.endsWith('.json') && jobIdPattern.test(id)) {
        const job = await load(id);
        if (job) {
          jobs.push(job);
        }
      }
    }
    return jobs;
  }

  async function listPending() {
    return (await list()).filter((job) => pending.has(job.status));
  }

  async function withJob<R>(id: string, callback: () => Promise<R>): Promise<R> {
    assertId(id);
    await ensureDirectory();
    const path = join(root, id + '.lock');
    let file: FileHandle | undefined;
    try {
      file = await open(path, 'wx', 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw Object.assign(new Error('Job is locked by another execution'), { code: 'JOB_LOCKED' });
      }
      throw error;
    }
    try {
      const owner = { pid: process.pid, acquiredAt: new Date().toISOString() };
      await file.writeFile(JSON.stringify(owner));
      await file.close();
      file = undefined;
      return await callback();
    } finally {
      await file?.close();
      await unlink(path);
    }
  }

  return { load, save, list, listPending, withJob };
}
