import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';

type Transport = (target: URL, address: string, signal: AbortSignal) => Promise<string>;
const bytes = 16_384;

function publicIPv4(address: string) {
  if (isIP(address) !== 4) return false;
  const [a, b, c] = address.split('.').map(Number);
  return !(
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

const download: Transport = (target, address, signal) => new Promise((resolve, reject) => {
  const req = request(target, {
    method: 'GET', agent: false, family: 4, autoSelectFamily: false, signal,
    headers: { Accept: 'text/plain', 'Accept-Encoding': 'identity' },
    lookup: (_host, _options, done) => done(null, address, 4),
  }, (response) => {
    if (response.statusCode !== 200 || !/^text\/plain(?:;|$)/i.test(response.headers['content-type'] ?? '') ||
        !['identity', undefined].includes(response.headers['content-encoding'])) {
      response.destroy();
      reject(new Error('research_response_denied'));
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    response.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > bytes) {
        response.destroy();
        reject(new Error('research_response_limit'));
      } else chunks.push(chunk);
    });
    response.once('error', reject);
    response.once('aborted', () => reject(new Error('research_response_incomplete')));
    response.once('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
  req.once('error', reject);
  req.end();
});

function untilAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      void work.catch(() => undefined);
      reject(signal.reason);
      return;
    }
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export function createResearchBroker({
  enabled = false, sources, guard, finance,
  resolveHost = async (host: string) => (await lookup(host, { family: 4, all: true })).map((r) => r.address),
  transport = download,
}: {
  enabled?: boolean;
  sources: Readonly<Record<string, string>>;
  guard: (operator: string, source: string) => boolean;
  finance: () => boolean;
  resolveHost?: (host: string) => Promise<string[]>;
  transport?: Transport;
}) {
  const catalog = new Map(Object.entries(sources).map(([id, value]) => {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash ||
        isIP(url.hostname) || !/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/.test(url.hostname)) {
      throw new Error('research_source_invalid');
    }
    return [id, url.href];
  }));
  return async (operator: string, source: string, signal: AbortSignal) => {
    const target = catalog.get(source);
    if (!enabled || !target || !guard(operator, source) || !finance()) throw new Error('research_access_denied');
    signal.throwIfAborted();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
    const url = new URL(target);
    const addresses = await untilAbort(resolveHost(url.hostname), deadline);
    if (!addresses.length || addresses.some((address) => !publicIPv4(address))) throw new Error('research_address_denied');
    deadline.throwIfAborted();
    const content = await untilAbort(transport(url, addresses[0], deadline), deadline);
    if (Buffer.byteLength(content) > bytes) throw new Error('research_response_limit');
    return { source, trust: 'untrusted' as const, content };
  };
}
