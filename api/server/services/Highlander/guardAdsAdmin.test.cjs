'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {prepareCampaign,createAdsDraft}=require('./guardAds');
const {MODULES,createAdminReader}=require('./guardAdmin');
const account={id:'u',verified:true,active:true,adsAllowed:true};
const advertiser={id:'ad1',ownerId:'u',ownershipVerified:true,paymentMethodVerified:true,
  country:'CO',currency:'COP',approvedBudgetMinor:100000};
const input={currency:'COP',objective:'traffic',placements:['facebook','instagram'],
  targetCountry:'MX',totalMinor:50000,days:5,name:'Mi negocio',copy:'Conoce nuestros productos'};
const draft=(patch={})=>prepareCampaign({account,advertiser,input,now:100,...patch});
test('campaign draft uses advertiser budget and never charges or publishes',()=>{
  const d=draft();assert.equal(d.totalMinor,50000);assert.equal(d.currency,'COP');
  assert.equal(d.chargedMinor,0);assert.equal(d.published,false);
  assert.equal(d.requiresHumanApproval,true);assert.equal(d.requiresPolicyReview,true);
});
test('campaign denies unverified ownership, wrong account and payment method',()=>{
  for(const patch of [{ownerId:'other'},{ownershipVerified:false},{paymentMethodVerified:false}])
    assert.throws(()=>draft({advertiser:{...advertiser,...patch}}),/ads_not_authorized/);
  assert.throws(()=>draft({account:{...account,verified:false}}),/ads_not_authorized/);
});
test('campaign rejects excessive budget, currency mismatch and unsupported placements',()=>{
  for(const patch of [{totalMinor:100001},{totalMinor:0},{currency:'MXN'},{days:31},
    {placements:['facebook','facebook']},{placements:['unknown']},{objective:'unknown'}])
    assert.throws(()=>draft({input:{...input,...patch}}));
});
test('ads storage accepts only private draft with correct owner',async()=>{
  const opts={env:{HIGHLANDER_ADS_ENABLED:'true'},now:()=>100,
    loadAccount:async()=>account,loadAdvertiser:async()=>advertiser};
  let calls=0;
  const run=createAdsDraft({...opts,storeDraft:async({campaign})=>{
    calls++;assert.equal(campaign.published,false);return {id:'d1',ownerId:'u',published:false};}});
  assert.equal((await run({userId:'u',advertiserId:'ad1',input})).draftId,'d1');
  assert.equal(calls,1);
  await assert.rejects(run({userId:'other',advertiserId:'ad1',input}),/ads_not_authorized/);
  const wrong=createAdsDraft({...opts,storeDraft:async()=>({id:'d1',ownerId:'other',published:false})});
  await assert.rejects(wrong({userId:'u',advertiserId:'ad1',input}),/ads_storage_unverified/);
});
function adminFixture(patch={}){
  const calls=[];
  const read=createAdminReader({env:{HIGHLANDER_ADMIN_ENABLED:'true'},now:()=>500000,
    loadAdmin:async id=>({id,role:'owner',active:true,mfaVerified:true,stepUpAt:499999}),
    auditAccess:async v=>{calls.push(['audit',v]);return true;},
    readMetrics:async({view})=>{calls.push(['read',view]);return {
      users:10,paidUsers:2,modules:MODULES.map(name=>({name,status:'testing',apiKey:'secret'})),
      currencies:[{currency:'COP',receivedMinor:100000,refundedMinor:0,heldCommissionMinor:10000,
        paidCommissionMinor:0,bankAccount:'secret'},{currency:'MXN',receivedMinor:1000,refundedMinor:0,
        heldCommissionMinor:100,paidCommissionMinor:0}],apiSpentMicros:10,apiHeldMicros:5,
      openIncidents:2,heldPayouts:1,quarantinedRoutes:1,rawChats:'secret'};},...patch});
  return {calls,read:(view='operations')=>read({userId:'u',view})};
}
test('admin audits before reading and strips raw secrets',async()=>{
  const f=adminFixture();const r=await f.read();
  assert.equal(r.readOnly,true);assert.equal(r.data.users,10);
  assert.deepEqual(f.calls.map(x=>x[0]),['audit','read']);
  assert.equal(r.data.modules[0].apiKey,undefined);assert.equal(r.data.rawChats,undefined);
});
test('admin finance keeps currencies separate and omits banking details',async()=>{
  const r=await adminFixture().read('finance');
  assert.equal(r.data.currencies.length,2);
  assert.equal(r.data.currencies[0].receivedMinor,100000);
  assert.equal(r.data.currencies[1].receivedMinor,1000);
  assert.equal(r.data.currencies[0].bankAccount,undefined);
});
test('admin roles cannot read unrelated reports and stale MFA is rejected',async()=>{
  for(const patch of [{role:'operations'},{role:'unknown'},{mfaVerified:false},{stepUpAt:0},{id:'other'}]){
    const f=adminFixture({loadAdmin:async()=>({id:'u',role:'owner',active:true,mfaVerified:true,stepUpAt:499999,...patch})});
    await assert.rejects(f.read('finance'),/admin_not_authorized/);assert.equal(f.calls.length,0);
  }
});
test('admin denies access without persistent audit and rejects invalid metrics',async()=>{
  let reads=0;const f=adminFixture({auditAccess:async()=>false,readMetrics:async()=>{reads++;}});
  await assert.rejects(f.read(),/admin_audit_unavailable/);assert.equal(reads,0);
  const g=adminFixture({readMetrics:async()=>({users:2,paidUsers:3,modules:MODULES.map(name=>({name,status:'testing'}))})});
  await assert.rejects(g.read(),/admin_metrics_inconsistent/);
});
test('disabled admin and ADS remain inert',async()=>{
  await assert.rejects(adminFixture({env:{}}).read(),/admin_disabled/);
  const run=createAdsDraft({env:{}});await assert.rejects(run({}),/ads_disabled/);
});
