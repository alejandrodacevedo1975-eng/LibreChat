// Provider observations only. No live requests on import, ledger writes or user routes.
// Use exclusively with server-owned generation receipts bound to an operation.
// Rounded upward to integer micro-USD, not a provider invoice.
function usdToMicroUsd(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw Error('invalid_provider_cost');
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value));
  if (!match) throw Error('invalid_provider_cost');
  const fraction = match[2] || '';
  const exponent = Number(match[3] || 0) - fraction.length + 6;
  const digits = BigInt(match[1] + fraction);
  let amount;
  if (exponent >= 0) amount = digits * 10n ** BigInt(exponent);
  else {
    const divisor = 10n ** BigInt(-exponent);
    amount = (digits + divisor - 1n) / divisor;
  }
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('provider_cost_overflow');
  return Number(amount);
}
const pending = reason => ({ state: 'pending', reason, reportedMicroUsd: null });

function createOpenRouterCostReader({ apiKey, fetchImpl = globalThis.fetch }) {
  if (typeof apiKey !== 'string' || !apiKey.trim() || /[\r\n]/.test(apiKey) || typeof fetchImpl !== 'function') {
    throw Error('invalid_provider_configuration');
  }
  return async function read(receipt) {
    // receipt must come from the authenticated server-side response, never a client.
    if (!receipt || receipt.provider !== 'openrouter' ||
        typeof receipt.operationId !== 'string' || !receipt.operationId || receipt.operationId.length > 200 ||
        typeof receipt.generationId !== 'string' || !/^gen-[0-9A-Za-z-]+$/.test(receipt.generationId) ||
        receipt.generationId.length > 128 || typeof receipt.model !== 'string' || !receipt.model) {
      return pending('invalid_receipt');
    }
    try {
      const url = new URL('https://openrouter.ai/api/v1/generation');
      url.searchParams.set('id', receipt.generationId);
      const response = await fetchImpl(url.toString(), {
        method: 'GET', headers: { Authorization: 'Bearer ' + apiKey, Accept: 'application/json' },
        redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) return pending('provider_unavailable');
      const { data } = await response.json();
      if (data?.id !== receipt.generationId || data?.model !== receipt.model) return pending('receipt_mismatch');
      // BYOK charges may be separate; cancelled requests need later reconciliation.
      if (data.is_byok !== false || data.cancelled !== false) return pending('unsupported_billing_context');
      if (typeof data.finish_reason !== 'string' || !data.finish_reason) return pending('incomplete_generation');
      const reportedMicroUsd = usdToMicroUsd(data.total_cost);
      return {
        state: 'provider_reported', provider: 'openrouter', operationId: receipt.operationId,
        generationId: data.id, model: data.model, reportedMicroUsd,
        evidenceId: 'openrouter:' + data.id,
        currency: 'USD', rounding: 'ceil_micro_usd',
      };
    } catch {
      // Do not expose credentials, raw provider metadata or response text.
      return pending('provider_lookup_failed');
    }
  };
}

// MuAPI reports a wallet debit at submission; it may later be refunded.
// Capture only provisional cost; do not convert this observation into settlement.
function observeMuApiDebit({ receipt, response } = {}) {
  if (!receipt || receipt.provider !== 'muapi' || typeof receipt.operationId !== 'string' ||
      !receipt.operationId || typeof receipt.requestId !== 'string' || !receipt.requestId ||
      response?.request_id !== receipt.requestId) return pending('receipt_mismatch');
  if (response.cost?.refunded !== false) return pending('refund_or_unknown');
  try {
    return { state: 'provisional_debit', provider: 'muapi', operationId: receipt.operationId,
      requestId: receipt.requestId, reportedMicroUsd: usdToMicroUsd(response.cost.amount_usd),
      currency: 'USD', rounding: 'ceil_micro_usd' };
  } catch { return pending('invalid_provider_cost'); }
}
module.exports = { usdToMicroUsd, createOpenRouterCostReader, observeMuApiDebit };
