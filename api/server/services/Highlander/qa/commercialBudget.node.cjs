const test=require('node:test');
const assert=require('node:assert/strict');
const {computeApiCeiling}=require('../commercialBudget');
const base={taxes:0,paymentFees:0,affiliate:0,operatingReserve:0,profitReserve:0,fundedFree:0};
test('Mexico paid ceilings, amounts in MXN cents',()=>{
  for(const [gross,cap] of [[10900,2180],[24900,4980],[110000,22000],[220000,44000]]){
    assert.equal(computeApiCeiling({...base,gross}),cap);
  }
});
test('expenses and profit reserve can reduce the 20 percent ceiling',()=>{
  assert.equal(computeApiCeiling({...base,gross:10900,taxes:1500,paymentFees:400,affiliate:2180,operatingReserve:3000,profitReserve:3000}),820);
  assert.equal(computeApiCeiling({...base,gross:10900,operatingReserve:11000}),0);
});
test('free generation is zero unless backed by approved funding',()=>{
  assert.equal(computeApiCeiling({...base,gross:0}),0);
  assert.equal(computeApiCeiling({...base,gross:0,fundedFree:50}),50);
  assert.throws(()=>computeApiCeiling({...base,gross:10900,fundedFree:50}),/invalid_paid/);
  assert.throws(()=>computeApiCeiling({...base,gross:10900,taxes:-1}),/invalid_budget/);
});
