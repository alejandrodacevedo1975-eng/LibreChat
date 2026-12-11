import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import test from 'node:test';
import { createOfficialCodexAdapter } from '../src/highlander/autonomy/adapters.mts';
import { createAutonomyChat } from '../src/highlander/autonomy/chat.mts';
import { createJobMemory } from '../src/highlander/autonomy/memory.mts';
import { createOllamaProjectAdapter } from '../src/highlander/autonomy/openmodel.mts';
import { bundle, compile, createProjectBuilder, inspect, interpret, validatePlan } from '../src/highlander/autonomy/project.mts';
import * as web from '../src/highlander/autonomy/web.mts';

const owner = { user: 'fixture', tenant: 'a' };
const scope = randomUUID();

async function wait(service, id, expected) {
  for (let i = 0; i < 100; i++) {
    const result = await service.get(owner, id, 'status');
    if (result.job?.status === expected) return result.job;
    await pause(10);
  }
  assert.fail('job state not reached: ' + expected);
}

test('natural language composes store, calculator and business projects with bounded data', () => {
  const store = interpret('Tienda verde con carrito llamada Mercado; productos: Té=7,Café=13');
  const calculator = interpret('Calculadora científica llamada Ciencia, en morado');
  const business = interpret('Página empresarial con contacto llamada Estudio; servicios: Diseño,Soporte');
  assert.deepEqual(store.sections, ['intro', 'catalog', 'cart']);
  assert.deepEqual(calculator.sections, ['intro', 'calculator']);
  assert.deepEqual(business.sections, ['intro', 'services', 'contact']);
  assert.deepEqual(store.products.map(({ price }) => price), [7, 13]);
  assert.deepEqual(business.services, ['Diseño', 'Soporte']);
  const projects = [store, calculator, business].map((plan) => compile(plan));
  assert.equal(new Set(projects.map((files) => files['app.js'])).size, 3);
  for (const [i, files] of projects.entries()) {
    const plan = [store, calculator, business][i];
    assert.deepEqual(Object.keys(files), ['index.html', 'style.css', 'app.js']);
    assert.deepEqual(inspect(plan, files, plan.sections), []);
    assert.match(files['index.html'], /href="\.\/style\.css"/);
    assert.match(files['index.html'], /src="\.\/app\.js"/);
    assert.match(bundle(plan, files), /default-src 'none'; base-uri 'none'; form-action 'none'/);
  }
  const injected = interpret('Página llamada <img src=x onerror=alert(1)>');
  assert.match(bundle(injected, compile(injected)), /&lt;img/);
  assert.doesNotMatch(bundle(injected, compile(injected)), /<img src=x/);
  assert.equal(validatePlan({ ...store, theme: 'constructor' }), false);
  assert.equal(validatePlan({ ...store, sections: ['cart'] }), false);
  assert.equal(validatePlan({ ...store, products: [{ name: 'bad', price: -1 }] }), false);
  const cop = interpret('Tienda con carrito llamada Mesas; productos: Mesa 4 puestos=290.000,Mesa 6 puestos=320000');
  assert.deepEqual(cop.products, [
    { name: 'Mesa 4 puestos', price: 290000 },
    { name: 'Mesa 6 puestos', price: 320000 },
  ]);
  assert.match(compile(cop)['index.html'], /Mesa 4 puestos · \$290\.000/);
  assert.equal(validatePlan({ ...cop, products: [{ name: 'big', price: 100_000_001 }] }), false);
});

test('supervisor diagnoses and corrects, keeps immutable versions and resumes a checkpoint', async (t) => {
  const path = await mkdtemp('/tmp/highlander-phase3-');
  t.after(() => rm(path, { recursive: true, force: true }));
  const memory = createJobMemory(path);
  const builder = createProjectBuilder();
  const calls = [];
  const options = {
    web, dynamic: true, memory, authorize: () => true, checkBudget: () => true,
    reportError: () => assert.fail('scheduler error'),
    projectBuilder: { ...builder, build(plan, diagnostics) {
      calls.push(diagnostics);
      const files = builder.build(plan, diagnostics);
      return diagnostics.length || calls.length > 1 ? files : { ...files, 'app.js': '' };
    } },
  };
  const service = createAutonomyChat(options);
  const first = randomUUID();
  assert.equal((await service.start(owner, scope, 'Tienda con carrito llamada Mercado', first)).status, 202);
  const result = await wait(service, first, 'completed');
  assert.deepEqual(result.diagnostics, ['manifest_mismatch']);
  assert.deepEqual(calls, [[], ['manifest_mismatch']]);
  const original = await service.get(owner, first, 'files');
  const second = randomUUID();
  assert.equal((await service.start(owner, scope, 'Añade contacto en morado', second, first, 'revise')).status, 202);
  assert.equal((await wait(service, second, 'completed')).revision, 2);
  assert.match((await service.get(owner, second, 'artifact')).html, /id="contact"/);
  assert.deepEqual(await service.get(owner, first, 'files'), original);
  assert.deepEqual((await service.get(owner, second, 'versions')).versions.map((job) => job.id), [second, first]);
  assert.equal((await service.get({ ...owner, tenant: 'b' }, second, 'versions')).status, 404);
  assert.equal((await service.start({ ...owner, tenant: 'b' }, scope, 'Cambio', randomUUID(), first, 'revise')).status, 404);
  const resumed = randomUUID();
  const plan = interpret('Calculadora científica');
  await memory.save({
    id: resumed, owner, scope, instruction: 'Calculadora científica', status: 'verifying',
    createdAt: Date.now(), deadline: Date.now() + 20_000, attempts: 1,
    project: { id: resumed, revision: 1, required: plan.sections, plan, files: compile(plan), diagnostics: [] },
  });
  const recovered = createAutonomyChat({ ...options, memory: createJobMemory(path) });
  recovered.recover();
  await wait(recovered, resumed, 'completed');
  assert.equal((await memory.load(resumed)).attempts, 1);
  const stopped = randomUUID(), continued = randomUUID();
  await memory.save({
    id: stopped, owner, scope, instruction: 'Calculadora científica', status: 'cancelled',
    createdAt: Date.now() - 120_000, deadline: 0, attempts: 1,
    project: { id: stopped, revision: 1, required: plan.sections, plan, diagnostics: [] },
  });
  const otherScope = randomUUID();
  assert.equal((await recovered.start(owner, otherScope, '', continued, stopped, 'continue')).status, 404);
  // Use a second owner to exercise continuation without bypassing the per-minute allocation.
  const secondOwner = { user: 'second', tenant: 'a' };
  await memory.save({ ...await memory.load(stopped), owner: secondOwner });
  assert.equal((await recovered.start(secondOwner, scope, '', continued, stopped, 'continue')).status, 202);
  for (let i = 0; i < 100 && (await recovered.get(secondOwner, continued, 'status')).job.status !== 'completed'; i++) {
    await pause(10);
  }
  assert.match((await recovered.get(secondOwner, continued, 'artifact')).html, /Calculadora científica/);
});

test('simulated Ollama and Codex use the same schema and real provider entry points stay off', async () => {
  const plan = interpret('Página empresarial con contacto');
  const disabled = createOllamaProjectAdapter({
    validate: validatePlan, model: 'qwen-coder', transport: () => assert.fail('unexpected network'),
  });
  await assert.rejects(disabled.plan('test'), /open_model_disabled/);
  let calls = 0;
  const simulated = createOllamaProjectAdapter({
    enabled: true, authorize: () => true, model: 'qwen-coder', validate: validatePlan,
    transport: async (url, options) => {
      calls++;
      assert.equal(url, 'http://127.0.0.1:11434/api/chat');
      assert.equal(options.redirect, 'error');
      return Response.json({ message: { content: JSON.stringify(plan) } });
    },
  });
  assert.deepEqual(await simulated.plan('Página empresarial'), plan);
  assert.equal(calls, 1);

  const codex = createOfficialCodexAdapter({
    enabled: true, validateOutput: validatePlan, outputSchema: { type: 'object' },
    withAuthorizedWorker: async (_request, invoke) => invoke({ workingDirectory: '/isolated', environment: {} }),
    loadSdk: async () => ({ Codex: class {
      startThread() { return { run: async () => ({ finalResponse: JSON.stringify(plan) }) }; }
    } }),
  });
  assert.deepEqual(await codex.execute({ phase: 'build', instruction: 'Página empresarial' }), plan);
});
