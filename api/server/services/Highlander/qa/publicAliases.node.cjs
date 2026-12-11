'use strict';
// Sin gasto real: node --test api/server/services/Highlander/qa/publicAliases.node.cjs
// Ningún nombre real de proveedor/modelo llega a clientes no ADMIN (/api/config, /api/endpoints,
// /api/models, conversaciones, mensajes, eventos SSE) y el envío sigue funcionando (alias → real).
const assert = require('node:assert/strict');
const { test } = require('node:test');
const http = require('node:http');
const pa = require('../publicAliases');

const REAL = /"(groq|openrouter|openai\/gpt-oss-20b|openai\/gpt-oss-120b|openrouter\/free)"/;

const CONFIG = {
  appTitle: 'HIGHLANDER AI',
  modelSpecs: { list: [
    { name: 'highlander-fast', label: 'HIGHLANDER Rápido', preset: { endpoint: 'groq', model: 'openai/gpt-oss-20b' } },
    { name: 'highlander-pro', label: 'HIGHLANDER Pro', preset: { endpoint: 'groq', model: 'openai/gpt-oss-120b' } },
    { name: 'highlander-general', label: 'HIGHLANDER Imágenes', preset: { endpoint: 'HIGHLANDER', model: 'openrouter/free' } },
  ] },
};
const ENDPOINTS = {
  agents: { order: 1 },
  HIGHLANDER: { type: 'custom', customParams: { defaultParamsEndpoint: 'openrouter' }, modelDisplayLabel: 'HIGHLANDER' },
  groq: { type: 'custom', modelDisplayLabel: 'HIGHLANDER' },
};
const MODELS = { groq: ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'], HIGHLANDER: ['openrouter/free'] };

test('maskJsonText: claves y valores reales → alias; el texto escrito no se toca', () => {
  for (const payload of [CONFIG, ENDPOINTS, MODELS]) {
    const out = pa.maskJsonText(JSON.stringify(payload));
    assert.doesNotMatch(out, REAL);
    JSON.parse(out); // sigue siendo JSON válido
  }
  const ep = JSON.parse(pa.maskJsonText(JSON.stringify(ENDPOINTS)));
  assert.ok(ep['highlander-texto'] && !ep.groq);
  assert.equal(ep.HIGHLANDER.customParams.defaultParamsEndpoint, 'custom');
  const m = JSON.parse(pa.maskJsonText(JSON.stringify(MODELS)));
  assert.deepEqual(m, { 'highlander-texto': ['highlander-motor-rapido', 'highlander-motor-pro'], HIGHLANDER: ['highlander-motor-visual'] });
  // Un texto que menciona "groq" entre comillas va escapado dentro del JSON y se conserva.
  const msg = JSON.stringify({ text: 'Usa "groq" y openai/gpt-oss-20b', model: 'openai/gpt-oss-20b', endpoint: 'groq' });
  const parsed = JSON.parse(pa.maskJsonText(msg));
  assert.equal(parsed.text, 'Usa "groq" y openai/gpt-oss-20b');
  assert.equal(parsed.model, 'highlander-motor-rapido');
  assert.equal(parsed.endpoint, 'highlander-texto');
  // Nombres comerciales y de modos no cambian.
  assert.equal(parsed.text.includes('groq'), true);
  assert.equal(pa.maskJsonText('{"spec":"highlander-pro","endpoint":"HIGHLANDER"}'), '{"spec":"highlander-pro","endpoint":"HIGHLANDER"}');
});

test('ida y vuelta: cada alias se traduce al nombre real exacto', () => {
  const spec = JSON.parse(pa.maskJsonText(JSON.stringify(CONFIG))).modelSpecs.list;
  spec.forEach((s, i) => {
    const body = { text: 'hola', spec: s.name, endpoint: s.preset.endpoint, model: s.preset.model, endpointType: 'custom' };
    pa.unmaskBody(body);
    assert.equal(body.endpoint, CONFIG.modelSpecs.list[i].preset.endpoint);
    assert.equal(body.model, CONFIG.modelSpecs.list[i].preset.model);
    assert.equal(body.spec, s.name);
  });
});

test('unmaskBody: solo campos endpoint/model (anidados), nunca el texto del usuario; idempotente', () => {
  const body = { text: 'highlander-motor-rapido', endpoint: 'highlander-texto', model: 'highlander-motor-pro',
    conversation: { endpoint: 'highlander-texto', model: 'highlander-motor-visual' }, files: [{ endpoint: 'highlander-texto' }] };
  pa.unmaskBody(body);
  assert.equal(body.text, 'highlander-motor-rapido');
  assert.equal(body.endpoint, 'groq');
  assert.equal(body.model, 'openai/gpt-oss-120b');
  assert.deepEqual(body.conversation, { endpoint: 'groq', model: 'openrouter/free' });
  assert.equal(body.files[0].endpoint, 'groq');
  const admin = { endpoint: 'groq', model: 'openai/gpt-oss-20b' };
  assert.deepEqual(pa.unmaskBody({ ...admin }), admin);
  // 'custom' (alias solo de salida) nunca se traduce a 'openrouter' de entrada.
  assert.equal(pa.toReal('custom'), 'custom');
});

test('unmaskUrl: /api/agents/chat/<alias> → nombre real; el resto igual', () => {
  assert.equal(pa.unmaskUrl('/api/agents/chat/highlander-texto'), '/api/agents/chat/groq');
  assert.equal(pa.unmaskUrl('/api/agents/chat/highlander-texto?x=1'), '/api/agents/chat/groq?x=1');
  assert.equal(pa.unmaskUrl('/api/agents/chat/HIGHLANDER'), '/api/agents/chat/HIGHLANDER');
  assert.equal(pa.unmaskUrl('/api/agents/chat/abort'), '/api/agents/chat/abort');
  assert.equal(pa.unmaskUrl('/api/agents/chat/stream/abc'), '/api/agents/chat/stream/abc');
});

/** Servidor HTTP real con el middleware montado (sin Express): send/json/write/writeHead. */
function serve(handler, user) {
  const mw = pa.createPublicAliasesMiddleware({});
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      req.user = user;
      req.originalUrl = req.url;
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        req.body = raw ? JSON.parse(raw) : {};
        res.send = function send(b) {
          if (b && typeof b === 'object' && !Buffer.isBuffer(b)) {
            if (!res.getHeader('content-type')) res.setHeader('content-type', 'application/json');
            return res.send(JSON.stringify(b));
          }
          res.end(b);
          return res;
        };
        mw(req, res, () => handler(req, res));
      });
    }).listen(0, () => resolve(srv));
  });
}
function get(srv, path, method = 'GET', data) {
  return new Promise((resolve, reject) => {
    const r = http.request({ port: srv.address().port, path, method, headers: { 'content-type': 'application/json' } }, (res) => {
      let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve(t));
    });
    r.on('error', reject);
    if (data) r.write(JSON.stringify(data));
    r.end();
  });
}

test('HTTP: usuario normal no ve nombres reales en config/endpoints/models/SSE; ADMIN sí', async () => {
  const handler = (req, res) => {
    if (req.url === '/api/config') return res.send(CONFIG);
    if (req.url === '/api/endpoints') return res.send(JSON.stringify(ENDPOINTS));
    if (req.url === '/api/models') return res.send(MODELS);
    if (req.url === '/api/agents/chat/stream/x') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`event: message\ndata: ${JSON.stringify({ final: true, conversation: { endpoint: 'groq', model: 'openai/gpt-oss-20b' }, responseMessage: { model: 'openai/gpt-oss-120b', text: 'ok' } })}\n\n`);
      return res.end();
    }
    if (req.url === '/api/agents/chat/groq' && req.method === 'POST') return res.send({ seen: req.body, url: req.url });
    if (req.url === '/api/admin/x') return res.send({ endpoint: 'groq' });
    return res.send({ convos: [{ endpoint: 'groq', model: 'openai/gpt-oss-20b', title: 'Hola' }] });
  };
  const user = await serve(handler, { role: 'USER' });
  const admin = await serve(handler, { role: 'ADMIN' });
  try {
    for (const p of ['/api/config', '/api/endpoints', '/api/models', '/api/agents/chat/stream/x', '/api/convos']) {
      const t = await get(user, p);
      assert.doesNotMatch(t, REAL, p);
      assert.match(await get(admin, p), REAL, 'ADMIN ve nombres reales en ' + p);
    }
    // El cliente envía alias (en la URL y en el cuerpo) y el servidor recibe los nombres reales.
    const echo = JSON.parse(await get(user, '/api/agents/chat/highlander-texto', 'POST',
      { endpoint: 'highlander-texto', model: 'highlander-motor-rapido', spec: 'highlander-fast', text: 'hola' }));
    assert.equal(echo.url, '/api/agents/chat/groq');
    // La respuesta al cliente vuelve enmascarada, pero el servidor vio los nombres reales:
    assert.equal(echo.seen.endpoint, 'highlander-texto');
    assert.equal(echo.seen.model, 'highlander-motor-rapido');
    const echoAdmin = JSON.parse(await get(admin, '/api/agents/chat/highlander-texto', 'POST',
      { endpoint: 'highlander-texto', model: 'highlander-motor-rapido' }));
    assert.equal(echoAdmin.seen.endpoint, 'groq');
    assert.equal(echoAdmin.seen.model, 'openai/gpt-oss-20b');
    // /api/admin no se enmascara.
    assert.match(await get(user, '/api/admin/x'), /"groq"/);
  } finally {
    user.close(); admin.close();
  }
});

test('archivos binarios y respuestas no JSON no se alteran', async () => {
  const bin = Buffer.from([0x22, 0x67, 0x72, 0x6f, 0x71, 0x22, 0xff, 0xfe]); // "groq" + bytes no UTF-8
  const srv = await serve((req, res) => {
    res.setHeader('content-type', 'application/octet-stream');
    res.write(bin);
    res.end();
  }, { role: 'USER' });
  try {
    const got = await new Promise((resolve) => {
      http.get({ port: srv.address().port, path: '/api/files/download/x' }, (res) => {
        const parts = []; res.on('data', (c) => parts.push(c)); res.on('end', () => resolve(Buffer.concat(parts)));
      });
    });
    assert.deepEqual(got, bin);
  } finally { srv.close(); }
});

test('HIGHLANDER_PUBLIC_ALIASES=false desactiva solo la salida', () => {
  assert.equal(pa.outboundEnabled({ HIGHLANDER_PUBLIC_ALIASES: 'false' }), false);
  assert.equal(pa.outboundEnabled({}), true);
});
