const test=require('node:test');
const assert=require('node:assert/strict');
const {planQuote,resolvePlanBudget,selectForPlan}=require('../planPolicy');
const now=1000;
const principal={user:'u1',tenant:'global',blocked:false};
const entitlement={verified:true,user:'u1',tenant:'global',startsAt:500,expiresAt:2000,country:'MX',plan:'business',currency:'MXN',gross:220000,paymentVerified:true};
const expenses={verified:true,currency:'MXN',taxes:0,paymentFees:0,affiliate:22000,operatingReserve:0,profitReserve:0,fundedFree:0};
// Synthetic exchange ratio for tests only: 500 micro-USD per MXN cent.
const fx={verified:true,currency:'MXN',numerator:500,denominator:1,expiresAt:1500};
const input={principal,entitlement,expenses,fx,now};
test('catalog preserves all agreed prices in minor units',()=>{
  for(const [country,prices] of [['CO',[0,19900,49900,99900,199900]],['MX',[0,10900,24900,110000,220000]],['ES',[0,599,1299,2999,5999]]]){
    assert.deepEqual(['free','basic','plus','pro','business'].map(p=>planQuote(country,p).gross),prices);
  }
  assert.throws(()=>planQuote('MX','__proto__'),/unknown_plan/);
});
test('requires active matching identity, verified payment, expenses and exchange rate',()=>{
  assert.equal(resolvePlanBudget(input).ceilingMinor,44000);
  assert.equal(resolvePlanBudget(input).ceilingMicroUsd,22000000);
  for(const bad of [{user:'other'},{verified:false},{gross:1},{currency:'USD'},{paymentVerified:false},{expiresAt:now}]){
    assert.throws(()=>resolvePlanBudget({...input,entitlement:{...entitlement,...bad}}));
  }
  assert.throws(()=>resolvePlanBudget({...input,fx:{...fx,expiresAt:now}}),/fx_not_verified/);
  assert.throws(()=>resolvePlanBudget({...input,principal:{...principal,blocked:true}}),/active_entitlement/);
});
test('unfunded free plan yields zero; paid allowance cannot be added as free funding',()=>{
  const free={...entitlement,plan:'free',gross:0,paymentVerified:false};
  const e={...expenses,affiliate:0};
  assert.equal(resolvePlanBudget({...input,entitlement:free,expenses:e}).ceilingMinor,0);
  assert.throws(()=>resolvePlanBudget({...input,entitlement:free,expenses:{...e,fundedFree:10}}),/free_funding_not_verified/);
  assert.equal(resolvePlanBudget({...input,entitlement:free,expenses:{...e,fundedFree:10,freeFundingVerified:true}}).ceilingMinor,10);
});
test('selector receives remaining budget after durable usage and reservations',()=>{
  const task={capability:'coding',difficulty:'advanced',contextTokens:100};
  const policy={enabled:true,allowedEngines:['open'],allowProprietary:false,qualityFloor:{advanced:.8},minimumConfidence:.8,maxAttempts:2,maxEvidenceAgeMs:1000};
  const candidate={id:'open',family:'open_weights',available:true,commercialUseVerified:true,capabilities:['coding'],contextTokens:1000,maxCostMicroUsd:100,quoteVerified:true,quoteExpiresAt:1500,evidence:{coding:{verified:true,difficulty:'advanced',score:.9,confidence:.9,measuredAt:900}}};
  const usage={verified:true,user:'u1',tenant:'global',startsAt:500,expiresAt:2000,committedMicroUsd:21999800,reservedMicroUsd:100};
  const request={...input,policyByPlan:{business:policy},task,candidates:[candidate],usage};
  assert.equal(selectForPlan(request).decision.engine,'open');
  assert.equal(selectForPlan({...request,usage:{...usage,reservedMicroUsd:101}}).decision.status,'no_verified_affordable_engine');
  assert.throws(()=>selectForPlan({...request,usage:{...usage,user:'other'}}),/usage_not_verified/);
});
