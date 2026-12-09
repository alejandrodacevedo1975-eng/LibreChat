import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

const file = process.argv[2];
if (!file || !isAbsolute(file)) throw new Error('staging_env_path_required');
const secret = (bytes) => randomBytes(bytes).toString('hex');
await writeFile(file, [
  'JWT_SECRET=' + secret(32),
  'JWT_REFRESH_SECRET=' + secret(32),
  'CREDS_KEY=' + secret(32),
  'CREDS_IV=' + secret(16),
  'ALLOW_REGISTRATION=true',
  'ALLOW_EMAIL_LOGIN=true',
  'ALLOW_UNVERIFIED_EMAIL_LOGIN=true',
  'HIGHLANDER_COMMAND_ENABLED=false',
  'HIGHLANDER_ENGINEERING_QUEUE_ENABLED=false',
  '',
].join('\n'), { mode: 0o600, flag: 'wx' });
