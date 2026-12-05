'use strict';
const { integer, MAX_MICROS } = require('./guardBudget');

const ROOT = 'https://api.muapi.ai/api/v1';
const MODELS = Object.freeze({
  'flux-2-flex': Object.freeze({ operation:'image_generate', resolution:'1k', aspect_ratio:'1:1' }),
  'ltx-2.5-text-to-video': Object.freeze({ operation:'video_generate', resolution:'720p', aspect_ratio:'16:9' }),
});
const validId = v => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v);
const dollarsToMicros = value => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw Error('muapi_cost_unknown');
  return integer(Math.ceil(value * 1e6),0,MAX_MICROS,'muapi_cost');
};
function makeRequest({model,operation,prompt,seconds}) {
  if (!Object.hasOwn(MODELS,model) || MODELS[model].operation !== operation ||
      typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000) throw Error('muapi_invalid_request');
  const {resolution,aspect_ratio} = MODELS[model];
  const body = {prompt,resolution,aspect_ratio};
  if (operation === 'video_generate') {
    if (![5,10].includes(seconds)) throw Error('muapi_invalid_duration');
    body.duration = seconds;
  } else if (seconds !== undefined) throw Error('muapi_invalid_duration');
  return body;
}

/**
 * MuAPI transport for STUDIO. Intentionally sandbox-only for submissions.
 * Live quote endpoints are public; no credential sent to pricing endpoints.
 * Sandbox must be verified via key/info before each submit or poll.
 * No top-ups, real generation, automatic retry, arbitrary endpoint or upload.
 * No public route. The trusted caller owns authentication, test job storage,
 * moderation and eventual live GUARD integration.
 */
function createMuapi({env=process.env,fetchImpl=fetch}) {
  async function json(path,{method='GET',body,key}={}) {
    const headers={Accept:'application/json'};
    if (key) headers['x-api-key']=key;
    if (body !== undefined) headers['Content-Type']='application/json';
    const response=await fetchImpl(ROOT+path,{method,headers,redirect:'error',
      signal:AbortSignal.timeout(20000),...(body===undefined?{}:{body:JSON.stringify(body)})});
    if (!response.ok) {
      await response.body?.cancel().catch(()=>{});
      throw Error('muapi_http_error');
    }
    const data=await response.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('muapi_invalid_response');
    return data;
  }
  async function quote(request) {
    const body=makeRequest(request);
    const m=await json('/models/'+request.model);
    if (m.name !== request.model || m.is_enabled !== true || m.is_coming_soon !== false ||
        m.cost_currency !== 'USD' || typeof m.dynamic_pricing !== 'boolean' ||
        (m.endpoint_url ?? m.endpoint) !== '/api/v1/'+request.model &&
        (m.endpoint_url ?? m.endpoint) !== ROOT+'/'+request.model) throw Error('muapi_model_unverified');
    let amount=m.cost;
    if (m.dynamic_pricing) {
      const e=await json('/models/'+request.model+'/estimate-cost',{method:'POST',body});
      if (e.model !== request.model || e.currency !== 'USD') throw Error('muapi_quote_unverified');
      amount=e.cost;
    } else if (m.cost_strategy !== 'fixed_cost') throw Error('muapi_quote_unverified');
    const costMicros=dollarsToMicros(amount);
    if (!costMicros) throw Error('muapi_quote_unverified');
    return Object.freeze({model:request.model,operation:request.operation,
      costMicros,currency:'USD',parameters:Object.freeze(body),status:'estimate_only'});
  }
  async function sandboxKey() {
    const key=env.HIGHLANDER_MUAPI_SANDBOX_KEY;
    if (env.HIGHLANDER_MUAPI_SANDBOX_ENABLED !== 'true' ||
      typeof key !== 'string' || !key.trim()) throw Error('muapi_sandbox_disabled');
    const info=await json('/key/info',{key});
    if (info.is_test !== true || info.environment !== 'sandbox') throw Error('muapi_not_sandbox_key');
    return key;
  }
  function checkSandboxCost(data) {
    if (!data.cost || data.cost.amount_usd !== 0 || data.cost.amount_credits !== 0 ||
        data.cost.bonus_credits_used !== 0 || data.cost.refunded !== false) throw Error('muapi_sandbox_cost_unverified');
  }
  async function submitSandbox(request) {
    const body=makeRequest(request);
    const key=await sandboxKey();
    const data=await json('/'+request.model,{method:'POST',body,key});
    if (!validId(data.request_id)) throw Error('muapi_missing_request_id');
    // Preserve provider ID for the caller even if cost is anomalous.
    try {checkSandboxCost(data);} catch {
      return Object.freeze({requestId:data.request_id,status:'review_required',simulated:true});
    }
    if (!['queued','pending','processing','completed','failed','cancelled'].includes(data.status))
      throw Error('muapi_unknown_status');
    return Object.freeze({requestId:data.request_id,status:data.status,simulated:true,costMicros:0});
  }
  async function pollSandbox(requestId) {
    if (!validId(requestId)) throw Error('muapi_invalid_request_id');
    const key=await sandboxKey();
    const data=await json('/predictions/'+requestId+'/result',{key});
    if (data.id !== requestId) throw Error('muapi_result_mismatch');
    checkSandboxCost(data);
    if (!['queued','pending','processing','completed','failed','cancelled'].includes(data.status))
      throw Error('muapi_unknown_status');
    // No remote media downloads; sandbox examples are not real generations.
    return Object.freeze({requestId,status:data.status,simulated:true,costMicros:0});
  }
  return {quote,submitSandbox,pollSandbox};
}
module.exports={MODELS,makeRequest,createMuapi};
