const express = require('express');
const request = require('supertest');

const operatorId = '0123456789abcdef01234567';
const outsiderId = 'abcdef0123456789abcdef01';

jest.mock('@librechat/data-schemas', () => ({
  SystemCapabilities: { ACCESS_ADMIN: 'ACCESS_ADMIN' },
}));
jest.mock('~/server/middleware', () => ({
  // Synthetic authentication for route tests only. Does not test real JWT verification.
  requireJwtAuth: (req, res, next) => {
    const id = req.get('x-test-user');
    if (!id) return res.sendStatus(401);
    req.user = { id, tenantId: req.get('x-test-tenant') };
    return next();
  },
}));
jest.mock('~/server/middleware/roles/capabilities', () => ({
  requireCapability: (capability) => (req, res, next) => {
    if (capability !== 'ACCESS_ADMIN' || req.get('x-test-admin') !== 'yes') {
      return res.sendStatus(403);
    }
    return next();
  },
}));
jest.mock('~/server/services/Highlander/securityRuntime', () => ({
  monitor: { snapshot: jest.fn(() => ({ scope: 'process', durable: false, counts: {} })) },
}));
jest.mock('~/server/services/Highlander/usageRuntime', () => ({
  usageMonitor: { snapshot: jest.fn(() => ({ scope: 'process', durable: false, actualCostMicroUsd: null, rows: [] })) },
}));
jest.mock('~/server/services/Highlander/providerCostRuntime', () => ({
  providerCostMonitor: { snapshot: jest.fn(() => ({ scope: 'process', durable: false, actualCostMicroUsd: null, reportedMicroUsd: null, rows: [] })) },
}));
const { providerCostMonitor } = require('~/server/services/Highlander/providerCostRuntime');
const router = require('./highlanderGuard');
const { monitor } = require('~/server/services/Highlander/securityRuntime');
const { usageMonitor } = require('~/server/services/Highlander/usageRuntime');
const app = express();
app.use('/api/admin/highlander-guard', router);

const keys = ['HIGHLANDER_SECURITY_OPERATOR_IDS', 'HIGHLANDER_SECURITY_MONITOR', 'HIGHLANDER_USAGE_MONITOR', 'HIGHLANDER_PROVIDER_COST_MONITOR'];
const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
beforeEach(() => {
  jest.clearAllMocks();
  process.env.HIGHLANDER_SECURITY_OPERATOR_IDS = operatorId;
  process.env.HIGHLANDER_SECURITY_MONITOR = 'true';
  process.env.HIGHLANDER_USAGE_MONITOR = 'true';
  process.env.HIGHLANDER_PROVIDER_COST_MONITOR = 'true';
});
afterEach(() => {
  for (const key of keys) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
});
function read(path, id, admin = true, tenant) {
  let req = request(app).get('/api/admin/highlander-guard' + path);
  if (id) req = req.set('x-test-user', id);
  if (admin) req = req.set('x-test-admin', 'yes');
  if (tenant) req = req.set('x-test-tenant', tenant);
  return req;
}
describe.each(['', '/usage', '/provider-costs'])('GUARD HTTP route %s', (path) => {
  test('rejects unauthenticated requests', async () => {
    await read(path).expect(401).expect('Cache-Control', 'private, no-store');
    expect(monitor.snapshot).not.toHaveBeenCalled();
    expect(usageMonitor.snapshot).not.toHaveBeenCalled();
    expect(providerCostMonitor.snapshot).not.toHaveBeenCalled();
  });
  test('rejects operator without administrative capability', async () => {
    await read(path, operatorId, false).expect(403);
  });
  test('rejects admin outside explicit operator allowlist', async () => {
    await read(path, outsiderId).expect(403);
  });
  test('rejects operator in tenant context', async () => {
    await read(path, operatorId, true, 'tenant-a').expect(403);
  });
  test('fails closed with no configured operator', async () => {
    delete process.env.HIGHLANDER_SECURITY_OPERATOR_IDS;
    await read(path, operatorId).expect(403);
  });
  test('returns unavailable instead of fictional zero if disabled', async () => {
    process.env.HIGHLANDER_SECURITY_MONITOR = 'false';
    process.env.HIGHLANDER_USAGE_MONITOR = 'false';
    process.env.HIGHLANDER_PROVIDER_COST_MONITOR = 'false';
    await read(path, operatorId).expect(404);
    expect(monitor.snapshot).not.toHaveBeenCalled();
    expect(usageMonitor.snapshot).not.toHaveBeenCalled();
    expect(providerCostMonitor.snapshot).not.toHaveBeenCalled();
  });
  test('permits authorized read with no caching', async () => {
    const res = await read(path, operatorId).expect(200).expect('Cache-Control', 'private, no-store');
    expect(res.body.scope).toBe('process');
    expect(res.body.durable).toBe(false);
    if (path === '/usage') {
      expect(res.body.actualCostMicroUsd).toBeNull();
      expect(usageMonitor.snapshot).toHaveBeenCalledTimes(1);
    } else if (path === '/provider-costs') {
      expect(res.body.actualCostMicroUsd).toBeNull();
      expect(providerCostMonitor.snapshot).toHaveBeenCalledTimes(1);
    } else {
      expect(monitor.snapshot).toHaveBeenCalledTimes(1);
    }
  });
});

describe('STUDIO bridge requires an authenticated authorized operator', () => {
  test('rejects anonymous, ordinary admin and tenant operator', async () => {
    await read('/studio').expect(401);
    await read('/studio', outsiderId).expect(403);
    await read('/studio', operatorId, true, 'tenant-a').expect(403);
  });
  test('returns unavailable rather than zero when bridge is disabled', async () => {
    const original = process.env.HIGHLANDER_STUDIO_REPORT_ENABLED;
    try {
      process.env.HIGHLANDER_STUDIO_REPORT_ENABLED = 'false';
      await read('/studio', operatorId).expect(503).expect('Cache-Control', 'private, no-store');
    } finally {
      if (original === undefined) delete process.env.HIGHLANDER_STUDIO_REPORT_ENABLED;
      else process.env.HIGHLANDER_STUDIO_REPORT_ENABLED = original;
    }
  });
});
