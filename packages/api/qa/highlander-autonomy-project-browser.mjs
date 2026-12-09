import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { bundle, compile, interpret } from '../src/highlander/autonomy/project.mts';
import { dumpOfflineDom } from './highlander-autonomy-chromium.mjs';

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
  test(name + ' runs in an offline Chromium container', async () => {
    const plan = interpret(instruction);
    const html = bundle(plan, compile(plan));
    const script = `document.body.dataset.verified = (() => { ${probe} })() ? 'yes' : 'no';`;
    const sha = createHash('sha256').update(script).digest('base64');
    const instrumented = html
      .replace(/script-src '[^']+'/, (directive) => directive + " 'sha256-" + sha + "'")
      .replace('</html>', () => `<script>${script}</script></html>`);
    const stdout = await dumpOfflineDom(instrumented);
    assert.match(stdout, /<body data-verified="yes">/);
  });
}
