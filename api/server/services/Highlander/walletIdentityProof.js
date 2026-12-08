// Internal server-only proof format. Never expose a signer or trust browser claims.
// Separate Ed25519 key pairs per product. Session adapters must reauthenticate,
// check revocation/block/tenant, and issue proofs only after explicit consent.
const { sign, verify, randomUUID } = require('node:crypto');
const AUD = 'highlander-wallet-link-v1';
const MAX_AGE = 120000;
const PRODUCTS = new Set(['ai','studio']);
const validId = v => typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(v);
const fail = () => { throw Error('invalid_link_proof'); };
function checkKey(key, type) {
  if (!key || key.type !== type || key.asymmetricKeyType !== 'ed25519') fail();
}
function checkClaims(c, product, account, challenge, now) {
  if (!c || Object.keys(c).sort().join(',') !== 'account,aud,challenge,expiresAt,issuedAt,product,proofId,user,v' ||
      c.v !== 1 || c.aud !== AUD || !PRODUCTS.has(product) || c.product !== product ||
      c.account !== account || c.challenge !== challenge ||
      ![c.account,c.challenge,c.user,c.proofId].every(validId) ||
      ![now,c.issuedAt,c.expiresAt].every(Number.isSafeInteger) ||
      c.issuedAt < 0 || c.issuedAt > now || c.expiresAt <= now ||
      c.expiresAt <= c.issuedAt || c.expiresAt - c.issuedAt > MAX_AGE) fail();
}
function createLinkProof({ product, account, challenge, user, privateKey, now = Date.now() }) {
  checkKey(privateKey,'private');
  const claims = {v:1,aud:AUD,product,account,challenge,user,proofId:randomUUID(),issuedAt:now,expiresAt:now+MAX_AGE};
  checkClaims(claims,product,account,challenge,now);
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return payload + '.' + sign(null,Buffer.from(AUD+'.'+payload),privateKey).toString('base64url');
}
function verifyLinkProof({ token, product, account, challenge, publicKey, now = Date.now() }) {
  checkKey(publicKey,'public');
  if (typeof token !== 'string' || token.length > 4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) fail();
  const [payload,sig] = token.split('.');
  const signature = Buffer.from(sig,'base64url');
  const bytes = Buffer.from(payload,'base64url');
  if (signature.length !== 64 || signature.toString('base64url') !== sig || bytes.toString('base64url') !== payload ||
      !verify(null,Buffer.from(AUD+'.'+payload),publicKey,signature)) fail();
  let claims;
  try { claims = JSON.parse(bytes.toString('utf8')); } catch { fail(); }
  checkClaims(claims,product,account,challenge,now);
  return {verified:true,product,account,challenge,user:claims.user,proofId:claims.proofId,expiresAt:claims.expiresAt};
}
function createVerifiedLinker({ wallet, aiPublicKey, studioPublicKey, now = Date.now }) {
  checkKey(aiPublicKey,'public'); checkKey(studioPublicKey,'public');
  if (aiPublicKey.export({type:'spki',format:'der'}).equals(studioPublicKey.export({type:'spki',format:'der'}))) fail();
  // account/challenge and consent must come from server-side persisted state
  // for the authenticated initiating user, never a body field.
  return async ({account,challenge,aiToken,studioToken,consent}) => {
    if (consent !== true) throw Error('consent_required');
    const time = now();
    const aiProof = verifyLinkProof({token:aiToken,product:'ai',account,challenge,publicKey:aiPublicKey,now:time});
    const studioProof = verifyLinkProof({token:studioToken,product:'studio',account,challenge,publicKey:studioPublicKey,now:time});
    return wallet.link({account,challenge,aiProof,studioProof,consent:true});
  };
}
module.exports = {createLinkProof,verifyLinkProof,createVerifiedLinker};
