'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const { createStudio }=require('./guardStudio');
const { buildLandingPage,createBasicBuilder }=require('./guardBuilder');
const { EDITOR_MODELS }=require('./imageEditing');
const model=EDITOR_MODELS.economic;
function studioFixture(patch={},resultPatch={}){
  const calls=[];
  const run=createStudio({
    env:{HIGHLANDER_STUDIO_ENABLED:'true'},now:()=>100,newId:()=> 'reservation_000001',
    loadAccount:async id=>({id,active:true,paymentVerified:true,plan:'pro',startsAt:0,endsAt:200,period:'p'}),
    loadCatalog:async()=>new Map([[model,{enabled:true,operation:'image_edit',priceVerified:true,
      noExtraChargesVerified:true,commercialUseApproved:true,privacyApproved:true,singleAttemptVerified:true,
      maxCostVerified:true,reviewedAt:1,maxCostMicros:10000}]]),
    loadOwnedImage:async({userId,referenceId})=>({userId,id:referenceId,mimeType:'image/jpeg',bytes:1000,validated:true}),
    ledger:{reserve:async v=>calls.push(['reserve',v]),recordGeneration:async v=>calls.push(['record',v]),
      settle:async v=>{calls.push(['settle',v]);return {excessMicros:0};}},
    runMedia:async()=>{calls.push(['media']);return {model,costVerified:true,generationId:'g1',actualMicros:5000,
      asset:{id:'image1',ownerId:'u',validated:true,mimeType:'image/png'},...resultPatch};},
    auditOutcome:async v=>calls.push(['audit',v]),...patch,
  });
  return {calls,run:(p={})=>run({userId:'u',operation:'image_edit',model,prompt:'Cambiar ropa',referenceId:'r1',...p})};
}
test('Studio reserves before a single edit and settles before returning owned asset',async()=>{
  const f=studioFixture();const r=await f.run();
  assert.equal(r.assetId,'image1');assert.equal(r.actualMicros,5000);
  assert.deepEqual(f.calls.map(x=>x[0]),['reserve','media','record','settle']);
  assert.equal(f.calls[0][1].amountMicros,10000);
});
test('Studio denies free accounts, disabled features and unreviewed prices',async()=>{
  for(const patch of [{env:{}},{loadAccount:async id=>({id,active:true,paymentVerified:true,plan:'free'})},
    {loadCatalog:async()=>new Map()}]){
    const f=studioFixture(patch);await assert.rejects(f.run());assert.equal(f.calls.length,0);
  }
});
test('Studio refuses another user image and missing funds before media request',async()=>{
  const f=studioFixture({loadOwnedImage:async()=>({userId:'other',id:'r1',mimeType:'image/png',bytes:10,validated:true})});
  await assert.rejects(f.run(),/invalid_studio_reference/);assert.equal(f.calls.length,0);
  let called=false;
  const g=studioFixture({ledger:{reserve:async()=>{throw Error('budget_unavailable');}},runMedia:async()=>{called=true;}});
  await assert.rejects(g.run(),/budget_unavailable/);assert.equal(called,false);
});
test('Studio keeps reservation when cost is unknown and rejects wrong owner',async()=>{
  const f=studioFixture({},{costVerified:false});await assert.rejects(f.run(),/studio_cost_unverified/);
  assert.deepEqual(f.calls.map(x=>x[0]),['reserve','media','audit']);
  const g=studioFixture({},{asset:{id:'image1',ownerId:'other',validated:true,mimeType:'image/png'}});
  await assert.rejects(g.run(),/studio_asset_unverified/);
  assert.deepEqual(g.calls.map(x=>x[0]),['reserve','media','record','settle']);
});
test('Studio does not retry a failed media request',async()=>{
  let calls=0;const f=studioFixture({runMedia:async()=>{calls++;throw Error('timeout');}});
  await assert.rejects(f.run(),/studio_provider_failed/);assert.equal(calls,1);
  assert.deepEqual(f.calls.map(x=>x[0]),['reserve','audit']);
});
const input={theme:'midnight',language:'es',name:'Mi negocio',headline:'Bienvenido',description:'Servicio profesional',
  contact:'WhatsApp 123',services:[{title:'Servicio',description:'Descripción'}]};
test('Builder produces responsive static HTML with zero inference cost and no publication',()=>{
  const page=buildLandingPage(input);
  assert.equal(page.filename,'index.html');assert.equal(page.apiCostMicros,0);assert.equal(page.published,false);
  assert.ok(page.html.includes('Nuestros servicios'));assert.ok(page.html.includes('viewport'));
  assert.ok(page.html.includes('Content-Security-Policy'));assert.ok(!page.html.includes('<script'));
});
test('Builder escapes untrusted text and rejects unknown themes and invalid input',()=>{
  const page=buildLandingPage({...input,name:'<script>alert(1)</script>',contact:'"><img src=x onerror=alert(1)>'});
  assert.ok(page.html.includes('&lt;script&gt;'));assert.ok(!page.html.includes('<script'));
  assert.ok(!page.html.includes('<img'));
  for(const patch of [{theme:'__proto__'},{language:'xx'},{services:[]},{name:'a'.repeat(101)}])
    assert.throws(()=>buildLandingPage({...input,...patch}));
});
test('Builder allows a verified free account to request one draft slot but never publishes',async()=>{
  let calls=0;
  const run=createBasicBuilder({env:{HIGHLANDER_BUILDER_ENABLED:'true'},
    loadAccount:async id=>({id,verified:true,active:true,basicBuilderAllowed:true,plan:'free'}),
    storeOneDraft:async v=>{calls++;assert.equal(v.slot,'basic-landing');return {id:'draft1',ownerId:v.userId,published:false};}});
  const r=await run({userId:'u',input});assert.equal(r.draftId,'draft1');assert.equal(r.published,false);assert.equal(calls,1);
});
test('Builder rejects unauthorized accounts and storage owner mismatch',async()=>{
  let calls=0;
  const run=createBasicBuilder({env:{HIGHLANDER_BUILDER_ENABLED:'true'},
    loadAccount:async id=>({id,verified:false,active:true,basicBuilderAllowed:true}),
    storeOneDraft:async()=>{calls++;}});
  await assert.rejects(run({userId:'u',input}),/builder_not_authorized/);assert.equal(calls,0);
  const other=createBasicBuilder({env:{HIGHLANDER_BUILDER_ENABLED:'true'},
    loadAccount:async id=>({id,verified:true,active:true,basicBuilderAllowed:true}),
    storeOneDraft:async()=>({id:'draft1',ownerId:'other',published:false})});
  await assert.rejects(other({userId:'u',input}),/builder_storage_unverified/);
});
