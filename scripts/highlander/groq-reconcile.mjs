import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { createJobMemory } from '../../packages/api/src/highlander/autonomy/memory.mts';
import { reconcileGroqPilot } from '../../packages/api/src/highlander/engineering/groqReceipt.mts';

const [, , directory, jobId, file] = process.argv;
try {
  if (!directory || !isAbsolute(directory) || (file && !isAbsolute(file))) throw new Error('invalid_path');
  const jobs = createJobMemory(directory);
  const job = await jobs.load(jobId);
  if (!job) throw new Error('invalid_job');
  let receipts = [];
  if (file) {
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await handle.stat();
      if (!info.isFile() || (info.mode & 0o077) !== 0 || info.size > 16_384) throw new Error('invalid_receipt');
      receipts = JSON.parse(await handle.readFile('utf8'));
    } finally {
      await handle.close();
    }
  }
  console.log(JSON.stringify(reconcileGroqPilot(job, receipts), null, 2));
} catch {
  console.error('groq_reconciliation_failed');
  process.exitCode = 1;
}
