'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const { REFERENCES,preparePremium }=require('./guardPremiumCatalog');
const { HOLD_MS,calculateCommission,preparePayout }=require('./guardFinance');
const now=100;
const sub={paymentVerified:true,active:true,plan:'plus',startsAt:0,endsAt:1000,period:'p'};
const reviews=REFERENCES.map(r=>({...r,enabled:true,commercialUseApproved:true,privacyApproved:true,
  outputIncludesReasoning:true,priceVerified:true,noExtraChargesVerified:true,provider:'test',reviewedAt:1}));
test('premium is disabled without reviews and Plus cannot access Pro models',()=>{
  assert.equal(preparePremium({subscription:sub,now}).catalog.size,0);
  assert.equal(preparePremium({subscription:sub,reviews,now}).catalog.size,3);
  assert.equal(preparePremium({subscription:{...sub,plan:'pro'},reviews,now}).catalog.size,6);
});
test('premium requires verified active paid plan',()=>{
  for(const patch of [{plan:'free'},{plan:'basic'},{paymentVerified:false},{active:false},{endsAt:100}])
    assert.throws(()=>preparePremium({subscription:{...sub,...patch},reviews,now}),/premium_subscription_required/);
});
test('premium denies stale review, unknown model, increased rate and unapproved extras',()=>{
  for(const patch of [{reviewedAt:101},{model:'openrouter/auto'},{inputRate:999999999},{noExtraChargesVerified:false}])
    assert.throws(()=>preparePremium({subscription:sub,reviews:[{...reviews[0],...patch}],now}),/premium_review_rejected/);
});
const payment={id:'pay1',customerId:'customer',subscriptionId:'sub',paidAt:10,sourceVerified:true,
  reconciled:true,status:'paid',refunded:false,disputed:false,fraudReview:'clear',country:'CO',
  currency:'COP',plan:'plus',amountMinor:49900,paidPeriod:1};
const referral={affiliateId:'affiliate',customerId:'customer',verified:true,direct:true,attributedAt:0};
const commission=(patch={},options={})=>calculateCommission({payment:{...payment,...patch},referral,now:100,...options});
test('commission rates and hold are exact',()=>{
  assert.equal(commission().amountMinor,9980);
  assert.equal(commission({plan:'pro',amountMinor:99900}).amountMinor,9990);
  assert.equal(commission().releaseAt,10+HOLD_MS);
  assert.equal(commission().status,'held');
});
test('reject false or disputed payments, free plan and self-referral',()=>{
  for(const patch of [{sourceVerified:false},{reconciled:false},{status:'pending'},{refunded:true},
    {disputed:true},{fraudReview:'review'},{plan:'free'},{currency:'MXN'},{amountMinor:0}])
    assert.throws(()=>commission(patch),/commission_not_eligible/);
  assert.throws(()=>commission({},{referral:{...referral,affiliateId:'customer'}}),/commission_not_eligible/);
});
test('renewals require explicit policy; at most six paid periods',()=>{
  assert.throws(()=>commission({paidPeriod:2}),/commission_not_eligible/);
  assert.equal(commission({paidPeriod:6},{renewalPolicy:'six-paid-periods'}).amountMinor,9980);
  assert.throws(()=>commission({paidPeriod:7},{renewalPolicy:'six-paid-periods'}),/commission_not_eligible/);
});
const risk={fraudReview:'clear',beneficiaryVerified:true,bankChangePending:false,affiliateVerified:true,affiliateId:'affiliate'};
const payout=(patch={})=>preparePayout({commission:commission(),payment,referral,now:10+HOLD_MS,risk,alreadyPaid:false,...patch});
test('payout needs completed hold and verified beneficiary and returns pending approval only',()=>{
  assert.equal(payout().status,'awaiting_human_approval');
  for(const patch of [{now:100},{alreadyPaid:true},{risk:{...risk,bankChangePending:true}},
    {risk:{...risk,beneficiaryVerified:false}},{commission:{...commission(),amountMinor:100000}}])
    assert.throws(()=>payout(patch),/payout_not_eligible/);
  assert.throws(()=>payout({payment:{...payment,refunded:true}}),/commission_not_eligible/);
});
