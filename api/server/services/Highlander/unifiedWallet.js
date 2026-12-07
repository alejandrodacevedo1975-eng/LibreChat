// Internal transactional contract for the shared commercial wallet.
// Not a provider-cost ledger; not wired into existing billing or authentication.
// All identity, allocation, quotation and settlement evidence must be server-verified.
// Store must serialize/atomically commit every operation and enforce unique keys.
const products = new Set(['ai', 'studio']);
function id(v) {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_.:-]{1,160}$/.test(v)) throw Error('invalid_identifier');
  return v;
}
function units(v) {
  if (!Number.isSafeInteger(v) || v < 0) throw Error('invalid_units');
  return v;
}
function positive(v) { if (units(v) === 0) throw Error('invalid_units'); return v; }
function key(...parts) { return JSON.stringify(parts.map(id)); }
function checkBalance(b) {
  if (!b) throw Error('wallet_not_provisioned');
  return { available: units(b.available), reserved: units(b.reserved) };
}
function requireProof(p, product, now, account, challenge) {
  // A server adapter must verify a fresh authentication proof, including replay protection.
  // This function validates the trusted adapter output, not arbitrary browser input.
  if (p?.verified !== true || p.product !== product || p.tenant != null ||
      p.account !== account || p.challenge !== challenge ||
      !Number.isSafeInteger(p.expiresAt) || p.expiresAt <= now || p.expiresAt > now + 300000) {
    throw Error('identity_proof_required');
  }
  return { user: id(p.user), proofId: id(p.proofId) };
}
function createUnifiedWallet({ store, now = Date.now }) {
  return {
    async link({ account, challenge, aiProof, studioProof, consent }) {
      id(account); id(challenge);
      if (consent !== true) throw Error('consent_required');
      const time = now();
      const a = requireProof(aiProof, 'ai', time, account, challenge);
      const s = requireProof(studioProof, 'studio', time, account, challenge);
      const ai = a.user, studio = s.user;
      const proofKeys = [key('link-proof', 'ai', a.proofId), key('link-proof', 'studio', s.proofId)];
      return store.transaction(async tx => {
        const existing = await tx.getLink(account);
        if (existing) {
          if (existing.ai !== ai || existing.studio !== studio) throw Error('link_conflict');
          return { account, duplicate: true };
        }
        for (const [product, user] of [['ai', ai], ['studio', studio]]) {
          if (await tx.getOwner(product, user)) throw Error('identity_already_linked');
        }
        for (const proofKey of proofKeys) {
          if (await tx.getOperation(proofKey)) throw Error('identity_proof_replayed');
          await tx.insertOperation(proofKey, { account, status: 'proof_consumed' });
        }
        // No legacy funds are transferred here. No automatic gift or account merge.
        await tx.insertLink({ account, ai, studio });
        await tx.insertWallet(account, { available: 0, reserved: 0 });
        return { account, duplicate: false };
      });
    },
    async allocate({ account, source, reference, amount, approved }) {
      id(account); positive(amount);
      if (approved !== true || !['verified_purchase','approved_migration','approved_grant'].includes(source)) throw Error('allocation_not_approved');
      const operation = key('allocation', source, reference);
      return store.transaction(async tx => {
        const old = await tx.getOperation(operation);
        if (old) {
          if (old.account !== account || old.amount !== amount) throw Error('allocation_conflict');
          return { duplicate: true };
        }
        const balance = checkBalance(await tx.getWallet(account));
        await tx.putWallet(account, { ...balance, available: units(balance.available + amount) });
        await tx.insertOperation(operation, { account, amount, status: 'allocated' });
        return { duplicate: false };
      });
    },
    async reserve({ account, product, request, amount }) {
      id(account); positive(amount);
      if (!products.has(product)) throw Error('invalid_product');
      const operation = key('reservation', product, request);
      return store.transaction(async tx => {
        const old = await tx.getOperation(operation);
        if (old) {
          if (old.account !== account || old.amount !== amount) throw Error('reservation_conflict');
          return { allowed: false, duplicate: true, status: old.status };
        }
        const balance = checkBalance(await tx.getWallet(account));
        if (balance.available < amount) return { allowed: false, reason: 'insufficient_credits' };
        await tx.putWallet(account, { available: balance.available - amount, reserved: units(balance.reserved + amount) });
        await tx.insertOperation(operation, { account, amount, status: 'reserved' });
        return { allowed: true };
      });
    },
    async settle({ account, product, request, consumed, evidence, verified }) {
      id(account); units(consumed); id(evidence);
      if (!products.has(product) || verified !== true) throw Error('settlement_evidence_required');
      const operation = key('reservation', product, request);
      const evidenceKey = key('settlement', evidence);
      return store.transaction(async tx => {
        const old = await tx.getOperation(operation);
        if (!old || old.account !== account) throw Error('reservation_not_found');
        if (old.status === 'settled') {
          if (old.consumed !== consumed || old.evidence !== evidence) throw Error('settlement_conflict');
          return { duplicate: true };
        }
        if (old.status !== 'reserved' || consumed > old.amount) throw Error('reconciliation_required');
        if (await tx.getOperation(evidenceKey)) throw Error('evidence_already_used');
        const balance = checkBalance(await tx.getWallet(account));
        if (balance.reserved < old.amount) throw Error('wallet_inconsistent');
        await tx.putWallet(account, { available: units(balance.available + (old.amount - consumed)), reserved: balance.reserved - old.amount });
        await tx.insertOperation(evidenceKey, { account, operation, status: 'evidence' });
        await tx.replaceOperation(operation, { ...old, consumed, evidence, status: 'settled' });
        return { duplicate: false };
      });
    },
  };
}
module.exports = { createUnifiedWallet };
