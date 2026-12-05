'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {makeRequest,createMuapi}=require('./guardMuapi');
const image={model:'flux-2-flex',operation:'image_generate',prompt:'Una mesa elegante'};
const video={model:'ltx-2.5-text-to-video',operation:'video_generate',prompt:'Movimiento de cámara',seconds:5};
const zero={amount_usd:0,amount_credits:0,bonus_credits_used:0,refunded:false};
function fixture(responses,env={HIGHLANDER_MUAPI_SANDBOX_ENABLED:'true',HIGHLANDER_MUAPI_SANDBOX_KEY:'test-key'}){
  const calls=[];
  const api=createMuapi({env,fetchImpl:async(url,opts)=>{
    calls.push({url,method:opts.method,headers:opts.headers,body:opts.body?JSON.parse(opts.body):undefined});
    const item=responses.shift();if(item instanceof Error)throw item;
    if(!item)throw Error('unexpected_request');
    return {ok:true,json:async()=>item};
  }});
  return {api,calls};
}
const keyInfo={is_test:true,environment:'sandbox'};
test('only explicit approved generation payloads, no arbitrary endpoint or duration',()=>{
  assert.deepEqual(makeRequest(image),{prompt:image.prompt,resolution:'1k',aspect_ratio:'1:1'});
  assert.equal(makeRequest(video).duration,5);
  assert.throws(()=>makeRequest({...video,seconds:20}));
  assert.throws(()=>makeRequest({...image,model:'../account/topup'}));
  assert.throws(()=>makeRequest({...image,operation:'image_edit'}));
});
test('fixed live price quote sends no key and never generates',async()=>{
  const f=fixture([{name:image.model,is_enabled:true,is_coming_soon:false,cost_currency:'USD',
    dynamic_pricing:false,cost_strategy:'fixed_cost',endpoint:'/api/v1/'+image.model,cost:0.02}]);
  const r=await f.api.quote(image);assert.equal(r.costMicros,20000);
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].headers['x-api-key'],undefined);
});
test('dynamic video quote uses exact bounded generation parameters',async()=>{
  const f=fixture([{name:video.model,is_enabled:true,is_coming_soon:false,cost_currency:'USD',
    dynamic_pricing:true,endpoint_url:'/api/v1/'+video.model},
    {model:video.model,currency:'USD',cost:0.25}]);
  const r=await f.api.quote(video);assert.equal(r.costMicros,250000);
  assert.ok(f.calls[1].url.endsWith('/estimate-cost'));
  assert.deepEqual(f.calls[1].body,makeRequest(video));
  assert.equal(f.calls[1].headers['x-api-key'],undefined);
});
test('unverified endpoint or price denies quote',async()=>{
  const f=fixture([{name:image.model,is_enabled:true,is_coming_soon:false,cost_currency:'USD',
    dynamic_pricing:false,cost_strategy:'fixed_cost',endpoint:'https://other.test',cost:0.02}]);
  await assert.rejects(f.api.quote(image),/muapi_model_unverified/);
});
test('disabled or production key cannot submit',async()=>{
  const f=fixture([],{});await assert.rejects(f.api.submitSandbox(image),/muapi_sandbox_disabled/);
  assert.equal(f.calls.length,0);
  const g=fixture([{is_test:false,environment:'production'}]);
  await assert.rejects(g.api.submitSandbox(image),/muapi_not_sandbox_key/);
  assert.equal(g.calls.length,1);
});
test('sandbox submit and poll check key mode and zero accounting',async()=>{
  const f=fixture([keyInfo,{request_id:'job1',status:'processing',cost:zero},keyInfo,
    {id:'job1',status:'completed',cost:zero,outputs:['https://cdn.muapi.ai/sample.png']}]);
  const r=await f.api.submitSandbox(image);assert.equal(r.simulated,true);assert.equal(r.costMicros,0);
  const p=await f.api.pollSandbox(r.requestId);assert.equal(p.status,'completed');
  assert.equal(p.simulated,true);assert.equal(p.outputs,undefined);
  assert.equal(f.calls.length,4);
  assert.equal(f.calls[1].method,'POST');assert.equal(f.calls[3].method,'GET');
});
test('unexpected sandbox charge retains job identifier for review',async()=>{
  const f=fixture([keyInfo,{request_id:'job1',status:'processing',cost:{...zero,amount_usd:0.02}}]);
  const r=await f.api.submitSandbox(image);assert.equal(r.status,'review_required');
  assert.equal(r.requestId,'job1');assert.equal(r.costMicros,undefined);
});
test('mismatched result and unknown accounting rejected',async()=>{
  const f=fixture([keyInfo,{id:'other',status:'completed',cost:zero}]);
  await assert.rejects(f.api.pollSandbox('job1'),/muapi_result_mismatch/);
  const g=fixture([keyInfo,{id:'job1',status:'completed'}]);
  await assert.rejects(g.api.pollSandbox('job1'),/muapi_sandbox_cost_unverified/);
});
test('submit network failure never retries',async()=>{
  const f=fixture([keyInfo,new Error('timeout')]);await assert.rejects(f.api.submitSandbox(image));
  assert.equal(f.calls.length,2);
});
