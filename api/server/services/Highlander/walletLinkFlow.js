// Server-only challenge lifecycle. Not an HTTP endpoint or an authentication adapter.
// The caller must establish fresh, non-revoked, non-blocked AI session identity,
// verify the STUDIO session before proof issuance, and enforce CSRF and consent.
const { randomUUID } = require('node:crypto');
const { createUnifiedWallet } = require('./unifiedWallet');
const { verifyLinkProof } = require('./walletIdentityProof');
const TTL = 120000;
const validId = v => typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(v);
const challengeKey = id => JSON.stringify(['wallet-link-challenge',id]);
function createWalletLinkFlow({ store, aiPublicKey, studioPublicKey, now = Date.now }) {
  if (aiPublicKey?.type !== 'public' || studioPublicKey?.type !== 'public' ||
      aiPublicKey.asymmetricKeyType !== 'ed25519' || studioPublicKey.asymmetricKeyType !== 'ed25519' ||
      aiPublicKey.export({type:'spki',format:'der'}).equals(studioPublicKey.export({type:'spki',format:'der'}))) {
    throw Error('invalid_product_keys');
  }
  const validateSession = session => {
    // Trusted output of an actual authentication adapter, never req.body.
    if (session?.verified !== true || session.product !== 'ai' || session.tenant != null ||
        session.blocked !== false || !validId(session.user) ||
        !Number.isSafeInteger(session.authenticatedAt) || session.authenticatedAt > now() ||
        now() - session.authenticatedAt >= TTL) throw Error('fresh_ai_session_required');
    return session.user;
  };
  return {
    async begin({ session }) {
      const user = validateSession(session);
      const account = randomUUID(), challenge = randomUUID(), expiresAt = now()+TTL;
      return store.transaction(async tx => {
        if (await tx.getOwner('ai',user)) throw Error('identity_already_linked');
        await tx.insertOperation(challengeKey(challenge), {status:'pending_link',account,user,expiresAt});
        return {account,challenge,expiresAt};
      });
    },
    async complete({session,challenge,aiToken,studioToken,consent}) {
      const user = validateSession(session);
      if (!validId(challenge) || consent !== true) throw Error('link_consent_required');
      return store.transaction(async tx => {
        const key = challengeKey(challenge);
        const record = await tx.getOperation(key);
        if (!record || record.status !== 'pending_link' || record.user !== user || record.expiresAt <= now()) {
          throw Error('invalid_link_challenge');
        }
        const common={account:record.account,challenge,now:now()};
        const aiProof=verifyLinkProof({...common,token:aiToken,product:'ai',publicKey:aiPublicKey});
        const studioProof=verifyLinkProof({...common,token:studioToken,product:'studio',publicKey:studioPublicKey});
        if (aiProof.user !== user) throw Error('link_identity_mismatch');
        // Reuse the current transaction: consumption, identity uniqueness, wallet
        // creation and proof replay records commit or roll back together.
        const wallet=createUnifiedWallet({store:{transaction:work=>work(tx)},now});
        const result=await wallet.link({account:record.account,challenge,aiProof,studioProof,consent:true});
        await tx.replaceOperation(key,{...record,status:'consumed_link'});
        return result;
      });
    },
  };
}
module.exports={createWalletLinkFlow};
