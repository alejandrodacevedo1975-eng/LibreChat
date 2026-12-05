'use strict';
const { createGuardedChat } = require('./guardIntegration');
const { createFreeQuota } = require('./guardFree');
const { createGuardLedger } = require('./guardLedger');
const { QUOTA_SCOPE } = require('./guardFreeCatalog');

const PILOT_DB='highlander_guard_pilot';
const validId=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(x);

/**
 * Persistent pilot wiring. The caller must supply a DIFFERENT Mongo client
 * and database from LibreChat production, with access restricted to the
 * dedicated pilot DB. This factory does not connect or provision anything.
 *
 * No real provider is reachable in this pilot. The injected simulated
 * transport is used only to exercise the full accounting/control path.
 * Never expose this factory as a live AI service.
 */
function createPilotRuntime({client,db,simulatedFetch,countInputTokens,
  env={},now=Date.now,newId}) {
  if(env.HIGHLANDER_PILOT_MODE!=='simulation' ||
      db?.databaseName!==PILOT_DB || typeof simulatedFetch!=='function' ||
      typeof countInputTokens!=='function' || !client ||
      typeof client.startSession!=='function') throw Error('pilot_isolation_required');
  const accounts=db.collection('pilot_accounts');
  const config=db.collection('pilot_config');
  const buckets=db.collection('pilot_free_buckets');
  const admissions=db.collection('pilot_free_admissions');
  const incidents=db.collection('pilot_audit');
  const budgets=db.collection('pilot_budgets');
  const reservations=db.collection('pilot_reservations');
  const quota=createFreeQuota({client,buckets,admissions});
  const ledger=createGuardLedger({client,budgets,reservations});
  async function loadAccount(id) {
    if(!validId(id))throw Error('pilot_account_invalid');
    const record=await accounts.findOne({_id:id,synthetic:true,active:true});
    if(!record)return null;
    return {...record,id};
  }
  async function reviewList(id) {
    const record=await config.findOne({_id:id,synthetic:true});
    return Array.isArray(record?.reviews)?record.reviews:[];
  }
  async function checkLiveRoute({model,entry}) {
    // This is a simulated provider review, never a real tariff verification.
    const state=await config.findOne({_id:'route:'+model,synthetic:true});
    return state?.enabled===true&&state?.quarantined!==true&&
      state?.provider===entry.provider&&state?.expiresAt>now();
  }
  async function loadBuckets({scope,now:t}) {
    if(scope!==QUOTA_SCOPE)throw Error('pilot_scope_invalid');
    const policy=await config.findOne({_id:'free_quota_policy',synthetic:true});
    if(!policy||!Array.isArray(policy.bucketIds)||policy.bucketIds.length<2||
      policy.bucketIds.length>16||policy.expiresAt<=t)throw Error('pilot_quota_missing');
    // Exact server-provisioned buckets only; no automatic provider refill.
    const keys=policy.bucketIds;
    for(const id of keys){
      if(typeof id!=='string'||!id.startsWith('provider:'+scope+':'))
        throw Error('pilot_quota_invalid');
      const b=await buckets.findOne({_id:id,active:true});
      if(!b||b.startsAt>t||b.endsAt<=t)throw Error('pilot_quota_missing');
    }
    return keys;
  }
  async function auditOutcome(event) {
    const session=client.startSession();
    try{
      await session.withTransaction(async()=>{
        await incidents.insertOne({...event,at:now(),synthetic:true},{session});
        if(event.quarantine===true){
          const r=await config.updateOne({_id:'route:'+event.model,synthetic:true},
            {$set:{quarantined:true,enabled:false}},{session});
          if(r.matchedCount!==1)throw Error('pilot_route_missing');
        }
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
    }finally{await session.endSession();}
  }
  // Credentials below are deliberately inert strings. Network transport is
  // exclusively the supplied simulatedFetch, never global fetch or real keys.
  const chat=createGuardedChat({
    loadAccount,loadFreeReviews:()=>reviewList('free_reviews'),
    loadPremiumReviews:()=>reviewList('premium_reviews'),
    quota,ledger,countInputTokens,checkLiveRoute,loadBuckets,auditOutcome,
    fetchImpl:simulatedFetch,now,newId,
    env:{HIGHLANDER_GUARDED_CHAT_ENABLED:'true',HIGHLANDER_FREE_ENABLED:'true',
      HIGHLANDER_PREMIUM_ENABLED:'true',HIGHLANDER_FREE_OPENROUTER_KEY:'synthetic-free',
      HIGHLANDER_PREMIUM_OPENROUTER_KEY:'synthetic-premium'},
  });
  return Object.freeze({chat:async request=>Object.freeze({...await chat(request),simulated:true})});
}
module.exports={PILOT_DB,createPilotRuntime};
