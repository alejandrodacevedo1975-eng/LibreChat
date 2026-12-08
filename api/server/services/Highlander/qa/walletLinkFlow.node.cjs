const test=require('node:test');
const assert=require('node:assert/strict');
const {generateKeyPairSync}=require('node:crypto');
const {createWalletLinkFlow}=require('../walletLinkFlow');
const {createLinkProof}=require('../walletIdentityProof');
function fixture(){
  let db={ops:new Map(),wallets:new Map(),links:new Map(),owners:new Map()}, time=1000000, tail=Promise.resolve();
  const owner=(p,u)=>JSON.stringify([p,u]);
  const put=(m,k,v)=>{if(m.has(k))throw Error('duplicate');m.set(k,v);};
  const store={transaction(work){
    const task=tail.then(async()=>{
      const d=structuredClone(db);
      const result=await work({
        getOperation:k=>d.ops.get(k),insertOperation:(k,v)=>put(d.ops,k,v),replaceOperation:(k,v)=>d.ops.set(k,v),
        getOwner:(p,u)=>d.owners.get(owner(p,u)),getLink:a=>d.links.get(a),
        insertLink:l=>{put(d.links,l.account,l);put(d.owners,owner('ai',l.ai),l.account);put(d.owners,owner('studio',l.studio),l.account);},
        insertWallet:(a,b)=>put(d.wallets,a,b)
      });db=d;return result;
    });tail=task.catch(()=>{});return task;
  }};
  const a=generateKeyPairSync('ed25519'),s=generateKeyPairSync('ed25519');
  const flow=createWalletLinkFlow({store,aiPublicKey:a.publicKey,studioPublicKey:s.publicKey,now:()=>time});
  const session={verified:true,product:'ai',blocked:false,user:'ai1',authenticatedAt:time};
  const tokens=(r,ai='ai1',studio='st1')=>({aiToken:createLinkProof({...r,product:'ai',user:ai,privateKey:a.privateKey,now:time}),studioToken:createLinkProof({...r,product:'studio',user:studio,privateKey:s.privateKey,now:time})});
  return {flow,session,tokens,advance:ms=>time+=ms,state:()=>db};
}
test('rejects missing or blocked session, mismatched subject and absent consent',async()=>{
  const f=fixture();
  await assert.rejects(f.flow.begin({session:{...f.session,blocked:true}}),/fresh_ai_session/);
  const r=await f.flow.begin({session:f.session});
  const input={session:f.session,challenge:r.challenge,...f.tokens(r),consent:true};
  await assert.rejects(f.flow.complete({...input,consent:false}),/consent/);
  await assert.rejects(f.flow.complete({...input,session:{...f.session,user:'other'}}),/invalid_link_challenge/);
  await assert.rejects(f.flow.complete({...input,...f.tokens(r,'other')}),/identity_mismatch/);
  assert.equal(f.state().wallets.size,0);
  await f.flow.complete(input);
  assert.deepEqual(f.state().wallets.get(r.account),{available:0,reserved:0});
});
test('one-time challenge and simultaneous duplicate completion',async()=>{
  const f=fixture(),r=await f.flow.begin({session:f.session});
  const input={session:f.session,challenge:r.challenge,...f.tokens(r),consent:true};
  const results=await Promise.allSettled([f.flow.complete(input),f.flow.complete(input)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(f.state().wallets.size,1);
  await assert.rejects(f.flow.begin({session:f.session}),/already_linked/);
});
test('expired challenge rejected even after fresh reauthentication',async()=>{
  const f=fixture(),r=await f.flow.begin({session:f.session});
  f.advance(120001);
  await assert.rejects(f.flow.complete({session:{...f.session,authenticatedAt:f.session.authenticatedAt+120001},challenge:r.challenge,...f.tokens(r),consent:true}),/invalid_link_challenge/);
  assert.equal(f.state().wallets.size,0);
});
