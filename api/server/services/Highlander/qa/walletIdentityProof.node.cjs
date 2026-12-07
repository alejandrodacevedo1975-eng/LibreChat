const test = require('node:test');
const assert = require('node:assert/strict');
const {generateKeyPairSync} = require('node:crypto');
const {createLinkProof,verifyLinkProof,createVerifiedLinker} = require('../walletIdentityProof');
const a=generateKeyPairSync('ed25519'), s=generateKeyPairSync('ed25519'), attacker=generateKeyPairSync('ed25519');
const now=1000000, account='account1', challenge='challenge1';
function issue(product='ai',pair=a,extra={}) {
  return createLinkProof({product,account,challenge,user:'user-'+product,privateKey:pair.privateKey,now,...extra});
}
function read(token,extra={}) {
  return verifyLinkProof({token,product:'ai',account,challenge,publicKey:a.publicKey,now,...extra});
}
test('signed proof binds product, user, canonical account and challenge',()=>{
  const p=read(issue());
  assert.equal(p.verified,true);assert.equal(p.user,'user-ai');
  assert.equal(p.expiresAt,now+120000);
  assert.throws(()=>read(issue(),{account:'another'}),/invalid_link_proof/);
  assert.throws(()=>read(issue(),{challenge:'another'}),/invalid_link_proof/);
  assert.throws(()=>read(issue('studio',s)),/invalid_link_proof/);
  assert.throws(()=>read(issue('studio',a)),/invalid_link_proof/);
});
test('rejects altered, attacker-signed, expired and malformed proof',()=>{
  const token=issue();
  const [data,sig]=token.split('.');
  const obj=JSON.parse(Buffer.from(data,'base64url'));
  obj.user='victim';
  assert.throws(()=>read(Buffer.from(JSON.stringify(obj)).toString('base64url')+'.'+sig),/invalid_link_proof/);
  assert.throws(()=>read(issue('ai',attacker)),/invalid_link_proof/);
  assert.throws(()=>read(token,{now:now+120000}),/invalid_link_proof/);
  assert.throws(()=>read(token,{now:now-1}),/invalid_link_proof/);
  assert.throws(()=>read('bad'),/invalid_link_proof/);
});
test('two independent proofs and explicit consent before invoking wallet',async()=>{
  const calls=[];
  const wallet={link:async x=>{calls.push(x);return {account:x.account};}};
  const link=createVerifiedLinker({wallet,aiPublicKey:a.publicKey,studioPublicKey:s.publicKey,now:()=>now});
  assert.throws(()=>createVerifiedLinker({wallet,aiPublicKey:a.publicKey,studioPublicKey:a.publicKey}),/invalid_link_proof/);
  const req={account,challenge,aiToken:issue(),studioToken:issue('studio',s),consent:true};
  await assert.rejects(link({...req,consent:false}),/consent_required/);
  await assert.rejects(link({...req,studioToken:issue('studio',attacker)}),/invalid_link_proof/);
  await assert.rejects(link({...req,account:'different'}),/invalid_link_proof/);
  assert.equal(calls.length,0);
  assert.deepEqual(await link(req),{account});
  assert.equal(calls.length,1);assert.equal(calls[0].studioProof.user,'user-studio');
  // The durable wallet consumes proof IDs atomically. This spy is not a replay store.
});
