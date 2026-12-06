const { randomUUID } = require('node:crypto');
const { quoteMicroUsd } = require('./guardFinance');

/**
 * Internal-only gateway for one billable provider request.
 * Dependencies must be server-owned: resolvePolicy, invoke, reconcile and ledger.
 * Never expose this function as a route accepting model tariffs, caps or identity from clients.
 * Unknown/failed outcomes remain reserved until reconciliation.
 */
function createFinanceGateway({ ledger, resolvePolicy, reconcile, newId = randomUUID }) {
  return async function execute({ principal, provider, model, kind, invoke }) {
    if (!principal?.user || !principal?.tenant || typeof invoke !== 'function') {
      throw new Error('finance_auth_required');
    }
    const policy = await resolvePolicy({ principal, provider, model, kind });
    if (!policy || policy.provider !== provider || policy.model !== model || policy.kind !== kind) {
      throw new Error('finance_policy_unavailable');
    }
    const quote = quoteMicroUsd(policy.quote);
    const operationId = newId();
    const identity = { tenant: principal.tenant, user: principal.user };
    const decision = await ledger.reserve({
      ...identity, operationId, provider, model, quote, caps: policy.caps,
    });
    if (!decision?.allowed || decision.duplicate) throw new Error('finance_budget_denied');
    // Do not retry or release the reservation automatically if provider invocation fails.
    const response = await invoke({ operationId, limits: policy.limits });
    const evidence = await reconcile({ operationId, provider, model, kind, response });
    if (!evidence || evidence.verified !== true || evidence.operationId !== operationId ||
        evidence.provider !== provider || evidence.model !== model ||
        !Number.isSafeInteger(evidence.actual) || evidence.actual < 0 || !evidence.evidenceId) {
      throw new Error('finance_reconciliation_pending');
    }
    await ledger.settle({ ...identity, operationId, actual: evidence.actual, evidenceId: evidence.evidenceId });
    return response;
  };
}
module.exports = { createFinanceGateway };
