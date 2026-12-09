import { createHash, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { createServer } from 'node:http';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

import { renewableReadTools, supervisorAssertion } from '../../packages/api/src/highlander/command/supervisor.mts';

const prefix = '/api/admin/highlander-guard/command/supervisor/';
const allowed = new Map(renewableReadTools.map((tool) => [prefix + tool, tool]));

async function credentials(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > 2048) throw new Error('gateway_credentials_invalid');
    const config = JSON.parse(await file.readFile('utf8'));
    if (typeof config.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(config.sha256) ||
        typeof config.renewalKey !== 'string' || !/^[a-f0-9]{64}$/.test(config.renewalKey)) {
      throw new Error('gateway_credentials_invalid');
    }
    return config;
  } finally {
    await file.close();
  }
}

export function createReadonlyGateway(path, upstreamPort) {
  if (!isAbsolute(path) || !Number.isInteger(upstreamPort) || upstreamPort < 1024 || upstreamPort > 65535) {
    throw new Error('gateway_config_invalid');
  }
  const server = createServer({ requestTimeout: 5000, headersTimeout: 4000, maxHeaderSize: 8192 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const tool = allowed.get(req.url);
    if (req.method !== 'POST' || !tool || req.headers.origin) return send(404, { error: 'unavailable' });
    const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) return send(401, { error: 'unauthorized' });
    try {
      const config = await credentials(path);
      if (!timingSafeEqual(createHash('sha256').update(token).digest(), Buffer.from(config.sha256, 'hex'))) {
        return send(401, { error: 'unauthorized' });
      }
      // Discard caller-supplied data. Only the fixed empty request goes upstream.
      req.resume();
      const result = await fetch('http://127.0.0.1:' + upstreamPort + prefix + tool, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4000),
        headers: { Authorization: supervisorAssertion(config.renewalKey, tool), 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (result.status !== 200) {
        await result.body?.cancel();
        return send(result.status, { error: 'command_unavailable' });
      }
      const chunks = [];
      let length = 0;
      for await (const chunk of result.body) {
        length += chunk.byteLength;
        if (length > 16_384) throw new Error('gateway_response_too_large');
        chunks.push(chunk);
      }
      return send(200, JSON.parse(Buffer.concat(chunks).toString('utf8')));
    } catch (error) {
      return send(error.code === 'ENOENT' ? 401 : 503, { error: 'command_unavailable' });
    }
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.HIGHLANDER_COMMAND_GATEWAY_PORT);
  const upstreamPort = Number(process.env.HIGHLANDER_COMMAND_UPSTREAM_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === upstreamPort) {
    throw new Error('gateway_port_invalid');
  }
  createReadonlyGateway(process.env.HIGHLANDER_COMMAND_GATEWAY_CREDENTIALS ?? '', upstreamPort)
    .listen(port, '127.0.0.1');
}
