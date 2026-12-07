// Internal plan policy boundary. Inputs are trusted server adapter outputs only.
// Not a subscription verifier, payment webhook, live reservation or public route.
const {computeApiCeiling}=require('./commercialBudget');
const {selectEngine}=require('./engineSelection');
const CATALOG=Object.freeze({
  CO:Object.freeze({currency:'COP',minorPerUnit:1,free:0,basic:19900,plus:49900,pro:99900,business:199900}),
  MX:Object.freeze({currency:'MXN',minorPerUnit:100,free:0,basic:10900,plus:24900,pro:110000,business:220000}),
  ES:Object.freeze({currency:'EUR',minorPerUnit:100,free:0,basic:599,plus:1299,pro:2999,business:5999}),
});
const PLANS=['free','basic','plus','pro','business'];
const integer=n=>Number.isSafeInteger(n)&&n>=0;
function planQuote(country,plan){
  if(!Object.hasOwn(CATALOG,country)||!PLANS.includes(plan))throw Error('unknown_plan');
  const c=CATALOG[country];
  return {country,plan,currency:c.currency,minorPerUnit:c.minorPerUnit,gross:c[plan]};
}
function resolvePlanBudget({principal,entitlement,expenses,fx,now=Date.now()}){
  if(!principal?.user||!principal?.tenant||principal.blocked!==false||
    !entitlement||entitlement.verified!==true||entitlement.user!==principal.user||
    entitlement.tenant!==principal.tenant||!integer(now)||
    !integer(entitlement.startsAt)||!integer(entitlement.expiresAt)||
    entitlement.startsAt>now||entitlement.expiresAt<=now)throw Error('active_entitlement_required');
  const quote=planQuote(entitlement.country,entitlement.plan);
  if(entitlement.currency!==quote.currency||entitlement.gross!==quote.gross||
    (quote.gross>0&&entitlement.paymentVerified!==true))throw Error('payment_not_verified');
  if(expenses?.verified!==true||expenses.currency!==quote.currency)throw Error('expenses_not_verified');
  const {taxes,paymentFees,affiliate,operatingReserve,profitReserve,fundedFree}=expenses;
  if(fundedFree>0&&expenses.freeFundingVerified!==true)throw Error('free_funding_not_verified');
  // Affiliate and all other deductions supplied by verified accounting.
  const ceiling=computeApiCeiling({gross:quote.gross,taxes,paymentFees,affiliate,operatingReserve,profitReserve,fundedFree});
  // A conservative FX rate gives a lower bound on USD affordable per minor unit,
  // expressed as an integer ratio of micro-USD. Do not reuse stale spot prices.
  if(fx?.verified!==true||fx.currency!==quote.currency||!integer(fx.numerator)||
    !integer(fx.denominator)||fx.denominator===0||!integer(fx.expiresAt)||
    fx.expiresAt<=now)throw Error('fx_not_verified');
  const amount=BigInt(ceiling)*BigInt(fx.numerator)/BigInt(fx.denominator);
  if(amount>BigInt(Number.MAX_SAFE_INTEGER))throw Error('budget_overflow');
  return {...quote,ceilingMinor:ceiling,ceilingMicroUsd:Number(amount)};
}
function selectForPlan({principal,entitlement,expenses,fx,policyByPlan,usage,task,candidates,attempted=[],now=Date.now()}){
  const budget=resolvePlanBudget({principal,entitlement,expenses,fx,now});
  // usage must be obtained from the durable ledger for this entitlement period.
  if(usage?.verified!==true||usage.user!==principal.user||usage.tenant!==principal.tenant||
    usage.startsAt!==entitlement.startsAt||usage.expiresAt!==entitlement.expiresAt||
    !integer(usage.committedMicroUsd)||!integer(usage.reservedMicroUsd))throw Error('usage_not_verified');
  const remaining=BigInt(budget.ceilingMicroUsd)-BigInt(usage.committedMicroUsd)-BigInt(usage.reservedMicroUsd);
  const remainingMicroUsd=remaining>0n?Number(remaining):0;
  // Never infer model access from client-selected display country or plan.
  const policy=policyByPlan?.[budget.plan];
  const decision=selectEngine({task,policy,candidates,remainingMicroUsd,attempted,now});
  return {budget,remainingMicroUsd,decision};
}
module.exports={planQuote,resolvePlanBudget,selectForPlan};
