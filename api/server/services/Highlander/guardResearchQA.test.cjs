'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {triageQuestion,inspectAnswer}=require('./guardQA');
const {normalizeEvidence,createResearch}=require('./guardResearch');
test('ordinary conversation does not trigger automatic external calls',()=>{
  const q=triageQuestion('Hola, escribe un saludo');
  assert.equal(q.needsEvidence,false);
  assert.equal(q.additionalInferenceAuthorized,false);
});
test('current, medical and explicit research prompts are flagged',()=>{
  for(const q of ['Precio actual de una API','Explica la dentinogénesis','Investigue las fuentes oficiales']){
    assert.equal(triageQuestion(q).needsEvidence,true);
  }
});
test('unknown citations and missing evidence are flagged',()=>{
  const r=inspectAnswer({question:'Precio actual',answer:'Cuesta cinco [S3].',evidence:[{id:'S1'}],researchCompleted:true});
  assert.equal(r.issues.includes('unknown_citation'),true);
  assert.equal(r.issues.includes('evidence_missing'),true);
});
test('gestation regression signal is flagged without claiming medical verification',()=>{
  const r=inspectAnswer({question:'Dentinogénesis',answer:'12 a 24 meses gestacionales'});
  assert.equal(r.issues.includes('gestation_duration_review'),true);
  assert.equal(r.factualAccuracyVerified,false);
});
test('structurally valid citations do not prove truth',()=>{
  const r=inspectAnswer({question:'Investiga el precio actual',answer:'Según la fuente [S1].',evidence:[{id:'S1'}],researchCompleted:true});
  assert.equal(r.issues.length,0);
  assert.equal(r.factualAccuracyVerified,false);
});
test('normalizes and deduplicates source links without fetching URLs',()=>{
  const e=normalizeEvidence([
    {url:'https://example.org/news#x',title:'News',snippet:'Evidence',publishedAt:30},
    {url:'https://example.org/news#y',title:'Duplicate',snippet:'Other'},
    {url:'http://example.org/unsafe',title:'X',snippet:'Y'},
    {url:'https://127.0.0.1/private',title:'X',snippet:'Y'},
    {url:'https://example.com/report',title:'Report',snippet:'Text',publishedAt:101},
  ],100);
  assert.equal(e.length,2);
  assert.equal(e[0].id,'S1');
  assert.equal(e[0].publishedAt,30);
  assert.equal(e[1].publishedAt,null);
  assert.equal(e[0].trust,'unverified_external_text');
});
function fixture(patch={}){
  let count=0;
  const run=createResearch({
    env:{HIGHLANDER_RESEARCH_ENABLED:'true'},
    now:()=>100,
    loadAccount:async id=>({id,active:true,paymentVerified:true,plan:'plus',startsAt:0,endsAt:200,researchAllowed:true}),
    budgetedSearch:async()=>{count++;return {accounted:true,reservationId:'r1',results:[{url:'https://example.org/article',title:'Source',snippet:'Text'}]};},
    ...patch,
  });
  return {run:(p={})=>run({userId:'u',question:'Investiga el precio actual',allowExternalSearch:true,...p}),count:()=>count};
}
test('disabled research, free users and no permission do not call search',async()=>{
  const disabled=fixture({env:{}});
  assert.equal((await disabled.run()).status,'not_authorized');
  const free=fixture({loadAccount:async id=>({id,active:true,paymentVerified:true,plan:'free',startsAt:0,endsAt:200,researchAllowed:true})});
  assert.equal((await free.run()).status,'not_authorized');
  const denied=fixture();
  assert.equal((await denied.run({allowExternalSearch:false})).status,'not_authorized');
  assert.equal(disabled.count()+free.count()+denied.count(),0);
});
test('expired or wrong account cannot research',async()=>{
  for(const a of [{id:'other',endsAt:200},{id:'u',endsAt:100}]){
    const f=fixture({loadAccount:async()=>({...a,active:true,paymentVerified:true,plan:'pro',startsAt:0,researchAllowed:true})});
    assert.equal((await f.run()).status,'not_authorized');
    assert.equal(f.count(),0);
  }
});
test('obvious personal identifiers require redaction',async()=>{
  const f=fixture();
  assert.equal((await f.run({question:'Investiga datos de test@example.com'})).status,'query_needs_redaction');
  assert.equal(f.count(),0);
});
test('one accounted search returns source identifiers, not verified truth',async()=>{
  const f=fixture();
  const r=await f.run();
  assert.equal(f.count(),1);
  assert.equal(r.status,'sources_retrieved');
  assert.equal(r.evidence[0].id,'S1');
  assert.equal(r.factualAccuracyVerified,false);
});
test('missing accounting or exhausted budget fails closed without retry',async()=>{
  const f=fixture({budgetedSearch:async()=>({accounted:false,results:[]})});
  await assert.rejects(f.run(),/research_accounting_unverified/);
  let count=0;
  const g=fixture({budgetedSearch:async()=>{count++;throw Error('budget_unavailable');}});
  await assert.rejects(g.run(),/budget_unavailable/);
  assert.equal(count,1);
});
