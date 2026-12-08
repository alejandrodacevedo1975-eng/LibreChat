// Durable adapter for the internal shared-wallet contract. No automatic provisioning,
// connection, production migration or route registration. Use a dedicated, unsharded DB.
const collections = Object.freeze({
  links: 'wallet_links_v1',
  owners: 'wallet_owners_v1',
  wallets: 'wallet_balances_v1',
  operations: 'wallet_operations_v1',
});
const ownerKey = (product, user) => JSON.stringify([product, user]);
function documentValue(doc) {
  if (!doc) return undefined;
  const { _id, ...value } = doc;
  return value;
}
async function createMongoWalletStore({ client, databaseName }) {
  if (!client || typeof client.startSession !== 'function' ||
      typeof databaseName !== 'string' || !/^[A-Za-z0-9_-]{1,63}$/.test(databaseName)) {
    throw Error('wallet_database_required');
  }
  const db = client.db(databaseName);
  // Fail closed; provisioning is an explicit operator action, never a side effect.
  const existing = await db.listCollections({}, { nameOnly: false }).toArray();
  for (const name of Object.values(collections)) {
    const info = existing.find(item => item.name === name && item.type === 'collection');
    if (!info || info.options?.capped || info.options?.timeseries) throw Error('wallet_storage_not_provisioned');
    const indexes = await db.collection(name).indexes();
    if (!indexes.some(i => i.name === '_id_' && i.key?._id === 1)) {
      throw Error('wallet_unique_index_required');
    }
  }
  const c = Object.fromEntries(Object.entries(collections).map(([k, v]) => [k, db.collection(v)]));
  return {
    async transaction(work) {
      const session = client.startSession();
      try {
        // The driver retries transient conflicts and ambiguous commit results.
        // Callbacks must not perform external I/O or provider calls.
        return await session.withTransaction(async () => {
          const read = async (collection, id) =>
            documentValue(await collection.findOne({ _id: id }, { session }));
          const insert = async (collection, id, value) =>
            collection.insertOne({ ...value, _id: id }, { session });
          const replace = async (collection, id, value) => {
            const result = await collection.replaceOne({ _id: id }, { ...value, _id: id }, { session });
            if (result.matchedCount !== 1) throw Error('wallet_record_missing');
          };
          return work({
            getLink: account => read(c.links, account),
            getOwner: async (product, user) => (await read(c.owners, ownerKey(product, user)))?.account,
            async insertLink(link) {
              await insert(c.links, link.account, link);
              await insert(c.owners, ownerKey('ai', link.ai), { account: link.account });
              await insert(c.owners, ownerKey('studio', link.studio), { account: link.account });
            },
            getWallet: account => read(c.wallets, account),
            insertWallet: (account, value) => insert(c.wallets, account, value),
            putWallet: (account, value) => replace(c.wallets, account, value),
            getOperation: key => read(c.operations, key),
            insertOperation: (key, value) => insert(c.operations, key, value),
            replaceOperation: (key, value) => replace(c.operations, key, value),
          });
        }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary' });
      } finally {
        await session.endSession();
      }
    },
  };
}
module.exports = { createMongoWalletStore, collections };
