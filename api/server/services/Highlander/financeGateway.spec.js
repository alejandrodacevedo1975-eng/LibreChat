const { createFinanceGateway } = require('./financeGateway');
const principal = { tenant: 't', user: 'u' };
const provider = 'provider', model = 'model', kind = 'chat';
function fixture() {
  const ledger = { reserve: jest.fn(async () => ({ allowed: true })), settle: jest.fn(async () => ({})) };
  const resolvePolicy = jest.fn(async () => ({
    provider, model, kind,
    quote: { inputTokens: 100, outputTokens: 100, inputRate: 100000, outputRate: 200000, fixedMicroUsd: 0 },
    caps: { userDay: 1000, userMonth: 1000, platformDay: 1000, platformMonth: 1000 },
    limits: { maxOutputTokens: 100 },
  }));
  const reconcile = jest.fn(async () => ({
    verified: true, operationId: 'op', provider, model, actual: 20, evidenceId: 'receipt',
  }));
  const invoke = jest.fn(async () => ({ result: 'ok' }));
  const execute = createFinanceGateway({ ledger, resolvePolicy, reconcile, newId: () => 'op' });
  return { ledger, resolvePolicy, reconcile, invoke, execute, args: { principal, provider, model, kind, invoke } };
}
describe('HIGHLANDER FINANCE internal provider gateway', () => {
  test('reserves before provider call and settles verified cost', async () => {
    const f = fixture();
    await expect(f.execute(f.args)).resolves.toEqual({ result: 'ok' });
    expect(f.ledger.reserve).toHaveBeenCalledWith(expect.objectContaining({ quote: 30, operationId: 'op' }));
    expect(f.ledger.reserve.mock.invocationCallOrder[0]).toBeLessThan(f.invoke.mock.invocationCallOrder[0]);
    expect(f.invoke).toHaveBeenCalledWith({ operationId: 'op', limits: { maxOutputTokens: 100 } });
    expect(f.ledger.settle).toHaveBeenCalledWith({ tenant: 't', user: 'u', operationId: 'op', actual: 20, evidenceId: 'receipt' });
  });
  test('denied budget never invokes provider', async () => {
    const f = fixture();
    f.ledger.reserve.mockResolvedValue({ allowed: false });
    await expect(f.execute(f.args)).rejects.toThrow('finance_budget_denied');
    expect(f.invoke).not.toHaveBeenCalled();
  });
  test('unknown model and missing identity fail before provider call', async () => {
    const f = fixture();
    await expect(f.execute({ ...f.args, model: 'unknown' })).rejects.toThrow('finance_policy_unavailable');
    await expect(f.execute({ ...f.args, principal: null })).rejects.toThrow('finance_auth_required');
    expect(f.invoke).not.toHaveBeenCalled();
  });
  test('provider failure retains reservation, no automatic settlement or retry', async () => {
    const f = fixture();
    f.invoke.mockRejectedValue(new Error('timeout'));
    await expect(f.execute(f.args)).rejects.toThrow('timeout');
    expect(f.invoke).toHaveBeenCalledTimes(1);
    expect(f.ledger.settle).not.toHaveBeenCalled();
  });
  test('unverified or mismatched receipt cannot settle', async () => {
    const f = fixture();
    f.reconcile.mockResolvedValue({ verified: true, operationId: 'different', provider, model, actual: 20, evidenceId: 'x' });
    await expect(f.execute(f.args)).rejects.toThrow('finance_reconciliation_pending');
    expect(f.ledger.settle).not.toHaveBeenCalled();
  });
});
