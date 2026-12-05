'use strict';
// One real synthetic FREE request, exclusively with a dedicated zero-budget key.
// Run explicitly; never import as a side effect of the server or CI unit tests.
const MODEL='nvidia/nemotron-3.5-lightning:free';
const BASE='https://openrouter.ai/api/v1';
const zero=x=>typeof x==='number'?x===0:typeof x==='string'&&/^0(?:\.0+)?$/.test(x);
async function smoke({env=process.env,fetchImpl=fetch}={}){
 const key=env.HIGHLANDER_FREE_SMOKE_KEY;
 if(env.HIGHLANDER_FREE_SMOKE_CONFIRM!=='true'||typeof key!=='string'||!key.trim()||
   [env.OPENROUTER_KEY,env.HIGHLANDER_PREMIUM_OPENROUTER_KEY].includes(key))
   throw Error('smoke_key_required');
 async function call(path,body){
  const r=await fetchImpl(BASE+path,{method:body?'POST':'GET',redirect:'error',
    signal:AbortSignal.timeout(30000),headers:{Authorization:'Bearer '+key,
    ...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  if(!r.ok){
   // Never log raw provider errors, request bodies, headers, or credentials.
   const stage=path==='/key'?'key':path==='/chat/completions'?'completion':'catalog';
   let reason='other';
   try{
    const message=String((await r.json())?.error?.message??'');
    if(/data policy|data collection|privacy|zero data retention|\bzdr\b/i.test(message))reason='privacy_policy';
    else if(/no endpoints|no available provider|no provider/i.test(message))reason='no_eligible_endpoint';
    else if(/rate limit|quota/i.test(message))reason='quota';
    else if(/credit|balance|payment/i.test(message))reason='budget';
   }catch{}
   throw Error('smoke_'+stage+'_http_'+r.status+'_'+reason);
  }
  return r.json();
 }
 const info=(await call('/key')).data;
 if(!info||info.is_free_tier!==true||info.is_management_key!==false||
   info.limit!==0||info.limit_remaining!==0||info.usage!==0||
   !Number.isInteger(info.free_model_daily_requests?.remaining)||
   info.free_model_daily_requests.remaining<1)throw Error('smoke_zero_budget_unverified');
 const catalog=(await call('/models/'+MODEL+'/endpoints')).data;
 if(catalog?.id!==MODEL||!Array.isArray(catalog.endpoints))throw Error('smoke_model_unverified');
 const endpoint=catalog.endpoints.find(e=>e.model_id===MODEL&&
   typeof e.tag==='string'&&/^[a-zA-Z0-9._/-]{1,100}$/.test(e.tag)&&
   typeof e.provider_name==='string'&&e.provider_name&&
   // Free endpoint metadata may omit request pricing; the explicit request
   // ceiling of zero below remains mandatory. Every returned price must be zero.
   ['prompt','completion'].every(k=>Object.hasOwn(e.pricing??{},k)&&zero(e.pricing[k]))&&
   Object.values(e.pricing).every(zero)&&Array.isArray(e.supported_parameters)&&
   e.supported_parameters.includes('max_tokens'));
 if(!endpoint)throw Error('smoke_no_zero_price_endpoint');
 // Only this synthetic message, never user data. No fallback or retries.
 const result=await call('/chat/completions',{model:MODEL,
   messages:[{role:'user',content:'Responde únicamente: OK'}],stream:false,
   max_tokens:64,
   provider:{only:[endpoint.tag],allow_fallbacks:false,require_parameters:true,
     max_price:{prompt:0,completion:0,request:0},data_collection:'deny'}});
 if(result.model!==MODEL||result.provider!==endpoint.provider_name||
   result.usage?.cost!==0||!Number.isInteger(result.usage.completion_tokens)||
   result.usage.completion_tokens<0||result.usage.completion_tokens>64||
   !result.choices?.[0]?.message?.content?.trim())throw Error('smoke_usage_unverified');
 const after=(await call('/key')).data;
 if(after?.usage!==0||after?.limit_remaining!==0)throw Error('smoke_charge_review');
 return {status:'verified_zero_cost',model:MODEL,completionTokens:result.usage.completion_tokens};
}
if(require.main===module)smoke().then(result=>console.log(JSON.stringify(result)))
 .catch(err=>{console.error(/^smoke_[a-z0-9_]+$/.test(err.message)?err.message:'smoke_failed');process.exitCode=1;});
module.exports={smoke};
