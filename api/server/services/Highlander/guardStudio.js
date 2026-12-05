'use strict';
const { randomUUID } = require('node:crypto');
const { MAX_MICROS, integer } = require('./guardBudget');
const { EDITOR_MODELS, MAX_IMAGE_BYTES } = require('./imageEditing');

const PLAN_RANK = Object.freeze({ free:0, basic:1, plus:2, pro:3, business:4, enterprise:5 });
const MIN_RANK = Object.freeze({ image_generate:2, image_edit:2, video_generate:3 });
const REVIEW_TTL = 3600000;

/**
 * Isolated Studio budget gate. Existing imageEditing remains untouched.
 * Only server-owned adapters and current, independently verified worst-case
 * quotes can be configured. Unknown price, result or cost retains the hold.
 * No public route, provider or new credentials are installed by this module.
 */
function createStudio({ ledger, loadAccount, loadCatalog, loadOwnedImage,
  runMedia, auditOutcome, env = process.env, now = Date.now, newId = randomUUID }) {
  return async function studio({ userId, operation, model, prompt, referenceId, seconds }) {
    if (env.HIGHLANDER_STUDIO_ENABLED !== 'true') throw Error('studio_disabled');
    if (typeof userId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(userId) ||
      !Object.hasOwn(MIN_RANK,operation) || typeof prompt !== 'string' ||
      !prompt.trim() || prompt.length > 4000 || typeof model !== 'string' ||
      model.length > 200) throw Error('invalid_studio_request');
    const t = now();
    const account = await loadAccount(userId);
    if (!account || account.id !== userId || account.active !== true ||
      account.paymentVerified !== true || !Object.hasOwn(PLAN_RANK,account.plan) ||
      PLAN_RANK[account.plan] < MIN_RANK[operation] ||
      !Number.isSafeInteger(account.startsAt) || !Number.isSafeInteger(account.endsAt) ||
      t < account.startsAt || t >= account.endsAt ||
      typeof account.period !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(account.period)) {
      throw Error('studio_not_authorized');
    }
    const catalog = await loadCatalog();
    const entry = catalog instanceof Map ? catalog.get(model) : undefined;
    if (!entry || entry.enabled !== true || entry.operation !== operation ||
      entry.priceVerified !== true || entry.noExtraChargesVerified !== true ||
      entry.commercialUseApproved !== true || entry.privacyApproved !== true ||
      entry.singleAttemptVerified !== true || entry.maxCostVerified !== true ||
      !Number.isSafeInteger(entry.reviewedAt) || entry.reviewedAt > t ||
      t-entry.reviewedAt >= REVIEW_TTL) throw Error('studio_model_unverified');
    const cap = integer(entry.maxCostMicros,1,MAX_MICROS,'media_cost');
    let reference;
    if (operation === 'image_edit') {
      if (!Object.values(EDITOR_MODELS).includes(model) ||
        typeof referenceId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(referenceId)) {
        throw Error('invalid_studio_reference');
      }
      reference = await loadOwnedImage({userId,referenceId});
      if (!reference || reference.userId !== userId || reference.id !== referenceId ||
        !['image/png','image/jpeg','image/webp'].includes(reference.mimeType) ||
        !Number.isSafeInteger(reference.bytes) || reference.bytes < 1 ||
        reference.bytes > MAX_IMAGE_BYTES || reference.validated !== true) {
        throw Error('invalid_studio_reference');
      }
    } else if (referenceId !== undefined) throw Error('unexpected_studio_reference');
    if (operation === 'video_generate') {
      if (![5,10].includes(seconds) || seconds !== entry.seconds) throw Error('invalid_video_duration');
    } else if (seconds !== undefined) throw Error('unexpected_video_duration');
    const id = newId();
    const scope = {id,userId,period:account.period};
    await ledger.reserve({...scope,model,amountMicros:cap,now:now()});
    if (now() >= account.endsAt || now()-entry.reviewedAt >= REVIEW_TTL) {
      throw Error('studio_authorization_expired');
    }
    // Adapter must run exactly once and return reconciled cost including fees.
    let result;
    try {
      result = await runMedia({id,userId,operation,model,prompt,reference,seconds});
    } catch {
      await auditOutcome({id,model,status:'unknown_cost',reviewRequired:true});
      throw Error('studio_provider_failed');
    }
    if (!result || result.model !== model || result.costVerified !== true ||
      typeof result.generationId !== 'string' || !result.generationId ||
      !Number.isSafeInteger(result.actualMicros) || result.actualMicros < 0 ||
      result.actualMicros > MAX_MICROS) {
      await auditOutcome({id,model,status:'unknown_cost',reviewRequired:true});
      throw Error('studio_cost_unverified');
    }
    await ledger.recordGeneration({...scope,generationId:result.generationId});
    const settlement = await ledger.settle({...scope,actualMicros:result.actualMicros,now:now()});
    if (settlement?.excessMicros > 0) {
      await auditOutcome({id,model,status:'over_budget',reviewRequired:true});
      throw Error('studio_budget_review');
    }
    // An owned, validated storage record, not an arbitrary provider URL.
    if (result.asset?.ownerId !== userId || result.asset?.validated !== true ||
      typeof result.asset?.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(result.asset.id) ||
      !(operation === 'video_generate' ? ['video/mp4','video/webm'] :
        ['image/png','image/jpeg','image/webp']).includes(result.asset.mimeType)) {
      throw Error('studio_asset_unverified');
    }
    return Object.freeze({assetId:result.asset.id,mimeType:result.asset.mimeType,
      actualMicros:result.actualMicros});
  };
}
module.exports={createStudio};
