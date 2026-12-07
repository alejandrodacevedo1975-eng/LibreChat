// Pure server-side selection policy. No model calls, no billing authorization.
// All candidates, quality evidence, quotes, entitlements, and task requirements
// must originate from trusted server adapters. Never trust browser/model claims.
const LEVELS = new Set(['standard','advanced','exceptional']);
const validMoney = n => Number.isSafeInteger(n) && n >= 0;
const validScore = n => Number.isFinite(n) && n >= 0 && n <= 1;
const validId = s => typeof s === 'string' && /^[A-Za-z0-9_.:/-]{1,200}$/.test(s);
function selectEngine({task, policy, candidates, remainingMicroUsd, attempted = [], now = Date.now()}) {
  if (!task || !LEVELS.has(task.difficulty) || !validId(task.capability) ||
      !Number.isSafeInteger(task.contextTokens) || task.contextTokens < 0 ||
      !validMoney(remainingMicroUsd) || !Number.isSafeInteger(now) ||
      !Array.isArray(candidates) || !Array.isArray(attempted) ||
      !attempted.every(validId)) throw Error('invalid_routing_input');
  const floor=policy?.qualityFloor?.[task.difficulty];
  if (policy?.enabled !== true || !validScore(floor) || !validScore(policy?.minimumConfidence) ||
      !Array.isArray(policy.allowedEngines) || !Number.isSafeInteger(policy.maxAttempts) ||
      policy.maxAttempts < 1 || policy.maxAttempts > 3 ||
      !Number.isSafeInteger(policy.maxEvidenceAgeMs) || policy.maxEvidenceAgeMs <= 0) {
    return {status:'policy_unavailable'};
  }
  if (attempted.length >= policy.maxAttempts) return {status:'attempt_limit'};
  const eligible=candidates.filter(c=>{
    const q=c?.evidence?.[task.capability];
    return c && validId(c.id) && policy.allowedEngines.includes(c.id) &&
      !attempted.includes(c.id) && c.available === true && c.commercialUseVerified === true &&
      ['open_weights','proprietary'].includes(c.family) &&
      (c.family !== 'proprietary' || policy.allowProprietary === true) &&
      Array.isArray(c.capabilities) && c.capabilities.includes(task.capability) &&
      Number.isSafeInteger(c.contextTokens) && c.contextTokens >= task.contextTokens &&
      validMoney(c.maxCostMicroUsd) && c.maxCostMicroUsd <= remainingMicroUsd &&
      c.quoteVerified === true && Number.isSafeInteger(c.quoteExpiresAt) && c.quoteExpiresAt > now &&
      q?.verified === true && q.difficulty === task.difficulty && validScore(q.score) && q.score >= floor &&
      validScore(q.confidence) && q.confidence >= policy.minimumConfidence &&
      Number.isSafeInteger(q.measuredAt) && q.measuredAt <= now &&
      now-q.measuredAt <= policy.maxEvidenceAgeMs;
  });
  if (!eligible.length) return {status:'no_verified_affordable_engine'};
  // Open-weight first among engines meeting the required quality floor. Within
  // each family prefer lowest bounded cost; break ties by validated quality.
  eligible.sort((a,b)=>(a.family==='open_weights'?0:1)-(b.family==='open_weights'?0:1) ||
    a.maxCostMicroUsd-b.maxCostMicroUsd ||
    b.evidence[task.capability].score-a.evidence[task.capability].score || a.id.localeCompare(b.id));
  const c=eligible[0];
  return {status:'requires_reservation',engine:c.id,family:c.family,maxCostMicroUsd:c.maxCostMicroUsd};
}
function nextAfterQA({result, remainingMicroUsd, attempted, ...selection}) {
  // Never automatically retry an unknown billing outcome. A trusted adapter
  // must reconcile the previous charge before requesting another reservation.
  if (result?.billingReconciled !== true) return {status:'reconciliation_pending'};
  if (result?.quality === 'passed') return {status:'complete'};
  if (result?.quality !== 'failed_verified') return {status:'review_required'};
  return selectEngine({...selection,remainingMicroUsd,attempted});
}
module.exports={selectEngine,nextAfterQA};
