const { quoteMicroUsd, checkBudget, settlement } = require('./guardFinance');

const scopes = () => Object.fromEntries(
  ['userDay', 'userMonth', 'platformDay', 'platformMonth'].map(
    (name) => [name, { cap: 100, spent: 40, reserved: 30 }],
  ),
);

describe('HIGHLANDER GUARD financial policy', () => {
  test('quotes input, output and fixed cost in integer micro-USD', () => {
    expect(quoteMicroUsd({
      inputTokens: 1000, outputTokens: 500,
      inputRate: 100000, outputRate: 200000, fixedMicroUsd: 10,
    })).toBe(210);
  });
  test('rounds fractional micro-USD upward', () => {
    expect(quoteMicroUsd({
      inputTokens: 1, outputTokens: 0, inputRate: 1, outputRate: 0, fixedMicroUsd: 0,
    })).toBe(1);
  });
  test('rejects an unknown tariff instead of assuming it is free', () => {
    expect(() => quoteMicroUsd({
      inputTokens: 1, outputTokens: 0, outputRate: 0, fixedMicroUsd: 0,
    })).toThrow('invalid_input_rate');
  });
  test('rejects non-integer and negative amounts', () => {
    expect(() => checkBudget({ quote: -1, scopes: scopes() })).toThrow();
    expect(() => checkBudget({ quote: 0.5, scopes: scopes() })).toThrow();
  });
  test('includes outstanding reservations in all four limits', () => {
    expect(checkBudget({ quote: 30, scopes: scopes() })).toEqual({ allowed: true, blocked: [] });
    expect(checkBudget({ quote: 31, scopes: scopes() })).toEqual({
      allowed: false, blocked: ['userDay', 'userMonth', 'platformDay', 'platformMonth'],
    });
  });
  test('one exhausted platform budget is sufficient to deny', () => {
    const state = scopes();
    state.platformMonth.cap = 70;
    expect(checkBudget({ quote: 1, scopes: state })).toEqual({
      allowed: false, blocked: ['platformMonth'],
    });
  });
  test('rejects an incomplete budget snapshot', () => {
    expect(() => checkBudget({ quote: 1, scopes: {} })).toThrow('missing_userDay');
  });
  test('settles the entire actual charge, even above reservation', () => {
    expect(settlement({ reserved: 10, actual: 15 })).toEqual({
      debit: 15, release: 10, overrun: true, excess: 5,
    });
    expect(settlement({ reserved: 10, actual: 2 })).toEqual({
      debit: 2, release: 10, overrun: false, excess: 0,
    });
  });
  test('rejects negative settlement and unsafe integers', () => {
    expect(() => settlement({ reserved: 10, actual: -1 })).toThrow();
    expect(() => settlement({ reserved: Number.MAX_SAFE_INTEGER + 1, actual: 0 })).toThrow();
  });
});
