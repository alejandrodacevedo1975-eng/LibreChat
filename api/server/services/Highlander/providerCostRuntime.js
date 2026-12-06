const { createOpenRouterCostReader } = require('./providerCosts');

// Bounded process-local diagnostic data, not a ledger. Never holds prompt/response content.
function createProviderCostMonitor({ read, now = Date.now, maxReceipts = 2000, maxConcurrent = 4 } = {}) {
  if (typeof read !== 'function') throw Error('missing_reader');
  let day, entries = new Map(), dropped = 0, active = 0;
  function rotate() {
    const current = new Date(now()).toISOString().slice(0, 10);
    if (day !== current) { day = current; entries = new Map(); dropped = 0; }
  }
  async function observe({ user, generationId, model } = {}) {
    rotate();
    if (typeof user !== 'string' || !/^[a-f0-9]{24}$/i.test(user) ||
        typeof generationId !== 'string' || !/^gen-[0-9A-Za-z-]{1,124}$/.test(generationId) ||
        typeof model !== 'string' || !/^[a-zA-Z0-9_./:@-]{1,200}$/.test(model)) return false;
    if (entries.has(generationId)) return false;
    if (entries.size >= maxReceipts || active >= maxConcurrent) { dropped++; return false; }
    const record = { user, model, state: 'pending', reportedMicroUsd: null };
    entries.set(generationId, record);
    active++;
    try {
      const result = await read({ provider: 'openrouter', operationId: generationId, generationId, model });
      if (result?.state === 'provider_reported' && result.generationId === generationId &&
          result.model === model && Number.isSafeInteger(result.reportedMicroUsd) &&
          result.reportedMicroUsd >= 0) {
        record.state = 'provider_reported';
        record.reportedMicroUsd = result.reportedMicroUsd;
      }
    } catch {} finally { active--; }
    return true;
  }
  function snapshot() {
    rotate();
    const users = new Map();
    let pending = 0, reported = 0, total = 0;
    const add = (a,b) => Math.min(Number.MAX_SAFE_INTEGER, a + b);
    for (const r of entries.values()) {
      if (r.state === 'pending') { pending++; continue; }
      reported++;
      total = add(total, r.reportedMicroUsd);
      const row = users.get(r.user) || { user: r.user, reportedMicroUsd: 0, generations: 0 };
      row.reportedMicroUsd = add(row.reportedMicroUsd, r.reportedMicroUsd);
      row.generations++;
      users.set(r.user, row);
    }
    return { provider: 'openrouter', scope: 'process', durable: false, dayUtc: day,
      reportedGenerations: reported, pendingGenerations: pending, droppedObservations: dropped,
      reportedMicroUsd: reported ? total : null, actualCostMicroUsd: null,
      rows: [...users.values()].sort((a,b)=>b.reportedMicroUsd-a.reportedMicroUsd) };
  }
  return { observe, snapshot };
}

const monitor = createProviderCostMonitor({ read: async receipt => {
  if (!process.env.OPENROUTER_KEY) return null;
  return createOpenRouterCostReader({ apiKey: process.env.OPENROUTER_KEY })(receipt);
}});

// Only called with server callback data, never from a client endpoint.
// Strict generation ID and effective model; missing/rewritten metadata is not guessed.
function captureOpenRouterResponse({ user, output, provider }) {
  if (process.env.HIGHLANDER_PROVIDER_COST_MONITOR !== 'true') return;
  if (!['HIGHLANDER', 'openrouter'].includes(provider)) return;
  try {
    const metadata = output?.response_metadata;
    const generationId = metadata?.id || output?.id;
    const model = metadata?.model_name || metadata?.model;
    // Detached, bounded observation; does not hold up generation or alter user billing.
    void monitor.observe({ user, generationId, model }).catch(() => {});
  } catch {}
}
module.exports = { createProviderCostMonitor, captureOpenRouterResponse, providerCostMonitor: monitor };
