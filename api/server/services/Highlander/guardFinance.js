/**
 * HIGHLANDER GUARD: pure financial policy primitives.
 * Amounts are integer micro-USD; rates are micro-USD per million tokens.
 * Caller must provide verified server-side tariffs and conservative token caps.
 * checkBudget is NOT a reservation: reads and writes for all scopes must be atomic.
 * Settlement must be idempotent and use trusted provider billing data.
 * Not connected to production or to a database.
 */
function integer(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('invalid_' + name);
  return BigInt(value);
}

function safeNumber(value) {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('amount_overflow');
  return Number(value);
}

function quoteMicroUsd({ inputTokens, outputTokens, inputRate, outputRate, fixedMicroUsd }) {
  const input = integer(inputTokens, 'input_tokens');
  const output = integer(outputTokens, 'output_tokens');
  const inRate = integer(inputRate, 'input_rate');
  const outRate = integer(outputRate, 'output_rate');
  const fixed = integer(fixedMicroUsd, 'fixed_cost');
  const million = 1000000n;
  return safeNumber((input * inRate + output * outRate + million - 1n) / million + fixed);
}

function checkBudget({ quote, scopes }) {
  const amount = integer(quote, 'quote');
  const required = ['userDay', 'userMonth', 'platformDay', 'platformMonth'];
  const blocked = [];
  for (const name of required) {
    const scope = scopes?.[name];
    if (!scope) throw new Error('missing_' + name);
    const cap = integer(scope.cap, name + '_cap');
    const spent = integer(scope.spent, name + '_spent');
    const reserved = integer(scope.reserved, name + '_reserved');
    if (spent + reserved + amount > cap) blocked.push(name);
  }
  return { allowed: blocked.length === 0, blocked };
}

function settlement({ reserved, actual }) {
  const r = integer(reserved, 'reserved');
  const a = integer(actual, 'actual');
  return { debit: actual, release: reserved, overrun: a > r, excess: safeNumber(a > r ? a - r : 0n) };
}

module.exports = { quoteMicroUsd, checkBudget, settlement };
