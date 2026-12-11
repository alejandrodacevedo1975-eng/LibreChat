// Etiqueta: «pendiente de CI» (Jest + supertest; no se ejecuta en la VM por política de seguridad).
const express = require('express');
const request = require('supertest');

const operatorId = '0123456789abcdef01234567';
const adminId = 'abcdef0123456789abcdef01';

jest.mock('@librechat/data-schemas', () => ({ SystemCapabilities: { ACCESS_ADMIN: 'ACCESS_ADMIN' } }));
jest.mock('~/server/middleware', () => ({
  // Autenticación sintética solo para pruebas de ruta; no prueba la verificación JWT real.
  requireJwtAuth: (req, res, next) => {
    const id = req.get('x-test-user');
    if (!id) return res.sendStatus(401);
    req.user = { id, role: req.get('x-test-role') || 'USER', tenantId: req.get('x-test-tenant') };
    return next();
  },
}));
jest.mock('~/server/middleware/roles/capabilities', () => ({
  requireCapability: () => (req, res, next) => (req.get('x-test-admin') === 'yes' ? next() : res.sendStatus(403)),
}));
jest.mock('~/server/services/Highlander/securityRuntime', () => ({
  monitor: { snapshot: jest.fn(() => ({ scope: 'process', counts: {}, alerts: [] })) },
  recordSecurityEvent: jest.fn(),
}));
jest.mock('~/server/services/Highlander/usageRuntime', () => ({
  usageMonitor: { snapshot: jest.fn(() => ({ dayUtc: '2026-12-11', rows: [], providerUsage: [] })) },
}));
jest.mock('~/server/services/Highlander/providerCostRuntime', () => ({
  providerCostMonitor: { snapshot: jest.fn(() => ({ dayUtc: '2026-12-11', rows: [] })) },
}));

const { createMemoryStore, createSpendControl } = require('../highlander-adminStore');
const { createHighlanderAdminRouter } = require('../highlander-admin');

const env = { HIGHLANDER_ADMIN_PANEL: 'true', HIGHLANDER_SECURITY_OPERATOR_IDS: operatorId };
let app;
let control;
beforeEach(() => {
  control = createSpendControl({ store: createMemoryStore(), env, cacheMs: 0 });
  app = express();
  app.use('/api/admin/highlander-admin', createHighlanderAdminRouter({ control, env, resolvePlan: async () => 'free' }));
});
const as = (req, id, role = 'ADMIN', admin = true) => {
  let r = req.set('x-test-user', id).set('x-test-role', role);
  if (admin) r = r.set('x-test-admin', 'yes');
  return r;
};
const base = '/api/admin/highlander-admin';

describe('HIGHLANDER panel admin', () => {
  test('401 sin sesión, 403 sin rol ADMIN o sin capacidad, 403 con tenant', async () => {
    await request(app).get(base + '/overview').expect(401).expect('Cache-Control', 'private, no-store');
    await as(request(app).get(base + '/overview'), adminId, 'USER').expect(403);
    await as(request(app).get(base + '/overview'), adminId, 'ADMIN', false).expect(403);
    await as(request(app).get(base + '/overview'), adminId).set('x-test-tenant', 't').expect(403);
    const { events } = await control.listEvents({ limit: 50 });
    expect(events.some((e) => e.type === 'admin_access_denied')).toBe(true);
  });
  test('404 si el panel no está habilitado', async () => {
    const off = express();
    off.use(base, createHighlanderAdminRouter({ control, env: {}, resolvePlan: async () => 'free' }));
    await as(request(off).get(base + '/overview'), adminId).expect(404);
  });
  test('gasto 0 por defecto y corte activo', async () => {
    const res = await as(request(app).get(base + '/limits'), adminId).expect(200);
    expect(res.body.settings.killSwitch.active).toBe(true);
    expect(res.body.operator).toBe(false);
  });
  test('admin no operador no puede subir topes ni reanudar; operador sí', async () => {
    await as(request(app).put(base + '/limits'), adminId).send({ global: { platformDayMicroUsd: 5 } }).expect(403);
    await as(request(app).put(base + '/limits'), operatorId).send({ global: { platformDayMicroUsd: 5 } }).expect(200);
    await as(request(app).post(base + '/kill-switch'), adminId).send({ active: false, confirm: 'REANUDAR GASTO' }).expect(403);
    await as(request(app).post(base + '/kill-switch'), operatorId).send({ active: false, confirm: 'mal' }).expect(400);
    await as(request(app).post(base + '/kill-switch'), operatorId).send({ active: false, confirm: 'REANUDAR GASTO' }).expect(200);
    await as(request(app).post(base + '/kill-switch'), adminId).send({ active: true }).expect(200);
  });
  test('mutaciones exigen JSON y rechazan cross-site', async () => {
    await as(request(app).put(base + '/limits'), operatorId).set('Content-Type', 'text/plain').send('x').expect(415);
    await as(request(app).put(base + '/limits'), operatorId).set('Sec-Fetch-Site', 'cross-site')
      .send({ global: { platformDayMicroUsd: 1 } }).expect(403);
  });
  test('exportaciones CSV', async () => {
    const res = await as(request(app).get(base + '/usage.csv'), adminId).expect(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/highlander-uso-/);
    await as(request(app).get(base + '/activity.csv'), adminId).expect(200);
  });
  test('guard, actividad y respaldos responden', async () => {
    await as(request(app).get(base + '/guard'), adminId).expect(200);
    const act = await as(request(app).get(base + '/activity?type=admin_access'), adminId).expect(200);
    expect(Array.isArray(act.body.events)).toBe(true);
    const b = await as(request(app).get(base + '/backups'), adminId).expect(200);
    expect(b.body.state).toBe('sin_configurar');
  });
});
