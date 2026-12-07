const test=require('node:test');
const assert=require('node:assert/strict');
const {planCreativeRequest}=require('../creativeRequest');
const policy={enabled:true,kinds:['image','image_edit','video','story_video','film','series','audio'],maxSeconds:300,clipSeconds:[5,10],maxScenes:60,allowMultiScene:true};
test('plans exact requested duration using only configured clip lengths',()=>{
  const r=planCreativeRequest({kind:'film',prompt:'Historia de aventura',seconds:300},policy);
  assert.equal(r.status,'requires_quote');
  assert.equal(r.scenes.length,30);
  assert.equal(r.scenes.reduce((n,s)=>n+s.seconds,0),300);
  assert.equal(r.requiresAssembly,true);
  assert.equal(r.requiresConfirmation,true);
});
test('rejects disabled policy and unsupported duration without provider call',()=>{
  assert.equal(planCreativeRequest({kind:'video',prompt:'Un anuncio',seconds:11},policy).status,'unsupported_duration');
  assert.equal(planCreativeRequest({kind:'video',prompt:'Un anuncio'},policy).status,'needs_duration');
  assert.equal(planCreativeRequest({kind:'film',prompt:'Una pelicula',seconds:301},policy).status,'duration_not_allowed');
  assert.equal(planCreativeRequest({kind:'image',prompt:'Un paisaje'},null).status,'unavailable');
  assert.equal(planCreativeRequest({kind:'video',prompt:'Un anuncio',seconds:15},{...policy,allowMultiScene:false}).status,'unsupported_duration');
});
test('image editing requires a reference and independent ownership verification',()=>{
  assert.equal(planCreativeRequest({kind:'image_edit',prompt:'Cambiar fondo'},policy).status,'needs_reference');
  const r=planCreativeRequest({kind:'image_edit',prompt:'Cambiar fondo',referenceId:'photo1'},policy);
  assert.equal(r.requiresOwnershipCheck,true);
  assert.equal(r.status,'requires_quote');
});
