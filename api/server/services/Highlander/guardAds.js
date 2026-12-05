'use strict';
const { ASSUMPTIONS } = require('./guardPlanBudget');
const { integer } = require('./guardBudget');
const validId = x => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(x);
const DAY = 86400000;
const MAX_BUDGET_MINOR = 1000000000;
function textField(x,max,name) {
  if(typeof x!=='string'||!x.trim()||x.length>max||
    /[\u0000-\u001f\u007f]/u.test(x))throw Error('invalid_ads_'+name);
  return x.trim();
}

/**
 * Produce a private, non-published campaign brief. No calls to Meta,
 * generation APIs, or payment systems. Budget belongs to the advertiser;
 * it is separate from HIGHLANDER subscription and API credit budgets.
 * Review the draft before any future provider-specific conversion.
 */
function prepareCampaign({account,advertiser,input,now}) {
  integer(now,0,Number.MAX_SAFE_INTEGER-30*DAY,'ads_time');
  if(!account||!validId(account.id)||account.verified!==true||
    account.active!==true||account.adsAllowed!==true||
    !advertiser||advertiser.ownerId!==account.id||!validId(advertiser.id)||
    advertiser.ownershipVerified!==true||advertiser.paymentMethodVerified!==true||
    !Object.hasOwn(ASSUMPTIONS,advertiser.country)||
    advertiser.currency!==ASSUMPTIONS[advertiser.country].currency)throw Error('ads_not_authorized');
  if(!input||input.currency!==advertiser.currency||
    !['awareness','traffic','sales'].includes(input.objective)||
    !Array.isArray(input.placements)||input.placements.length<1||
    input.placements.length>2||new Set(input.placements).size!==input.placements.length||
    input.placements.some(p=>!['facebook','instagram'].includes(p))||
    !Object.hasOwn(ASSUMPTIONS,input.targetCountry))throw Error('invalid_ads_draft');
  const totalMinor=integer(input.totalMinor,1,MAX_BUDGET_MINOR,'ads_budget');
  const limit=integer(advertiser.approvedBudgetMinor,1,MAX_BUDGET_MINOR,'ads_account_budget');
  const days=integer(input.days,1,30,'ads_days');
  if(totalMinor>limit||totalMinor<days)throw Error('ads_budget_exceeded');
  return Object.freeze({ownerId:account.id,advertiserId:advertiser.id,
    objective:input.objective,placements:Object.freeze([...input.placements]),
    targetCountry:input.targetCountry,currency:advertiser.currency,totalMinor,days,
    name:textField(input.name,100,'name'),copy:textField(input.copy,1000,'copy'),
    status:'draft_review_required',published:false,chargedMinor:0,
    requiresPolicyReview:true,requiresHumanApproval:true,createdAt:now});
}

function createAdsDraft({loadAccount,loadAdvertiser,storeDraft,env=process.env,now=Date.now}) {
  return async function draft({userId,advertiserId,input}) {
    if(env.HIGHLANDER_ADS_ENABLED!=='true')throw Error('ads_disabled');
    if(!validId(userId)||!validId(advertiserId))throw Error('invalid_ads_identity');
    const account=await loadAccount(userId);
    const advertiser=await loadAdvertiser({userId,advertiserId});
    if(account?.id!==userId||advertiser?.id!==advertiserId)throw Error('ads_not_authorized');
    const campaign=prepareCampaign({account,advertiser,input,now:now()});
    // Trusted storage enforces ownership and draft-only status atomically.
    const saved=await storeDraft({userId,campaign});
    if(!saved||saved.ownerId!==userId||!validId(saved.id)||saved.published!==false)
      throw Error('ads_storage_unverified');
    return Object.freeze({draftId:saved.id,...campaign});
  };
}
module.exports={prepareCampaign,createAdsDraft};
