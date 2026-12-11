// Prueba pura del formateo del panel (client/src/components/Highlander/Admin/format.ts).
// Requiere Node ≥ 23.6 (eliminación de tipos nativa). Etiqueta: «real local sin IA».
import test from 'node:test';
import assert from 'node:assert/strict';

const f = await import('../../../../../client/src/components/Highlander/Admin/format.ts');

test('USD ↔ micro-USD', () => {
  assert.equal(f.usdToMicro('1.5'), 1500000);
  assert.equal(f.usdToMicro('0,25'), 250000);
  assert.equal(f.usdToMicro('0'), 0);
  for (const bad of ['-1', 'abc', '1.1234567', '', '1e3']) assert.equal(f.usdToMicro(bad), null, bad);
  assert.equal(f.microToUsdText(2500000), '2.5');
});

test('COP de referencia y textos sin dato', () => {
  assert.equal(f.copFromMicro(1000000, null), 'Sin tasa COP');
  assert.match(f.copFromMicro(1000000, 4000), /4\.000/);
  assert.equal(f.formatUsd(null), 'Sin dato');
  assert.equal(f.shortId('0123456789abcdef01234567'), '…234567');
});

test('mensajes de error en español', () => {
  assert.equal(f.errorText({ response: { status: 404 } }).includes('no está habilitado'), true);
  assert.equal(f.errorText({ response: { status: 403, data: { message: 'Solo un operador' } } }), 'Solo un operador');
  assert.match(f.errorText(new Error('x')), /No se pudo/);
});
