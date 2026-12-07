// Preview of the approved 20% API ceiling, not an entitlement or a live cost gate.
// All values must be verified by the server and in the SAME currency/minor unit.
// Reserve other costs first and never allocate unfunded free generation.
function computeApiCeiling({ gross, taxes, paymentFees, affiliate, operatingReserve, profitReserve, fundedFree }) {
  const values=[gross,taxes,paymentFees,affiliate,operatingReserve,profitReserve,fundedFree];
  if(values.some(v=>!Number.isSafeInteger(v)||v<0))throw Error('invalid_budget_amount');
  if(gross===0){
    if(taxes||paymentFees||affiliate||operatingReserve||profitReserve)throw Error('invalid_free_budget');
    return fundedFree;
  }
  if(fundedFree!==0)throw Error('invalid_paid_budget');
  const available=BigInt(gross)-BigInt(taxes)-BigInt(paymentFees)-BigInt(affiliate)-BigInt(operatingReserve)-BigInt(profitReserve);
  const cap=BigInt(gross)/5n;
  return available<=0n?0:Number(available<cap?available:cap);
}
module.exports={computeApiCeiling};
