'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createPilotRuntime,PILOT_DB}=require('./guardPilotRuntime');
const {CANDIDATES,QUOTA_SCOPE}=require('./guardFreeCatalog');
const {REFERENCES}=require('./guardPremiumCatalog');
const {WINDOW_MS}=require('./guardFree');
const freeModel=CANDIDATES[0].model;
const plusModel=REFERENCES.find(r=>r.minPlan==='plus'&&r.model.startsWith('google/')).model;
const proModel=REFERENCES.find(r=>r.minPlan==='pro'&&r.model.startsWith('google/')).model;
const now=100;
const commonReview={enabled:true,commercialUseApproved:true,privacyApproved:true,
  outputIncludesReasoning:true,provider:'fixture',reviewedAt:1};
function seed(){
  const minute='provider:'+QUOTA_SCOPE+':minute:0',day='provider:'+QUOTA_SCOPE+':day:0';
  const freeReview={...commonReview,model:freeModel,freeCredentialIsolated:true,noPaidFallback:true,
    providerPriceZeroVerified:true,inputRate:0,outputRate:0,extraRate:0,responseProvider:'Fixture'};
  const premiumReviews=REFERENCES.map(r=>({...r,...commonReview,priceVerified:true,noExtraChargesVerified:true}));
  const account=id=>({_id:id,synthetic:true,verified:true,active:true,plan:'free'});
  const paid=(id,plan)=>({...account(id),plan,paymentVerified:true,startsAt:0,endsAt:1000,period:'p'});
  const budget=_id=>({_id,active:true,startsAt:0,endsAt:1000,availableMicros:1000000,heldMicros:0,spentMicros:0});
  return {
    pilot_accounts:[account('free1'),account('free2'),paid('plus1','plus'),paid('pro1','pro'),
      {...account('inactive'),active:false},{...account('real'),synthetic:false}],
    pilot_config:[
      {_id:'free_reviews',synthetic:true,reviews:[freeReview]},
      {_id:'premium_reviews',synthetic:true,reviews:premiumReviews},
      {_id:'free_quota_policy',synthetic:true,bucketIds:[minute,day],expiresAt:1000},
      ...[freeModel,...REFERENCES.map(r=>r.model)].map(model=>({_id:'route:'+model,synthetic:true,enabled:true,provider:'fixture',expiresAt:1000})),
    ],
    pilot_free_buckets:[minute,day].map(_id=>({_id,active:true,startsAt:0,endsAt:1000,
      remainingRequests:10,remainingTokens:20000})),
    pilot_free_admissions:[],pilot_audit:[],
    pilot_budgets:['global:p','user:plus1:p','user:pro1:p'].map(budget),
    pilot_reservations:[],
  };
}
/** Serialized transaction double; exercises real guard functions, not real MongoDB. */
function fakeDb(){
  const state=seed();let chain=Promise.resolve();let serial=0;
  const clone=x=>JSON.parse(JSON.stringify(x));
  function matches(d,q){
    return Object.entries(q).every(([k,v])=>{
      if(k==='$or')return v.some(s=>matches(d,s));
      if(v&&typeof v==='object')return Object.entries(v).every(([op,n])=>
        op==='$gte'?d[k]>=n:op==='$lte'?d[k]<=n:op==='$gt'?d[k]>n:op==='$exists'?(d[k]!==undefined)===n:false);
      return d[k]===v;
    });
  }
  const db={databaseName:PILOT_DB,collection(name){return{
    async findOne(q){const d=state[name].find(d=>matches(d,q));return d?clone(d):null;},
    async insertOne(d){const doc=clone(d);doc._id??='audit-'+(++serial);
      if(state[name].some(x=>x._id===doc._id))throw Error('duplicate');
      state[name].push(doc);return {insertedId:doc._id};},
    async updateOne(q,u,opts={}){
      let d=state[name].find(d=>matches(d,q));
      if(!d&&opts.upsert){
        if(state[name].some(x=>x._id===q._id))throw Error('duplicate');
        state[name].push({_id:q._id,...clone(u.$setOnInsert??{})});return {matchedCount:0,modifiedCount:0};
      }
      if(!d)return {matchedCount:0,modifiedCount:0};
      const old=JSON.stringify(d);
      Object.assign(d,u.$set??{});for(const [k,v] of Object.entries(u.$inc??{}))d[k]=(d[k]??0)+v;
      return {matchedCount:1,modifiedCount:JSON.stringify(d)===old?0:1};
    },
  };}};
  const client={startSession:()=>({withTransaction(fn){
    const job=chain.then(async()=>{const backup=clone(state);
      try{return await fn();}catch(e){Object.assign(state,backup);throw e;}});
    chain=job.catch(()=>{});return job;
  },async endSession(){}})};
  return {db,client,state};
}
function fixture(patch={}){
  const f=fakeDb(),calls=[];let serial=0;
  const options={client:f.client,db:f.db,env:{HIGHLANDER_PILOT_MODE:'simulation'},
    now:()=>now,newId:()=> 'integration_'+String(++serial).padStart(8,'0'),
    countInputTokens:async()=>100,
    simulatedFetch:async(url,req)=>{
      const b=JSON.parse(req.body);calls.push(b);
      if(url!=='https://openrouter.ai/api/v1/chat/completions')throw Error('unexpected');
      const cost=b.model.endsWith(':free')?0:0.001;
      return {ok:true,json:async()=>({id:'generation-'+calls.length,model:b.model,provider:'Fixture',
        usage:{cost,prompt_tokens:90,completion_tokens:20},
        choices:[{message:{content:'Respuesta simulada'}}]})};
    },...patch};
  const run=createPilotRuntime(options);
  return {...f,calls,options,run};
}
test('pilot refuses production database and non-simulation mode',()=>{
  const f=fixture();
  assert.throws(()=>createPilotRuntime({...f.options,env:{}}),/pilot_isolation_required/);
  assert.throws(()=>createPilotRuntime({...f.options,db:{...f.db,databaseName:'LibreChat'}}),/pilot_isolation_required/);
});
test('CORE -> FREE -> GUARD quota -> simulated provider -> QA, no paid fallback',async()=>{
  const f=fixture();
  const r=await f.run.chat({userId:'free1',text:'Hola',model:'openai/paid',plan:'pro'});
  assert.equal(r.text,'Respuesta simulada');assert.equal(r.simulated,true);assert.equal(r.tier,'free');
  assert.equal(r.model,undefined);assert.equal(r.windowEnd,WINDOW_MS);
  assert.equal(f.calls[0].model,freeModel);assert.equal(f.calls[0].provider.allow_fallbacks,false);
  assert.equal(f.state.pilot_free_admissions.length,1);assert.equal(f.state.pilot_audit.length,1);
  assert.equal(f.state.pilot_reservations.length,0);
  await f.run.chat({userId:'free1',text:'Hola otra vez'});
  await f.run.chat({userId:'free1',text:'Gracias'});
  await assert.rejects(f.run.chat({userId:'free1',text:'Cuarto mensaje'}),/free_quota_exhausted/);
  assert.equal(f.calls.length,3);
});
test('global quota shared across users; missing route or non-synthetic account denied',async()=>{
  const f=fixture();f.state.pilot_free_buckets[0].remainingRequests=1;
  await f.run.chat({userId:'free1',text:'Hola'});
  await assert.rejects(f.run.chat({userId:'free2',text:'Hola'}),/free_quota_exhausted/);
  await assert.rejects(f.run.chat({userId:'real',text:'Hola'}),/guarded_chat_not_authorized/);
  await assert.rejects(f.run.chat({userId:'inactive',text:'Hola'}),/guarded_chat_not_authorized/);
  assert.equal(f.calls.length,1);
});
test('nonzero free cost quarantines route, persists incident and blocks next request',async()=>{
  let calls=0;
  const f=fixture({simulatedFetch:async(_url,req)=>{
    calls++;const b=JSON.parse(req.body);
    return {ok:true,json:async()=>({id:'generation-bad',model:b.model,provider:'Fixture',
      usage:{cost:0.001,prompt_tokens:90,completion_tokens:20},choices:[{message:{content:'bad'}}]})};
  }});
  await assert.rejects(f.run.chat({userId:'free1',text:'Hola'}),/free_usage_unverified/);
  assert.equal(f.state.pilot_audit[0].quarantine,true);
  assert.equal(f.state.pilot_config.find(x=>x._id==='route:'+freeModel).enabled,false);
  await assert.rejects(f.run.chat({userId:'free2',text:'Hola'}),/free_route_unavailable/);
  assert.equal(calls,1);
});
test('premium ordinary/complex routing respects entitlements and settles real ledger logic',async()=>{
  const f=fixture();
  const p=await f.run.chat({userId:'plus1',text:'Audita el código'});
  assert.equal(p.tier,'premium');assert.equal(f.calls[0].model,plusModel);
  const q=await f.run.chat({userId:'pro1',text:'Audita el código'});
  assert.equal(q.tier,'premium');assert.equal(f.calls[1].model,proModel);
  assert.equal(f.state.pilot_reservations.length,2);
  assert.equal(f.state.pilot_reservations[0].state,'settled');
  assert.equal(f.state.pilot_budgets.find(x=>x._id==='global:p').heldMicros,0);
  assert.equal(f.state.pilot_budgets.find(x=>x._id==='global:p').spentMicros,2110);
});
test('premium with exhausted budget cannot reach the provider or free fallback',async()=>{
  const f=fixture();f.state.pilot_budgets.find(x=>x._id==='user:plus1:p').availableMicros=1;
  await assert.rejects(f.run.chat({userId:'plus1',text:'Hola'}),/budget_unavailable/);
  assert.equal(f.calls.length,0);assert.equal(f.state.pilot_reservations.length,0);
});
test('QA signals missing evidence without initiating another inference',async()=>{
  const f=fixture();const r=await f.run.chat({userId:'free1',text:'Precio actual de una API'});
  assert.equal(r.quality.issues.includes('evidence_missing'),true);
  assert.equal(r.quality.factualAccuracyVerified,false);assert.equal(f.calls.length,1);
});
module.exports={seed};
