import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { bundle, compile, interpret } from '../src/highlander/autonomy/project.mts';

const run = promisify(execFile);
const examples = [
  {
    name: 'store',
    instruction: 'Tienda verde con carrito llamada Mercado; productos: Té=7,Café=13',
    probe: `document.querySelector('[data-price="7"]').click();
      document.querySelector('[data-price="13"]').click();
      const added = document.querySelector('#cart-total').textContent === '20';
      document.querySelector('#clear-cart').click();
      return added && document.querySelector('#cart-total').textContent === '0' && document.title === 'Mercado';`,
  },
  {
    name: 'scientific',
    instruction: 'Calculadora científica llamada Ciencia, en morado',
    probe: `document.querySelector('#calculate').click();
      const rooted = document.querySelector('#answer').textContent === '3';
      document.querySelector('#operand').value = '-4';
      document.querySelector('#calculate').click();
      return rooted && document.querySelector('#answer').textContent === 'Valor inválido';`,
  },
  {
    name: 'business',
    instruction: 'Página empresarial con contacto llamada Estudio; servicios: Diseño,Soporte',
    probe: `const contact = document.querySelector('#contact-info');
      const wasHidden = contact.hidden;
      document.querySelector('#show-contact').click();
      return wasHidden && !contact.hidden && document.querySelector('#services').textContent.includes('Diseño');`,
  },
];

for (const { name, instruction, probe } of examples) {
  test(name + ' runs in an offline Chromium container', async (t) => {
    const directory = await mkdtemp('/tmp/highlander-project-');
    t.after(() => rm(directory, { recursive: true, force: true }));
    await chmod(directory, 0o755);
    const plan = interpret(instruction);
    const html = bundle(plan, compile(plan));
    const script = `document.body.dataset.verified = (() => { ${probe} })() ? 'yes' : 'no';`;
    const sha = createHash('sha256').update(script).digest('base64');
    const instrumented = html
      .replace(/script-src '[^']+'/, (directive) => directive + " 'sha256-" + sha + "'")
      .replace('</html>', () => `<script>${script}</script></html>`);
    await writeFile(join(directory, 'index.html'), instrumented, { mode: 0o644 });
    const { stdout } = await run('docker', [
      'run', '--rm', '--init', '--network=none', '--read-only', '--cap-drop=ALL',
      '--security-opt=no-new-privileges', '--pids-limit=128', '--memory=512m', '--cpus=1',
      '--tmpfs=/tmp:rw,nosuid,nodev,size=192m', '--volume', directory + ':/fixture:ro',
      'highlander-builder-browser', '--headless', '--no-sandbox', '--disable-dev-shm-usage',
      '--disable-background-networking', '--no-first-run', '--user-data-dir=/tmp/chromium',
      '--dump-dom', 'file:///fixture/index.html',
    ], { timeout: 30_000, maxBuffer: 256_000 });
    assert.match(stdout, /<body data-verified="yes">/);
  });
}
