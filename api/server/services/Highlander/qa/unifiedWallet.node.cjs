const test = require('node:test');
const assert = require('node:assert/strict');
const { createUnifiedWallet } = require('../unifiedWallet');

// In-memory transactional fixture, not a production persistence adapter.
function fixture() {
  let state = { links: new Map(), owners: new Map(), wallets: new Map(), ops: new Map() };
  let tail = Promise.resolve();
  const store = { transaction(work) {
    const task = tail.then(async () => {
      const s = structuredClone(state);
      const ownerKey = (p,u) => JSON.stringify([p,u]);
      const insert = (map,k,v) => { if (map.has(k)) throw Error('duplicate'); map.set(k,v); };
      const tx = {
        getLink: a => s.links.get(a),
        getOwner: (p,u) => s.owners.get(ownerKey(p,u)),
        insertLink: l => { insert(s.links,l.account,l); insert(s.owners,ownerKey('ai',l.ai),l.account); insert(s.owners,ownerKey('studio',l.studio),l.account); },
        insertWallet: (a,b) => insert(s.wallets,a,b),
        getWallet: a => s.wallets.get(a),
        putWallet: (a,b) => s.wallets.set(a,b),
        getOperation: k => s.ops.get(k),
        insertOperation: (k,v) => insert(s.ops,k,v),
        replaceOperation: (k,v) => s.ops.set(k,v),
      };
      const result = await work(tx); state = s; return result;
    });
    tail = task.catch(() => {}); return task;
  }};
  const now = 1000000;
  const wallet = createUnifiedWallet({store,now:()=>now});
  const proof = (product,user,account='a',challenge='link-a') => ({product,user,account,challenge,proofId:product+':'+user+':'+account,verified:true,expiresAt:now+60000});
  const link = (account='a',ai='ai1',studio='st1') => wallet.link({account,challenge:'link-'+account,aiProof:proof('ai',ai,account,'link-'+account),studioProof:proof('studio',studio,account,'link-'+account),consent:true});
  const allocate = (amount=100) => wallet.allocate({account:'a',source:'approved_grant',reference:'grant1',amount,approved:true});
  return {wallet,link,allocate,proof,balance:a=>state.wallets.get(a)};
}
test('requires proof of both accounts and consent; preserves legacy balances',async()=>{
  const f=fixture();
  await assert.rejects(f.wallet.link({account:'a',challenge:'link-a',aiProof:f.proof('ai','ai1'),studioProof:{...f.proof('studio','st1'),verified:false},consent:true}),/identity_proof/);
  await assert.rejects(f.wallet.link({account:'a',challenge:'link-a',aiProof:f.proof('ai','ai1'),studioProof:f.proof('studio','st1'),consent:false}),/consent/);
  await assert.rejects(f.wallet.link({account:'a',challenge:'link-a',aiProof:f.proof('ai','ai1'),studioProof:f.proof('studio','st1','b','link-b'),consent:true}),/identity_proof/);
  await f.link();
  assert.deepEqual(f.balance('a'),{available:0,reserved:0});
  assert.equal((await f.link()).duplicate,true);
  await assert.rejects(f.link('b','ai1','st2'),/already_linked/);
  await assert.rejects(f.link('b','ai2','st1'),/already_linked/);
});
test('single allocation; rejects duplicate credit across accounts and invalid amounts',async()=>{
  const f=fixture(); await f.link(); await f.link('b','ai2','st2'); await f.allocate();
  assert.equal((await f.allocate()).duplicate,true);
  await assert.rejects(f.wallet.allocate({account:'b',source:'approved_grant',reference:'grant1',amount:100,approved:true}),/allocation_conflict/);
  await assert.rejects(f.allocate(1.2),/invalid_units/);
  assert.deepEqual(f.balance('a'),{available:100,reserved:0});
});
test('AI and STUDIO compete for the same balance; duplicate requests do not charge twice',async()=>{
  const f=fixture(); await f.link(); await f.allocate();
  const results=await Promise.all([f.wallet.reserve({account:'a',product:'ai',request:'r1',amount:70}),f.wallet.reserve({account:'a',product:'studio',request:'r2',amount:70})]);
  assert.equal(results.filter(r=>r.allowed).length,1);
  assert.deepEqual(f.balance('a'),{available:30,reserved:70});
  const dup=await f.wallet.reserve({account:'a',product:'ai',request:'r1',amount:70});
  assert.equal(dup.allowed,false);assert.equal(dup.duplicate,true);
});
test('verified settlement returns unused credit exactly once; ambiguous or excessive settlement stays reserved',async()=>{
  const f=fixture();await f.link();await f.allocate();
  await f.wallet.reserve({account:'a',product:'studio',request:'r1',amount:80});
  const settlement={account:'a',product:'studio',request:'r1',consumed:50,evidence:'e1',verified:true};
  await assert.rejects(f.wallet.settle({...settlement,verified:false}),/evidence_required/);
  await assert.rejects(f.wallet.settle({...settlement,consumed:81}),/reconciliation_required/);
  assert.deepEqual(f.balance('a'),{available:20,reserved:80});
  await f.wallet.settle(settlement);assert.equal((await f.wallet.settle(settlement)).duplicate,true);
  assert.deepEqual(f.balance('a'),{available:50,reserved:0});
  await f.wallet.reserve({account:'a',product:'ai',request:'r2',amount:20});
  await assert.rejects(f.wallet.settle({...settlement,product:'ai',request:'r2',consumed:10}),/evidence_already_used/);
  assert.deepEqual(f.balance('a'),{available:30,reserved:20});
});
