'use strict';
// This integration test ONLY targets a disposable local CI replica set.
// No environment URI, Atlas connection, production credentials or user data.
const test=require('node:test');
const assert=require('node:assert/strict');
const {MongoClient}=require('mongodb');
const {randomUUID}=require('node:crypto');
const {createFreeQuota,planFreeRequest,WINDOW_MS}=require('./guardFree');
const {createGuardLedger}=require('./guardLedger');
const uri='mongodb://127.0.0.1:27018/?replicaSet=guardci&directConnection=true';
const scope='ci-free';
const model='test/free-model:free';
const catalog=new Map([[model,{enabled:true,zeroCostVerified:true,
 commercialUseApproved:true,privacyApproved:true,freeCredentialIsolated:true,
 noPaidFallback:true,inputRate:0,outputRate:0,extraRate:0,expiresAt:WINDOW_MS,quotaScope:scope}]]);
const plan=id=>planFreeRequest({account:{id,verified:true,plan:'free'},
 catalog,model,inputTokens:100,now:1});
test('real MongoDB transactions: quotas, rollback, concurrent admissions and settlement',async()=>{
 const client=new MongoClient(uri,{serverSelectionTimeoutMS:10000});
 await client.connect();
 try{
  const db=client.db('guard_ci_'+randomUUID().replace(/-/g,''));
  const b=db.collection('buckets'),a=db.collection('admissions');
  const budgets=db.collection('budgets'),reservations=db.collection('reservations');
  await Promise.all(['buckets','admissions','budgets','reservations'].map(n=>db.createCollection(n)));
  const p='provider:'+scope+':minute:0',d='provider:'+scope+':day:0';
  const bucket=_id=>({_id,active:true,startsAt:0,endsAt:WINDOW_MS,remainingRequests:3,remainingTokens:1200});
  await b.insertMany([bucket(p),bucket(d)]);
  const quota=createFreeQuota({client,buckets:b,admissions:a});
  const admit=(user,id=randomUUID())=>quota.admit({request:plan(user),providerBuckets:[p,d],id,now:1});
  const outcomes=await Promise.allSettled(Array.from({length:8},(_,i)=>admit('u'+i)));
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,3);
  assert.equal(await a.countDocuments(),3);
  assert.equal((await b.findOne({_id:p})).remainingRequests,0);
  assert.equal((await b.findOne({_id:d})).remainingTokens,0);
  assert.equal(await b.countDocuments({_id:/^user:/}),3);
  await b.updateOne({_id:p},{$set:{remainingRequests:10,remainingTokens:10000}});
  await b.updateOne({_id:d},{$set:{remainingRequests:10,remainingTokens:10000}});
  const duplicate=randomUUID();
  await admit('repeat',duplicate);
  await assert.rejects(admit('repeat',duplicate),/duplicate_admission/);
  await admit('repeat');await admit('repeat');
  const before=await b.findOne({_id:p});
  await assert.rejects(admit('repeat'),/free_quota_exhausted/);
  assert.deepEqual(await b.findOne({_id:p}),before);
  assert.equal(await a.countDocuments({userId:'repeat'}),3);
  const budget=_id=>({_id,active:true,startsAt:0,endsAt:WINDOW_MS,
    availableMicros:100,heldMicros:0,spentMicros:0});
  await budgets.insertMany(['global:p','user:u:p'].map(budget));
  const ledger=createGuardLedger({client,budgets,reservations});
  const attempt=id=>ledger.reserve({userId:'u',period:'p',id,model,amountMicros:80,now:1});
  const ids=[randomUUID(),randomUUID()];
  const result=await Promise.allSettled(ids.map(attempt));
  assert.equal(result.filter(x=>x.status==='fulfilled').length,1);
  const id=ids[result.findIndex(x=>x.status==='fulfilled')];
  await ledger.recordGeneration({id,userId:'u',period:'p',generationId:'ci-gen'});
  await ledger.settle({id,userId:'u',period:'p',actualMicros:20,now:2});
  await ledger.settle({id,userId:'u',period:'p',actualMicros:20,now:3});
  const global=await budgets.findOne({_id:'global:p'});
  assert.equal(global.availableMicros,80);assert.equal(global.heldMicros,0);assert.equal(global.spentMicros,20);
  assert.equal(await reservations.countDocuments(),1);
  // The CI container is destroyed after the job; no drop operation is needed.
 }finally{await client.close();}
});
