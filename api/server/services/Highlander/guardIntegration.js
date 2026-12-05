'use strict';
const { createFreeText } = require('./guardFreeText');
const { buildFreeCatalog, CANDIDATES } = require('./guardFreeCatalog');
const { preparePremium, REFERENCES } = require('./guardPremiumCatalog');
const { createPremiumText } = require('./guardPremium');
const { inspectAnswer } = require('./guardQA');
const { chooseHighlanderRoute } = require('./coreRouter');

const validId = x => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(x);
const ROUTE_CONFIG = Object.freeze({modelSpecs:{list:[
  {name:'highlander-fast',preset:{endpoint:'groq',model:'openai/gpt-oss-20b'}},
  {name:'highlander-pro',preset:{endpoint:'groq',model:'openai/gpt-oss-120b'}},
  {name:'highlander-general',preset:{endpoint:'HIGHLANDER',model:'openrouter/free'}},
]}});

/**
 * Guarded text-only orchestration. No fallback to the existing LibreChat
 * endpoints. No user-provided model, role, provider, account plan or cost.
 * Dependency injection is private server-side; do not accept it over HTTP.
 * Caller must authenticate, authorize tenant, and rate-limit before invoking.
 */
function createGuardedChat({
  loadAccount, loadFreeReviews, loadPremiumReviews, quota, ledger,
  countInputTokens, checkLiveRoute, loadBuckets, auditOutcome,
  env = process.env, fetchImpl = fetch, now = Date.now, newId,
}) {
  return async function chat({userId,text}) {
    if (env.HIGHLANDER_GUARDED_CHAT_ENABLED !== 'true') throw Error('guarded_chat_disabled');
    if (!validId(userId) || typeof text !== 'string' || !text.trim() ||
        text.length > 4000) throw Error('guarded_chat_invalid');
    const account = await loadAccount(userId);
    if (!account || account.id !== userId || account.verified !== true ||
        account.active !== true) throw Error('guarded_chat_not_authorized');
    const messages = [{role:'user',content:text.trim()}];
    const t = now();
    // CORE classifies difficulty using its existing deterministic classifier.
    // This route decision is advisory only; it never dispatches legacy Groq.
    const route = chooseHighlanderRoute({
      spec:'highlander-fast',endpoint:'groq',model:'openai/gpt-oss-20b',
      conversationId:'new',text:messages[0].content,
    },ROUTE_CONFIG,{HIGHLANDER_CORE_ENABLED:'true'});
    const complex = route?.spec === 'highlander-pro';
    let result;
    let tier;
    if (account.plan === 'free') {
      tier = 'free';
      const reviews = await loadFreeReviews();
      const catalog = buildFreeCatalog(reviews,t);
      const selected = CANDIDATES.find(c=>catalog.has(c.model))?.model;
      if (!selected) throw Error('free_model_not_verified');
      const call = createFreeText({
        quota,loadAccount:async id=>id===userId?account:null,
        loadReviews:async()=>reviews,countInputTokens,checkLiveRoute,
        loadBuckets,auditOutcome,env,fetchImpl,now,newId,
      });
      result = await call({userId,model:selected,messages});
    } else {
      tier = 'premium';
      const reviews = await loadPremiumReviews();
      const {catalog,entitlement} = preparePremium({subscription:account,reviews,now:t});
      // Select the lower-cost reviewed model for ordinary questions. Complex
      // requests may use a Pro-class model, only when entitled. No retries.
      const candidates = REFERENCES.filter(r=>catalog.has(r.model));
      const preferred = complex ? candidates.filter(r=>r.minPlan==='pro') :
        candidates.filter(r=>r.minPlan==='plus');
      const pool = preferred.length?preferred:candidates;
      const selected = pool.sort((a,b)=>{
        const ea=catalog.get(a.model), eb=catalog.get(b.model);
        return ea.inputRate+ea.outputRate-eb.inputRate-eb.outputRate;
      })[0]?.model;
      if (!selected) throw Error('model_not_approved');
      if (await checkLiveRoute({model:selected,entry:catalog.get(selected),tier})!==true)
        throw Error('premium_route_unavailable');
      const call = createPremiumText({
        ledger,catalog,loadEntitlement:async id=>id===userId?entitlement:null,
        countInputTokens,env,fetchImpl,now,newId,
      });
      result = await call({userId,model:selected,messages});
    }
    const qa = inspectAnswer({question:messages[0].content,answer:result.text});
    // Do not disclose the commercial provider/model name to the public UI.
    return Object.freeze({text:result.text,tier,
      ...(tier==='free'?{windowEnd:result.windowEnd}:{}),
      quality:{status:qa.status,issues:qa.issues,factualAccuracyVerified:false}});
  };
}
module.exports={createGuardedChat};
