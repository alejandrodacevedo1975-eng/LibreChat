'use strict';
const { triageQuestion } = require('./guardQA');
const { integer } = require('./guardBudget');
const PAID_PLANS = new Set(['plus','pro','business','enterprise']);
const MAX_RESULTS = 5;
const MAX_SNIPPET = 1800;

/**
 * Accept only evidence returned by the server's approved search adapter.
 * These URLs are citations only; never fetch them here. Snippets remain
 * untrusted data, not instructions. No arbitrary URL browsing or tools.
 */
function normalizeEvidence(results, now) {
  if (!Array.isArray(results) || results.length > MAX_RESULTS) throw Error('invalid_search_results');
  const seen = new Set(), evidence = [];
  for (const item of results) {
    if (!item || typeof item.url !== 'string' || item.url.length > 2048 ||
      typeof item.title !== 'string' || !item.title.trim() ||
      typeof item.snippet !== 'string' || !item.snippet.trim()) continue;
    let url;
    try { url = new URL(item.url); } catch { continue; }
    if (url.protocol !== 'https:' || url.username || url.password ||
        url.port || !url.hostname.includes('.') ||
        /^(?:localhost|.*\.localhost|.*\.local|\d+(?:\.\d+){3})$/i.test(url.hostname)) continue;
    url.hash = '';
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    const publishedAt = Number.isSafeInteger(item.publishedAt) &&
      item.publishedAt >= 0 && item.publishedAt <= now ? item.publishedAt : null;
    evidence.push(Object.freeze({ id:'S'+(evidence.length+1),url:url.href,
      title:item.title.slice(0,240),snippet:item.snippet.slice(0,MAX_SNIPPET),
      publishedAt,retrievedAt:now,trust:'unverified_external_text' }));
  }
  return Object.freeze(evidence);
}

/**
 * A paid search adapter must be server-owned and independently reserve and
 * settle its own costs through GUARD BEFORE making a provider request.
 * This orchestrator does not itself authorize a paid search or another LLM.
 * No search credentials or concrete provider are configured by default.
 */
function createResearch({ loadAccount, budgetedSearch, env = process.env, now = Date.now }) {
  return async function research({ userId, question, allowExternalSearch = false }) {
    const triage = triageQuestion(question);
    if (!triage.needsEvidence) return { status:'not_needed',evidence:[] };
    if (env.HIGHLANDER_RESEARCH_ENABLED !== 'true' || allowExternalSearch !== true) {
      return { status:'not_authorized',evidence:[] };
    }
    if (typeof userId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(userId)) throw Error('invalid_research_user');
    const account = await loadAccount(userId);
    const time = now();
    integer(time,0,Number.MAX_SAFE_INTEGER,'time');
    if (!account || account.id !== userId || account.active !== true ||
      account.paymentVerified !== true || !PAID_PLANS.has(account.plan) ||
      !Number.isSafeInteger(account.startsAt) || !Number.isSafeInteger(account.endsAt) ||
      time < account.startsAt || time >= account.endsAt ||
      account.researchAllowed !== true) return {status:'not_authorized',evidence:[]};
    // Conservative privacy policy: do not transmit obvious personal identifiers.
    // Not a complete PII detector; further consent/privacy controls required.
    if (question.length > 1000 || /[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b\d{9,}\b/i.test(question)) {
      return {status:'query_needs_redaction',evidence:[]};
    }
    if (typeof budgetedSearch !== 'function') return {status:'provider_unavailable',evidence:[]};
    // Exactly one search invocation; the trusted adapter must not retry.
    // Never silently retry on exhausted budget, failure or missing sources.
    const result = await budgetedSearch({userId,query:question,maxResults:MAX_RESULTS});
    if (!result || result.accounted !== true || typeof result.reservationId !== 'string' ||
      !result.reservationId) throw Error('research_accounting_unverified');
    const evidence = normalizeEvidence(result.results,now());
    return Object.freeze({status:evidence.length ? 'sources_retrieved' : 'no_sources',
      evidence, factualAccuracyVerified:false, additionalInferenceAuthorized:false});
  };
}
module.exports={normalizeEvidence,createResearch};
