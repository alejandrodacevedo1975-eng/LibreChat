const test = require('node:test');
const assert = require('node:assert/strict');
const { createSecurityReporter, classifySecurityCounts } = require('../securityEvents');
const { createBrowserOriginGuard, parseOrigins, securityHeaders } = require('../browserGuard');
const { canAccessGenerationJob } = require('../jobAccess');
const { quoteMicroUsd, checkBudget, settlement } = require('../guardFinance');
const { createFinanceGateway } = require('../financeGateway');

test('security event never includes private request data', () => {
  const events = [];
  const report = createSecurityReporter({ sink: (event) => events.push(event), now: () => new Date('2026-12-05T00:00:00Z') });
  assert.equal(report('browser_origin_denied', 'POST', { password: 'secret' }), true);
  assert.equal(report('unknown', 'GET'), false);
  assert.equal(report('generation_access_denied', 'secret'), true);
  assert.deepEqual(events, [
    { component: 'highlander_guard', type: 'browser_origin_denied', at: '2026-12-05T00:00:00.000Z', method: 'POST' },
    { component: 'highlander_guard', type: 'generation_access_denied', at: '2026-12-05T00:00:00.000Z' },
  ]);
});
test('alerts use configured thresholds and reject invalid counters', () => {
  assert.deepEqual(classifySecurityCounts({ browser_origin_denied: 10 }, { browser_origin_denied: 10, generation_access_denied: 3 }), [
    { type: 'browser_origin_denied', count: 10, threshold: 10 },
  ]);
  assert.throws(() => classifySecurityCounts({ browser_origin_denied: -1 }, { browser_origin_denied: 10 }));
});
const origins = 'https://www.highlander-ai.com,https://highlander-ai.com';
function request(guard, method, origin) {
  let code = 200, next = false;
  guard({ method, headers: origin === undefined ? {} : { origin } }, {
    status(n) { code = n; return this; }, json() { return this; },
  }, () => { next = true; });
  return { code, next };
}
for (const [method, origin, permitted] of [
  ['POST', 'https://www.highlander-ai.com', true],
  ['POST', 'https://highlander-ai.com', true],
  ['POST', 'https://untrusted.example', false],
  ['DELETE', 'null', false],
  ['PATCH', 'https://www.highlander-ai.com.untrusted.example', false],
  ['POST', undefined, true],
  ['GET', 'https://untrusted.example', true],
  ['OPTIONS', 'https://untrusted.example', true],
]) {
  test('browser guard: ' + method + ' ' + origin, () => {
    assert.deepEqual(request(createBrowserOriginGuard({ enabled: true, origins }), method, origin), { code: permitted ? 200 : 403, next: permitted });
  });
}
for (const bad of ['', '*', 'http://example.com', 'https://example.com/path']) {
  test('invalid origin config: ' + bad, () => assert.throws(() => parseOrigins(bad)));
}
test('disabled browser guard preserves compatibility', () => assert.equal(request(createBrowserOriginGuard({ enabled: false }), 'POST', 'null').next, true));
test('security headers are limited to conservative defaults', () => {
  const headers = {};
  let next = false;
  securityHeaders({}, { setHeader(k,v) { headers[k]=v; } }, () => { next=true; });
  assert.deepEqual(headers, { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' });
  assert.equal(next,true);
});
test('private generation requires explicit owner and matching tenant', () => {
  const user = { id: 'a', tenantId: 't' };
  assert.equal(canAccessGenerationJob({ metadata: { userId: 'a', tenantId: 't' } }, user), true);
  for (const metadata of [{}, { userId:'b' }, { userId:'a', tenantId:'z' }, null]) {
    assert.equal(canAccessGenerationJob({ metadata }, user), false);
  }
});
const quote = { inputTokens:100, outputTokens:100, inputRate:100000, outputRate:200000, fixedMicroUsd:0 };
const caps = { userDay:100, userMonth:100, platformDay:100, platformMonth:100 };
test('financial arithmetic and budget checks', () => {
  assert.equal(quoteMicroUsd(quote),30);
  const scopes=Object.fromEntries(Object.keys(caps).map(k=>[k,{cap:100,spent:40,reserved:30}]));
  assert.equal(checkBudget({quote:30,scopes}).allowed,true);
  assert.equal(checkBudget({quote:31,scopes}).allowed,false);
  assert.equal(settlement({reserved:10,actual:15}).excess,5);
});
test('financial denial prevents provider call', async () => {
  let invoked=false;
  const gateway=createFinanceGateway({ledger:{reserve:async()=>({allowed:false})},resolvePolicy:async()=>({provider:'p',model:'m',kind:'chat',quote,caps}),reconcile:async()=>null});
  await assert.rejects(gateway({principal:{user:'u',tenant:'t'},provider:'p',model:'m',kind:'chat',invoke:async()=>{invoked=true;}}),/finance_budget_denied/);
  assert.equal(invoked,false);
});
test('unverified charge cannot settle', async () => {
  let settled=false;
  const gateway=createFinanceGateway({ledger:{reserve:async()=>({allowed:true}),settle:async()=>{settled=true;}},resolvePolicy:async()=>({provider:'p',model:'m',kind:'chat',quote,caps}),reconcile:async()=>null});
  await assert.rejects(gateway({principal:{user:'u',tenant:'t'},provider:'p',model:'m',kind:'chat',invoke:async()=>({})}),/finance_reconciliation_pending/);
  assert.equal(settled,false);
});
