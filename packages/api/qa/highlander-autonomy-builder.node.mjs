// Prueba real local sin IA: node --test packages/api/qa/highlander-autonomy-builder.node.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import test from 'node:test';
import { createAutonomyChat } from '../src/highlander/autonomy/chat.mts';
import { createJobMemory } from '../src/highlander/autonomy/memory.mts';
import { createProjectBuilder } from '../src/highlander/autonomy/project.mts';
import { createCatalogStore, normalizeProducts } from '../src/highlander/autonomy/builderStore.mts';
import { publicHeaders, suggestSlug, validSlug } from '../src/highlander/autonomy/builderPublish.mts';
import { createBuilderService, createJobArchiver } from '../src/highlander/autonomy/builderService.mts';
import * as web from '../src/highlander/autonomy/web.mts';

const owner = { user: 'alice', tenant: 'one' };
const other = { user: 'bob', tenant: 'one' };
const crossTenant = { user: 'alice', tenant: 'two' };

async function setup(t, extra = {}) {
  const root = await mkdtemp('/tmp/highlander-builder-');
  t.after(() => rm(root, { recursive: true, force: true }));
  const jobs = join(root, 'chat-jobs');
  const memory = createJobMemory(jobs);
  const chat = createAutonomyChat({
    memory, web, projectBuilder: createProjectBuilder(), dynamic: true,
    authorize: () => true, checkBudget: () => true, reportError: () => assert.fail('scheduler failed'), ...extra,
  });
  return { root, jobs, memory, chat };
}

async function settle(chat, principal, id) {
  for (let i = 0; i < 200; i++) {
    const result = await chat.get(principal, id, 'status');
    if (['completed', 'failed'].includes(result.job?.status)) return pause(50);
    await pause(5);
  }
}

async function completed(chat, principal, instruction) {
  const id = randomUUID();
  assert.equal((await chat.start(principal, randomUUID(), instruction, id)).status, 202);
  for (let i = 0; i < 200; i++) {
    const result = await chat.get(principal, id, 'status');
    if (result.job?.status === 'completed') { await pause(50); return id; }
    await pause(5);
  }
  assert.fail('job not completed');
}

const record = (principal, overrides = {}) => ({
  id: randomUUID(), owner: principal, scope: randomUUID(), instruction: 'x', status: 'completed',
  createdAt: Date.now() - 3_600_000, deadline: 0, attempts: 1, ...overrides,
});

test('capacity is per user plus global; the former 128 global cap no longer blocks everyone', async (t) => {
  const { memory, chat } = await setup(t, { limits: { perUser: 3, global: 5 } });
  for (let i = 0; i < 3; i++) await memory.save(record(owner));
  assert.equal((await chat.start(owner, 'new', 'Tienda', randomUUID())).status, 429, 'user cap without cleanup');
  const otherId = randomUUID();
  assert.equal((await chat.start(other, 'new', 'Tienda', otherId)).status, 202, 'other users keep working');
  await settle(chat, other, otherId);
  // 130 old records from many users do not block a new user when the global cap is large.
  const { memory: big, chat: bigChat } = await setup(t);
  for (let i = 0; i < 130; i++) await big.save(record({ user: 'u' + (i % 40), tenant: null }));
  const newcomer = { user: 'nuevo', tenant: null };
  const newId = randomUUID();
  assert.equal((await bigChat.start(newcomer, 'new', 'Tienda', newId)).status, 202);
  await settle(bigChat, newcomer, newId);
});

test('daily and concurrent limits stop runaway usage', async (t) => {
  const { memory, chat } = await setup(t, { limits: { perUserDaily: 2, globalActive: 1 } });
  await memory.save(record(owner, { createdAt: Date.now() - 3_600_000 }));
  await memory.save(record(owner, { createdAt: Date.now() - 7_200_000 }));
  assert.equal((await chat.start(owner, 'new', 'Tienda', randomUUID())).status, 429, 'daily cap');
  await memory.save(record(other, { status: 'building', deadline: Date.now() + 60_000, createdAt: Date.now() }));
  assert.equal((await chat.start({ user: 'carol', tenant: null }, 'new', 'Tienda', randomUUID())).status, 429, 'global active cap');
});

test('safe cleanup archives only old terminal, non-latest, unprotected records', async (t) => {
  const archived = [];
  const protectedId = randomUUID();
  const { memory, chat, jobs } = await setup(t, {
    limits: { perUser: 4 },
    archive: async (id) => { archived.push(id); await createJobArchiver(jobs)(id); },
    isProtected: (id) => id === protectedId,
  });
  const project = randomUUID();
  const oldest = record(owner, { createdAt: Date.now() - 9e6, project: { id: project, revision: 1, required: [], diagnostics: [] } });
  const latest = record(owner, { createdAt: Date.now() - 1e6, project: { id: project, revision: 2, required: [], diagnostics: [] } });
  const published = record(owner, { id: protectedId, createdAt: Date.now() - 9.5e6 });
  const fresh = record(owner, { createdAt: Date.now() - 1000 });
  for (const job of [oldest, latest, published, fresh]) await memory.save(job);
  const startedId = randomUUID();
  assert.equal((await chat.start(owner, 'new', 'Tienda', startedId)).status, 202);
  await settle(chat, owner, startedId);
  assert.deepEqual(archived, [oldest.id]);
  assert.equal(await memory.load(oldest.id), null);
  assert.ok(await memory.load(latest.id) && await memory.load(protectedId) && await memory.load(fresh.id));
  assert.deepEqual(await readdir(jobs + '-archive'), [oldest.id + '.json']);
  // Nothing else is safe to archive: the next start is refused instead of deleting more.
  assert.equal((await chat.start(owner, 'new', 'Otra', randomUUID())).status, 429);
});

test('catalog input is validated, versioned, size limited and isolated per user and tenant', async (t) => {
  const root = await mkdtemp('/tmp/highlander-catalog-');
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = createCatalogStore(root, { maxProducts: 3, maxProjectsPerUser: 1 });
  const project = randomUUID();
  assert.equal(normalizeProducts([{ name: 'Mesa', price: 0 }]), null);
  assert.equal(normalizeProducts([{ name: 'Mesa', price: 1.5 }]), null);
  assert.equal(normalizeProducts([{ name: '', price: 10 }]), null);
  assert.deepEqual(normalizeProducts([{ id: 'a', name: 'Mesa 6 puestos', price: '320.000' }])[0].price, 320000);
  const saved = await store.put(owner, project, [
    { id: 'm4', name: 'Mesa 4 puestos', price: 290000 }, { id: 'm6', name: 'Mesa 6 puestos', price: 320000, available: false },
  ], 0);
  assert.equal(saved.status, 200);
  assert.equal(saved.catalog.version, 1);
  assert.equal((await store.put(owner, project, [], 0)).status, 409, 'stale version');
  assert.equal((await store.put(owner, project, Array(4).fill({ name: 'x', price: 1 }), 1)).status, 400, 'too many');
  assert.equal((await store.put(owner, randomUUID(), [], 0)).status, 429, 'project limit');
  assert.equal((await store.get(other, project)).version, 0);
  assert.equal((await store.get(crossTenant, project)).version, 0);
  assert.equal((await store.get(owner, project)).products.length, 2);
  await assert.rejects(store.get(owner, '../../etc/passwd'), /invalid_project/);
});

test('preview applies the stored catalog in COP; publication is flag-gated, verified and sandboxed', async (t) => {
  const { root, memory, chat } = await setup(t);
  const jobId = await completed(chat, owner, 'Tienda con carrito llamada Mesas Premium; productos: Mesa=290.000');
  const disabled = createBuilderService({ directory: root, memory, publishEnabled: false });
  assert.equal((await disabled.publish(owner, jobId)).status, 404);
  assert.equal(await disabled.renderPublic('cualquier-cosa'), null);

  const service = createBuilderService({ directory: root, memory, publishEnabled: true, publicationLimits: { maxPerUser: 1 } });
  assert.equal((await service.getCatalog(other, jobId)).status, 404, 'foreign job');
  const catalog = await service.getCatalog(owner, jobId);
  assert.equal(catalog.catalog.version, 0);
  assert.equal((await service.putCatalog(owner, jobId, [
    { name: '<script>alert(1)</script>Mesa 6 puestos', price: 320000 },
    { name: 'Mesa póker', price: 480000 }, { name: 'Agotada', price: 1000, available: false },
  ], 0)).status, 200);
  const preview = await service.preview(owner, jobId);
  assert.equal(preview.status, 200);
  assert.match(preview.html, /\$320\.000/);
  assert.match(preview.html, /\$480\.000/);
  assert.doesNotMatch(preview.html, /Agotada/);
  assert.doesNotMatch(preview.html, /<script>alert/);
  assert.match(preview.html, /&lt;script&gt;/);

  const published = await service.publish(owner, jobId, 'mesas-premium');
  assert.equal(published.status, 200);
  assert.equal(published.publication.path, '/p/mesas-premium');
  const html = await service.renderPublic('mesas-premium');
  assert.match(html, /\$480\.000/);
  assert.doesNotMatch(html, /<script src=|https?:\/\//);
  const headers = publicHeaders(html);
  assert.match(headers['Content-Security-Policy'], /default-src 'none'.*sandbox allow-scripts; frame-ancestors 'none'/);
  assert.doesNotMatch(headers['Content-Security-Policy'], /allow-same-origin/);
  assert.equal(headers['X-Frame-Options'], 'DENY');

  // The same project keeps its address; other users cannot take or remove it.
  const otherJob = await completed(chat, other, 'Tienda llamada Otra; productos: Té=7');
  assert.equal((await service.publish(other, otherJob, 'mesas-premium')).status, 409);
  assert.equal((await service.unpublish(other, 'mesas-premium')).status, 404);
  const second = await completed(chat, owner, 'Catálogo llamado Segundo; productos: Silla=50.000');
  assert.equal((await service.publish(owner, second)).status, 429, 'per-user publication limit');
  assert.equal((await service.listPublications(owner)).publications.length, 1);

  // Tampering with the stored record is detected at serve time.
  const file = join(root, 'builder', 'published', 'mesas-premium.json');
  const original = await readFile(file, 'utf8');
  const tampered = JSON.parse(original);
  tampered.files['app.js'] += "fetch('https://example.invalid')";
  await writeFile(file, JSON.stringify(tampered), { mode: 0o600 });
  assert.equal(await service.renderPublic('mesas-premium'), null);
  await writeFile(file, original, { mode: 0o600 });

  assert.equal((await service.unpublish(owner, 'mesas-premium')).status, 200);
  assert.equal(await service.renderPublic('mesas-premium'), null);
  assert.equal((await readdir(join(root, 'builder', 'unpublished'))).length, 1, 'recoverable archive');
  assert.equal((await service.publish(owner, second)).status, 200, 'slot freed after unpublishing');
});

test('slugs are bounded and reserved names are rejected', () => {
  assert.equal(validSlug('mesas-premium'), true);
  for (const bad of ['api', 'studio', 'a', '-x-', 'Mayus', 'a--b', '../x', 'x'.repeat(49)]) assert.equal(validSlug(bad), false, bad);
  assert.equal(suggestSlug('Mesas Dominó Premium!', () => 'abc123'), 'mesas-domino-premium-abc123');
  assert.equal(validSlug(suggestSlug('¡¡!!')), true);
});
