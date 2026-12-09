import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';

import { authenticateSupervisor } from '../src/highlander/command/supervisor.mts';
import { createReadonlyGateway } from '../../../scripts/highlander/command-readonly-gateway.mjs';

test('loopback gateway verifies caller and automatically signs only read operations', async (t) => {
  const root = await mkdtemp('/tmp/highlander-gateway-');
  t.after(() => rm(root, { recursive: true, force: true }));
  const grant = join(root, 'grant.json');
  const secret = join(root, 'gateway.json');
  const token = 'a'.repeat(64);
  const renewalKey = 'b'.repeat(64);
  const prefix = '/api/admin/highlander-guard/command/supervisor/';
  await writeFile(grant, JSON.stringify({ id: 'reader', tenant: 'isolated', renewalKey, tools: ['panel'] }), { mode: 0o600 });
  await writeFile(secret, JSON.stringify({ sha256: createHash('sha256').update(token).digest('hex'), renewalKey }), { mode: 0o600 });
  let calls = 0;
  const api = createServer(async (req, res) => {
    calls++;
    try {
      const authenticated = await authenticateSupervisor(grant, req.headers.authorization, Date.now(), 'panel');
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      assert.equal(Buffer.concat(chunks).toString(), '{}');
      assert.equal(req.url, prefix + 'panel');
      res.writeHead(authenticated ? 200 : 401);
      res.end(JSON.stringify({ reader: authenticated?.id }));
    } catch (error) {
      res.writeHead(error.code === 'ENOENT' ? 401 : 500).end();
    }
  }).listen(0, '127.0.0.1');
  t.after(() => api.close());
  await once(api, 'listening');
  const gateway = createReadonlyGateway(secret, api.address().port).listen(0, '127.0.0.1');
  t.after(() => gateway.close());
  await once(gateway, 'listening');
  const request = (tool, value = token) => fetch('http://127.0.0.1:' + gateway.address().port + prefix + tool, {
    method: 'POST', headers: { Authorization: 'Bearer ' + value }, body: '{"ignored":true}',
  });
  assert.equal((await request('assign')).status, 404);
  assert.equal((await request('panel', 'c'.repeat(64))).status, 401);
  assert.equal(calls, 0);
  const result = await request('panel');
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { reader: 'reader' });
  await rm(grant);
  assert.equal((await request('panel')).status, 401);
  assert.equal(calls, 2);
});
