const test = require('node:test');
const assert = require('node:assert/strict');
const { createSecurityReporter, classifySecurityCounts } = require('../securityEvents');
const { createBrowserOriginGuard, parseOrigins, securityHeaders } = require('../browserGuard');
const { canAccessGenerationJob } = require('../jobAccess');
const { quoteMicroUsd, checkBudget, settlement } = require('../guardFinance');
const { createFinanceGateway } = require('../financeGateway');

test('security event never includes private request data', () => {
  const events = [];
  const report = createSecurityReporter({ sink: (event) => events.push(event), now: () => new Date('2026-12-05T00:00:00Z') });
  assert.equal(report('browser_origin_denied', 'POST', { password: 'secret' }), true);
  assert.equal(report('unknown', 'GET'), false);
  assert.equal(report('generation_access_denied', 'secret'), true);
  assert.deepEqual(events, [
    { component: 'highlander_guard', type: 'browser_origin_denied', at: '2026-12-05T00:00:00.000Z', method: 'POST' },
    { component: 'highlander_guard', type: 'generation_access_denied', at: '2026-12-05T00:00:00.000Z' },
  ]);
});
test('alerts use configured thresholds and reject invalid counters', () => {
  assert.deepEqual(classifySecurityCounts({ browser_origin_denied: 10 }, { browser_origin_denied: 10, generation_access_denied: 3 }), [
    { type: 'browser_origin_denied', count: 10, threshold: 10 },
  ]);
  assert.throws(() => classifySecurityCounts({ browser_origin_denied: -1 }, { browser_origin_denied: 10 }));
});
const origins = 'https://www.highlander-ai.com,https://highlander-ai.com';
function request(guard, method, origin) {
  let code = 200, next = false;
  guard({ method, headers: origin === undefined ? {} : { origin } }, {
    status(n) { code = n; return this; }, json() { return this; },
  }, () => { next = true; });
  return { code, next };
}
for (const [method, origin, permitted] of [
  ['POST', 'https://www.highlander-ai.com', true],
  ['POST', 'https://highlander-ai.com', true],
  ['POST', 'https://untrusted.example', false],
  ['DELETE', 'null', false],
  ['PATCH', 'https://www.highlander-ai.com.untrusted.example', false],
  ['POST', undefined, true],
  ['GET', 'https://untrusted.example', true],
  ['OPTIONS', 'https://untrusted.example', true],
]) {
  test('browser guard: ' + method + ' ' + origin, () => {
    assert.deepEqual(request(createBrowserOriginGuard({ enabled: true, origins }), method, origin), { code: permitted ? 200 : 403, next: permitted });
  });
}
for (const bad of ['', '*', 'http://example.com', 'https://example.com/path']) {
  test('invalid origin config: ' + bad, () => assert.throws(() => parseOrigins(bad)));
}
test('disabled browser guard preserves compatibility', () => assert.equal(request(createBrowserOriginGuard({ enabled: false }), 'POST', 'null').next, true));
test('security headers are limited to conservative defaults', () => {
  const headers = {};
  let next = false;
  securityHeaders({}, { setHeader(k,v) { headers[k]=v; } }, () => { next=true; });
  assert.deepEqual(headers, { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' });
  assert.equal(next,true);
});
test('private generation requires explicit owner and matching tenant', () => {
  const user = { id: 'a', tenantId: 't' };
  assert.equal(canAccessGenerationJob({ metadata: { userId: 'a', tenantId: 't' } }, user), true);
  for (const metadata of [{}, { userId:'b' }, { userId:'a', tenantId:'z' }, null]) {
    assert.equal(canAccessGenerationJob({ metadata }, user), false);
  }
});
const quote = { inputTokens:100, outputTokens:100, inputRate:100000, outputRate:200000, fixedMicroUsd:0 };
const caps = { userDay:100, userMonth:100, platformDay:100, platformMonth:100 };
test('financial arithmetic and budget checks', () => {
  assert.equal(quoteMicroUsd(quote),30);
  const scopes=Object.fromEntries(Object.keys(caps).map(k=>[k,{cap:100,spent:40,reserved:30}]));
  assert.equal(checkBudget({quote:30,scopes}).allowed,true);
  assert.equal(checkBudget({quote:31,scopes}).allowed,false);
  assert.equal(settlement({reserved:10,actual:15}).excess,5);
});
test('financial denial prevents provider call', async () => {
  let invoked=false;
  const gateway=createFinanceGateway({ledger:{reserve:async()=>({allowed:false})},resolvePolicy:async()=>({provider:'p',model:'m',kind:'chat',quote,caps}),reconcile:async()=>null});
  await assert.rejects(gateway({principal:{user:'u',tenant:'t'},provider:'p',model:'m',kind:'chat',invoke:async()=>{invoked=true;}}),/finance_budget_denied/);
  assert.equal(invoked,false);
});
test('unverified charge cannot settle', async () => {
  let settled=false;
  const gateway=createFinanceGateway({ledger:{reserve:async()=>({allowed:true}),settle:async()=>{settled=true;}},resolvePolicy:async()=>({provider:'p',model:'m',kind:'chat',quote,caps}),reconcile:async()=>null});
  await assert.rejects(gateway({principal:{user:'u',tenant:'t'},provider:'p',model:'m',kind:'chat',invoke:async()=>({})}),/finance_reconciliation_pending/);
  assert.equal(settled,false);
});

const { createSecurityMonitor, isSecurityOperator } = require('../securityMonitor');
const { summarizeUserCosts } = require('../financeReport');
test('monitor counts and alerts once per minute per category', () => {
  let now=0;
  const alerts=[];
  const m=createSecurityMonitor({now:()=>now,onAlert:a=>alerts.push(a)});
  for(let i=0;i<12;i++) m.record('generation_access_denied','GET');
  assert.equal(m.snapshot().counts.generation_access_denied,12);
  assert.equal(alerts.length,1);
  assert.equal(m.snapshot().durable,false);
  now=60000;
  assert.equal(m.snapshot().counts.generation_access_denied,0);
  for(let i=0;i<10;i++) m.record('generation_access_denied','GET');
  assert.equal(alerts.length,2);
});
test('monitor ignores unknown event and survives alert sink failure', () => {
  const m=createSecurityMonitor({now:()=>0,onAlert:()=>{throw Error('sink failure');}});
  assert.equal(m.record('unknown','GET'),false);
  for(let i=0;i<10;i++) m.record('two_factor_rate_limited','POST');
  assert.equal(m.snapshot().counts.two_factor_rate_limited,10);
});
test('platform security operators require explicit identity and no tenant scope', () => {
  const id='0123456789abcdef01234567';
  assert.equal(isSecurityOperator({id},id),true);
  assert.equal(isSecurityOperator({id},''),false);
  assert.equal(isSecurityOperator({id,tenantId:'t'},id),false);
  assert.equal(isSecurityOperator({id:'different'},id),false);
  assert.equal(isSecurityOperator(null,id),false);
});
const ops=[
  {_id:'a',tenant:'t',user:'u',status:'settled',actual:90},
  {_id:'b',tenant:'t',user:'u',status:'reserved',quote:30},
  {_id:'c',tenant:'t',user:'v',status:'settled',actual:20},
];
test('finance report separates verified settled amounts and pending reservations', () => {
  const r=summarizeUserCosts({tenant:'t',operations:ops});
  assert.equal(r.actualMicroUsd,110);
  assert.equal(r.reservedMicroUsd,30);
  assert.deepEqual(r.rows[0],{user:'u',actualMicroUsd:90,reservedMicroUsd:30,settled:1,pending:1});
});
test('finance report fails closed for cross-tenant, duplicate or invalid monetary records', () => {
  assert.throws(()=>summarizeUserCosts({tenant:'other',operations:ops}),/report_scope_mismatch/);
  assert.throws(()=>summarizeUserCosts({tenant:'t',operations:[ops[0],ops[0]]}),/invalid_report_record/);
  assert.throws(()=>summarizeUserCosts({tenant:'t',operations:[{...ops[0],actual:-1}]}),/invalid_report_amount/);
});

const { createUsageMonitor } = require('../usageMonitor');
const ua='0123456789abcdef01234567', ub='abcdef0123456789abcdef01';
test('usage monitor counts each collected entry and does not claim actual cost', () => {
  const m=createUsageMonitor({now:()=>0});
  assert.equal(m.observe({user:ua,context:'message',usage:[{input_tokens:20,output_tokens:5,prompt:'private'},{input_tokens:30,output_tokens:10}]}),true);
  m.observe({user:ua,context:'title',usage:[{input_tokens:5,output_tokens:2}]});
  const s=m.snapshot();
  assert.equal(s.actualCostMicroUsd,null);
  assert.equal(s.coverage,'partial_unreconciled');
  assert.deepEqual(s.rows,[{user:ua,reportedInputTokens:55,reportedOutputTokens:17,usageEntries:3,observations:2,missingEntries:0}]);
});
test('usage monitor keeps different authenticated users separate and caps storage', () => {
  const m=createUsageMonitor({now:()=>0,maxUsers:1});
  m.observe({user:ua,context:'message',usage:[]});
  assert.equal(m.observe({user:ub,context:'message',usage:[]}),false);
  assert.equal(m.snapshot().rows.length,1);
  assert.equal(m.snapshot().droppedObservations,1);
});
test('missing or invalid usage is not treated as zero cost', () => {
  const m=createUsageMonitor({now:()=>0});
  m.observe({user:ua,context:'message',usage:[{input_tokens:-1,output_tokens:3},null,{}]});
  assert.equal(m.snapshot().missingEntries,3);
  assert.equal(m.snapshot().rows[0].usageEntries,0);
  assert.equal(m.snapshot().actualCostMicroUsd,null);
  assert.equal(m.observe({user:'invalid',context:'message',usage:[]}),false);
});
test('usage observations rotate at UTC midnight and snapshots cannot mutate stored counts', () => {
  let now=0;
  const m=createUsageMonitor({now:()=>now});
  m.observe({user:ua,context:'message',usage:[{input_tokens:2,output_tokens:3}]});
  m.snapshot().rows[0].reportedInputTokens=999;
  assert.equal(m.snapshot().rows[0].reportedInputTokens,2);
  now=86400000;
  assert.equal(m.snapshot().rows.length,0);
  assert.equal(m.snapshot().dayUtc,'1970-01-02');
});

const {usdToMicroUsd,createOpenRouterCostReader,observeMuApiDebit}=require('../providerCosts');
const costReceipt={provider:'openrouter',operationId:'operation-1',generationId:'gen-test-1',model:'vendor/model'};
const providerData={id:'gen-test-1',model:'vendor/model',is_byok:false,cancelled:false,finish_reason:'stop',total_cost:0.0015};
test('provider cost conversion is conservative and rejects invalid values',()=>{
  for(const [usd,micro] of [[0,0],[0.0015,1500],[0.000001,1],[1e-7,1],[0.00000101,2],[12.345678,12345678]]) assert.equal(usdToMicroUsd(usd),micro);
  for(const value of [null,'0',-1,NaN,Infinity,Number.MAX_VALUE]) assert.throws(()=>usdToMicroUsd(value));
});
test('OpenRouter reader uses only official cost endpoint and server receipt',async()=>{
  const calls=[];
  const reader=createOpenRouterCostReader({apiKey:'test-not-a-real-secret',fetchImpl:async(url,opts)=>{calls.push([url,opts]);return {ok:true,json:async()=>({data:{...providerData,external_user:'private',prompt:'private'}})};}});
  const result=await reader(costReceipt);
  assert.equal(calls[0][0],'https://openrouter.ai/api/v1/generation?id=gen-test-1');
  assert.equal(calls[0][1].method,'GET');
  assert.equal(calls[0][1].redirect,'error');
  assert.equal(calls[0][1].headers.Authorization,'Bearer test-not-a-real-secret');
  assert.equal(result.reportedMicroUsd,1500);
  assert.equal(result.state,'provider_reported');
  assert.equal(result.evidenceId,'openrouter:gen-test-1');
  assert.equal(result.verified,undefined);
  assert.equal(JSON.stringify(result).includes('private'),false);
});
test('OpenRouter rejects malformed receipts before any request',async()=>{
  const reader=createOpenRouterCostReader({apiKey:'synthetic',fetchImpl:async()=>{throw Error('must not call');}});
  for(const receipt of [null,{...costReceipt,generationId:'https://evil.test'},{...costReceipt,provider:'groq'},{...costReceipt,operationId:''}]) assert.equal((await reader(receipt)).reason,'invalid_receipt');
});
test('OpenRouter mismatches, BYOK, cancellation and unknown costs remain pending',async()=>{
  for(const override of [{id:'gen-other'},{model:'other/model'},{is_byok:true},{cancelled:true},{finish_reason:null},{total_cost:null},{total_cost:-1}]){
    const reader=createOpenRouterCostReader({apiKey:'synthetic',fetchImpl:async()=>({ok:true,json:async()=>({data:{...providerData,...override}})})});
    const result=await reader(costReceipt);
    assert.equal(result.state,'pending');
    assert.equal(result.reportedMicroUsd,null);
  }
});
test('OpenRouter unavailable or failed lookup never reports zero cost',async()=>{
  for(const fetchImpl of [async()=>({ok:false,status:429}),async()=>{throw Error('secret');}]){
    const result=await createOpenRouterCostReader({apiKey:'synthetic',fetchImpl})(costReceipt);
    assert.equal(result.reportedMicroUsd,null);
    assert.equal(result.state,'pending');
    assert.equal(JSON.stringify(result).includes('secret'),false);
  }
});
test('MuAPI debit is provisional and never settlement evidence',()=>{
  const receipt={provider:'muapi',operationId:'op-1',requestId:'request-1'};
  const response={request_id:'request-1',status:'processing',cost:{amount_usd:0.0042,refunded:false}};
  const result=observeMuApiDebit({receipt,response});
  assert.equal(result.state,'provisional_debit');
  assert.equal(result.reportedMicroUsd,4200);
  assert.equal(result.verified,undefined);
  assert.equal(observeMuApiDebit({receipt,response:{...response,cost:{amount_usd:0.0042,refunded:true}}}).reportedMicroUsd,null);
  assert.equal(observeMuApiDebit({receipt,response:{...response,request_id:'different'}}).state,'pending');
  assert.equal(observeMuApiDebit({receipt,response:{...response,cost:{refunded:false}}}).state,'pending');
});

const {createProviderCostMonitor}=require('../providerCostRuntime');
test('provider monitor deduplicates a generation and does not claim reconciled costs',async()=>{
  let reads=0;
  const m=createProviderCostMonitor({now:()=>0,read:async r=>{reads++;return {state:'provider_reported',generationId:r.generationId,model:r.model,reportedMicroUsd:1500};}});
  const receipt={user:ua,generationId:'gen-a',model:'vendor/model'};
  assert.equal(await m.observe(receipt),true);
  assert.equal(await m.observe({...receipt,user:ub}),false);
  assert.equal(reads,1);
  assert.equal(m.snapshot().reportedMicroUsd,1500);
  assert.equal(m.snapshot().actualCostMicroUsd,null);
  assert.deepEqual(m.snapshot().rows,[{user:ua,reportedMicroUsd:1500,generations:1}]);
});
test('provider monitor rejects invalid input, keeps unknown pending and limits capacity',async()=>{
  const m=createProviderCostMonitor({now:()=>0,maxReceipts:1,read:async()=>({state:'pending'})});
  assert.equal(await m.observe({user:'invalid',generationId:'gen-a',model:'m'}),false);
  await m.observe({user:ua,generationId:'gen-a',model:'m'});
  assert.equal(await m.observe({user:ub,generationId:'gen-b',model:'m'}),false);
  assert.equal(m.snapshot().reportedMicroUsd,null);
  assert.equal(m.snapshot().pendingGenerations,1);
  assert.equal(m.snapshot().droppedObservations,1);
});
test('provider monitor does not trust mismatched returned evidence',async()=>{
  const m=createProviderCostMonitor({now:()=>0,read:async()=>({state:'provider_reported',generationId:'gen-other',model:'m',reportedMicroUsd:4})});
  await m.observe({user:ua,generationId:'gen-a',model:'m'});
  assert.equal(m.snapshot().reportedGenerations,0);
  assert.equal(m.snapshot().reportedMicroUsd,null);
});
test('usage breakdown separates Groq, OpenRouter and unattributed model metadata',()=>{
  const m=createUsageMonitor({now:()=>0});
  m.observe({user:ua,context:'message',usage:[
    {provider:'groq',model:'openai/gpt-oss-20b',input_tokens:3,output_tokens:4},
    {provider:'HIGHLANDER',model:'vendor/model',input_tokens:5,output_tokens:6},
    {input_tokens:7,output_tokens:8}
  ]});
  assert.deepEqual(m.snapshot().providerUsage.map(p=>[p.provider,p.reportedInputTokens]),[['groq',3],['openrouter',5],['unknown',7]]);
  assert.equal(m.snapshot().actualCostMicroUsd,null);
});

const {readStudioReport,validateStudioReport}=require('../studioBridge');
const studioReport={version:1,source:'studio_generation',scope:'generation_created_utc_day',dayUtc:'2026-12-06',generations:3,pending:1,completed:2,failed:0,refunded:0,netCreditsCharged:10,recordedQuoteUsd:0.75,actualCostUsd:null};
test('STUDIO bridge fixed HTTPS origin, no redirects, sanitized aggregate',async()=>{
  const env={HIGHLANDER_STUDIO_REPORT_ENABLED:'true',HIGHLANDER_STUDIO_REPORT_ORIGIN:'https://studio.example.test',HIGHLANDER_STUDIO_REPORT_TOKEN:'a'.repeat(64)};
  const out=await readStudioReport({env,fetchImpl:async(url,opts)=>{
    assert.equal(url,'https://studio.example.test/api/internal/studio-report');
    assert.equal(opts.redirect,'error');assert.equal(opts.headers.Authorization,'Bearer '+'a'.repeat(64));
    return {ok:true,json:async()=>({...studioReport,secret:'discard'})};
  }});
  assert.deepEqual(out,{state:'ok',value:studioReport});
  assert.throws(()=>validateStudioReport({...studioReport,actualCostUsd:0}));
  assert.throws(()=>validateStudioReport({...studioReport,pending:10}));
});
test('STUDIO bridge disabled or invalid settings never invoke upstream',async()=>{
  for(const env of [{},{HIGHLANDER_STUDIO_REPORT_ENABLED:'true',HIGHLANDER_STUDIO_REPORT_ORIGIN:'http://example.test',HIGHLANDER_STUDIO_REPORT_TOKEN:'a'.repeat(64)}]){
    let called=false;
    assert.deepEqual(await readStudioReport({env,fetchImpl:async()=>{called=true;}}),{state:'unavailable'});
    assert.equal(called,false);
  }
});
