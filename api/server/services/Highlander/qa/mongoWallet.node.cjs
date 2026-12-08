const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createUnifiedWallet } = require('../unifiedWallet');
const { createMongoWalletStore, collections } = require('../mongoWalletStore');

test('isolated Mongo replica set: atomic wallet, replay, rollback and restart', { timeout: 90000 }, async () => {
  // Only a disposable local replica set is accepted, never a production URI.
  const uri = process.env.HIGHLANDER_WALLET_TEST_URI;
  assert.equal(uri, 'mongodb://127.0.0.1:27017/?replicaSet=walletqa');
  const { MongoClient } = require('mongodb');
  const databaseName = 'walletqa_' + randomUUID().replaceAll('-', '');
  let client = new MongoClient(uri), other = new MongoClient(uri);
  try {
    await client.connect();
    await other.connect();
    const db = client.db(databaseName);
    await assert.rejects(createMongoWalletStore({client,databaseName}), /not_provisioned/);
    for (const name of Object.values(collections)) await db.createCollection(name);
    const first = await createMongoWalletStore({client,databaseName});
    const second = await createMongoWalletStore({client:other,databaseName});
    const a = createUnifiedWallet({store:first});
    const b = createUnifiedWallet({store:second});
    const proof = (product,user,account) => ({
      product,user,account,challenge:'challenge-'+account,proofId:product+':'+account,
      verified:true,expiresAt:Date.now()+60000
    });
    const link = (account,ai,studio) => ({
      account,challenge:'challenge-'+account,aiProof:proof('ai',ai,account),
      studioProof:proof('studio',studio,account),consent:true
    });
    await a.link(link('a','ai1','studio1'));
    await assert.rejects(b.link(link('b','ai1','studio2')), /already_linked/);
    // No partial writes survive an aborted transaction, even across collections.
    await assert.rejects(first.transaction(async tx => {
      await tx.insertOperation('rollback-check',{status:'test'});
      await tx.putWallet('a',{available:999,reserved:0});
      throw Error('intentional_rollback');
    }), /intentional_rollback/);
    const snapshot = store => store.transaction(async tx => ({
      balance:await tx.getWallet('a'), rollback:await tx.getOperation('rollback-check')
    }));
    assert.deepEqual(await snapshot(second), {balance:{available:0,reserved:0},rollback:undefined});
    const grant = {account:'a',source:'approved_grant',reference:'synthetic1',amount:100,approved:true};
    await a.allocate(grant);
    assert.equal((await b.allocate(grant)).duplicate,true);
    const req = [
      {account:'a',product:'ai',request:'req1',amount:70},
      {account:'a',product:'studio',request:'req2',amount:70}
    ];
    const results = await Promise.all([a.reserve(req[0]),b.reserve(req[1])]);
    assert.equal(results.filter(x=>x.allowed).length,1);
    const winner = req[results.findIndex(x=>x.allowed)];
    assert.deepEqual((await snapshot(second)).balance,{available:30,reserved:70});
    assert.equal((await b.reserve(winner)).duplicate,true);
    // Reconnect with a new client: state must survive the process/client lifetime.
    await client.close();
    client = new MongoClient(uri);
    await client.connect();
    const restarted = await createMongoWalletStore({client,databaseName});
    const w = createUnifiedWallet({store:restarted});
    assert.deepEqual((await snapshot(restarted)).balance,{available:30,reserved:70});
    const settle = {...winner,consumed:40,evidence:'synthetic-evidence',verified:true};
    await w.settle(settle);
    assert.equal((await b.settle(settle)).duplicate,true);
    assert.deepEqual((await snapshot(second)).balance,{available:60,reserved:0});
    assert.equal((await w.allocate(grant)).duplicate,true);
  } finally {
    try { await other.db(databaseName).dropDatabase(); }
    finally { await Promise.allSettled([client.close(),other.close()]); }
  }
});
