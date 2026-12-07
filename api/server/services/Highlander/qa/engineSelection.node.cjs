const test=require('node:test');
const assert=require('node:assert/strict');
const {selectEngine,nextAfterQA}=require('../engineSelection');
const now=1000000;
const policy={enabled:true,qualityFloor:{standard:.7,advanced:.85,exceptional:.95},minimumConfidence:.8,allowedEngines:['open','premium','cheap'],allowProprietary:true,maxAttempts:2,maxEvidenceAgeMs:10000};
const engine=(id,family,score,cost,difficulty='advanced')=>({id,family,available:true,commercialUseVerified:true,capabilities:['coding'],contextTokens:64000,maxCostMicroUsd:cost,quoteVerified:true,quoteExpiresAt:now+1000,evidence:{coding:{verified:true,difficulty,score,confidence:.95,measuredAt:now-1}}});
const open=engine('open','open_weights',.9,100),premium=engine('premium','proprietary',.99,1000),cheap=engine('cheap','open_weights',.6,1);
const input={task:{capability:'coding',difficulty:'advanced',contextTokens:8000},policy,candidates:[premium,open,cheap],remainingMicroUsd:2000,now};
test('selects an affordable open model meeting quality rather than cheapest overall',()=>{
  assert.equal(selectEngine(input).engine,'open');
  assert.equal(selectEngine(input).status,'requires_reservation');
});
test('exceptional task escalates if open model falls below quality threshold',()=>{
  const r=selectEngine({...input,task:{...input.task,difficulty:'exceptional'},candidates:[engine('open','open_weights',.9,100,'exceptional'),engine('premium','proprietary',.98,1000,'exceptional')]});
  assert.equal(r.engine,'premium');
});
test('rejects unverified cost, license, capability, context, stale quality, or overbudget',()=>{
  for(const bad of [{quoteVerified:false},{commercialUseVerified:false},{contextTokens:1},{capabilities:[]},{quoteExpiresAt:now},{maxCostMicroUsd:2001},{evidence:{coding:{...open.evidence.coding,measuredAt:now-10001}}}]){
    assert.equal(selectEngine({...input,candidates:[{...open,...bad}]}).status,'no_verified_affordable_engine');
  }
  assert.equal(selectEngine({...input,candidates:[premium],policy:{...policy,allowProprietary:false}}).status,'no_verified_affordable_engine');
});
test('QA only escalates after reconciliation and does not repeat an attempted model',()=>{
  const next={...input,attempted:['open'],remainingMicroUsd:1200};
  assert.equal(nextAfterQA({...next,result:{quality:'failed_verified',billingReconciled:false}}).status,'reconciliation_pending');
  assert.equal(nextAfterQA({...next,result:{quality:'failed_verified',billingReconciled:true}}).engine,'premium');
  assert.equal(nextAfterQA({...next,remainingMicroUsd:500,result:{quality:'failed_verified',billingReconciled:true}}).status,'no_verified_affordable_engine');
  assert.equal(nextAfterQA({...next,attempted:['open','premium'],result:{quality:'failed_verified',billingReconciled:true}}).status,'attempt_limit');
  assert.equal(nextAfterQA({...next,result:{quality:'passed',billingReconciled:true}}).status,'complete');
});
