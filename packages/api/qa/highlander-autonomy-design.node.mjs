import assert from 'node:assert/strict';
import test from 'node:test';
import { bundle, compile, inspect, interpret, validatePlan } from '../src/highlander/autonomy/project.mts';
import { designCatalog } from '../src/highlander/autonomy/design/catalog.mts';
import { demos, sectorDemos } from '../../../scripts/highlander/design-demos.mjs';

test('industry selection is bounded and persisted across general revisions', () => {
  const inputs = [...demos, ...sectorDemos];
  for (const [id, input] of inputs) {
    const plan = interpret(input);
    assert.equal(plan.design, id);
    assert.equal(interpret('Agrega contacto', plan).design, id);
    assert.ok(validatePlan(plan));
    const files = compile(plan);
    assert.deepEqual(inspect(plan, files, plan.sections), []);
    assert.match(bundle(plan, files), new RegExp('data-design="' + id + '"'));
  }
  assert.equal(interpret('Restaurante de lujo').design, 'restaurant');
  assert.equal(interpret('Inmobiliaria de lujo').design, 'realty');
  assert.equal(interpret('Sitio para una marca de lujo').design, 'jewelry');
  assert.deepEqual(interpret('Empresa tecnológica llamada Órbita').sections, ['intro']);
  assert.equal(interpret('Calculadora científica').design, undefined);
  assert.equal(validatePlan({ ...interpret(inputs[0][1]), design: '__proto__' }), false);
});

test('design output remains local, escaped, within budget and fails verification if modified', () => {
  for (const [, instruction] of [...demos, ...sectorDemos]) {
    const plan = { ...interpret(instruction), title: '<img src=x onerror=alert(1)>' };
    const files = compile(plan);
    const html = bundle(plan, files);
    assert.ok(Buffer.byteLength(html) < 160 * 1024);
    assert.match(html, /<html lang="es">/);
    assert.match(html, /<meta name="description" content="[^"]{40,}">/);
    assert.equal([...html.matchAll(/<h1\b/g)].length, 1);
    assert.match(html, /default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:/);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.doesNotMatch(html, /<img src=x/);
    assert.doesNotMatch(html, /(?:src|href)="https?:/);
    assert.throws(() => bundle(plan, { ...files, 'app.js': 'window.test = true;' }), /verification_required/);
  }
});

const luminance = (hex) => hex.slice(1).match(/../g)
  .map((part) => Number.parseInt(part, 16) / 255)
  .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
  .reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index], 0);

test('text and accent tokens meet WCAG AA text contrast over both backgrounds', () => {
  for (const [id, { palette: [canvas, ink, accent, surface] }] of Object.entries(designCatalog)) {
    for (const background of [canvas, surface]) {
      for (const foreground of [ink, accent]) {
        const [dark, light] = [luminance(background), luminance(foreground)].sort((a, b) => a - b);
        const contrast = (light + 0.05) / (dark + 0.05);
        assert.ok(contrast >= 4.5, id + ' / ' + colorPair(background, foreground) + ' = ' + contrast);
      }
    }
  }
});

function colorPair(background, foreground) {
  return background + ' and ' + foreground;
}

test('sector composition and interactions remain distinct and direction persists in revisions', () => {
  const expected = [/class="tasting"/, /class="listing"/, /id="catalog"/, /class="system-stack"/, /class="case-list"/];
  for (const [index, [id, instruction]] of sectorDemos.entries()) {
    const plan = interpret(instruction);
    const visual = interpret('composición visual', plan);
    const editorial = interpret('estilo editorial', visual);
    assert.equal(interpret('Agrega contacto', visual).designDirection, 'visual');
    assert.equal(visual.design, id);
    assert.equal(editorial.designDirection, 'editorial');
    assert.equal(validatePlan({ ...visual, designDirection: 'unknown' }), false);
    const html = compile(visual)['index.html'];
    assert.match(html, expected[index]);
    assert.match(html, /direction-visual/);
    assert.doesNotMatch(compile(editorial)['index.html'], /direction-visual/);
  }
});
