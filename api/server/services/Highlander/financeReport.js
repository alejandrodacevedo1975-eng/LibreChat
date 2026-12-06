/**
 * Report over a bounded, server-selected snapshot of ledger operations.
 * No database access, currency conversion, or assumptions about unknown prices.
 * Intended for tenant-scoped reporting, not platform-wide administration.
 */
function summarizeUserCosts({ tenant, operations }) {
  if (typeof tenant !== 'string' || !tenant || !Array.isArray(operations) || operations.length > 10000) throw new Error('invalid_report_scope');
  const users = new Map();
  const seen = new Set();
  const add = (a,b) => {
    if (!Number.isSafeInteger(b) || b < 0 || !Number.isSafeInteger(a+b)) throw new Error('invalid_report_amount');
    return a+b;
  };
  for (const op of operations) {
    if (!op || op.tenant !== tenant) throw new Error('report_scope_mismatch');
    if (typeof op._id !== 'string' || !op._id || seen.has(op._id) ||
        typeof op.user !== 'string' || !op.user || !['settled','reserved'].includes(op.status)) throw new Error('invalid_report_record');
    seen.add(op._id);
    const row = users.get(op.user) || { user:op.user, actualMicroUsd:0, reservedMicroUsd:0, settled:0, pending:0 };
    if (op.status === 'settled') {
      row.actualMicroUsd = add(row.actualMicroUsd, op.actual);
      row.settled++;
    } else {
      row.reservedMicroUsd = add(row.reservedMicroUsd, op.quote);
      row.pending++;
    }
    users.set(op.user,row);
  }
  const rows = [...users.values()].sort((a,b)=>b.actualMicroUsd-a.actualMicroUsd || a.user.localeCompare(b.user));
  return { currency:'USD', unit:'micro-USD', rows,
    actualMicroUsd:rows.reduce((sum,row)=>add(sum,row.actualMicroUsd),0),
    reservedMicroUsd:rows.reduce((sum,row)=>add(sum,row.reservedMicroUsd),0) };
}
module.exports = { summarizeUserCosts };
