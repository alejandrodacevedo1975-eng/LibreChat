/**
 * Bounded, process-local observations of server-collected token metadata.
 * Not a billing ledger: duplicate callbacks, missing usage, aborts, cache
 * semantics and uninstrumented providers can affect coverage.
 * No prompts, API keys, messages or conversation identifiers are stored.
 */
function createUsageMonitor({ now = Date.now, maxUsers = 1000 } = {}) {
  if (!Number.isSafeInteger(maxUsers) || maxUsers < 1 || maxUsers > 10000) throw Error('invalid_capacity');
  let day;
  let rows = new Map();
  let providers = new Map();
  let dropped = 0;
  let missing = 0;
  const valid = n => Number.isSafeInteger(n) && n >= 0;
  const safeAdd = (a,b) => Math.min(Number.MAX_SAFE_INTEGER,a+b);
  function rotate() {
    const current = new Date(now()).toISOString().slice(0,10);
    if(current !== day) {
      day=current;
      rows=new Map();
      providers=new Map();
      dropped=0;
      missing=0;
    }
  }
  function observe({ user, usage, context }) {
    rotate();
    if (typeof user !== 'string' || !/^[a-f0-9]{24}$/i.test(user)) return false;
    if (!['message','title'].includes(context) || !Array.isArray(usage) || usage.length > 1000) return false;
    let row=rows.get(user);
    if (!row && rows.size >= maxUsers) { dropped=safeAdd(dropped,1); return false; }
    if (!row) {
      row={user, reportedInputTokens:0, reportedOutputTokens:0, usageEntries:0, observations:0, missingEntries:0};
      rows.set(user,row);
    }
    row.observations=safeAdd(row.observations,1);
    if (!usage.length) {
      missing=safeAdd(missing,1);
      row.missingEntries=safeAdd(row.missingEntries,1);
    }
    for(const entry of usage) {
      if (!valid(entry?.input_tokens) || !valid(entry?.output_tokens)) {
        missing=safeAdd(missing,1);
        row.missingEntries=safeAdd(row.missingEntries,1);
        continue;
      }
      row.reportedInputTokens=safeAdd(row.reportedInputTokens,entry.input_tokens);
      row.reportedOutputTokens=safeAdd(row.reportedOutputTokens,entry.output_tokens);
      row.usageEntries=safeAdd(row.usageEntries,1);
      // Provider tags originate in ModelEndHandler, not client inputs.
      const provider = entry.provider === 'groq' ? 'groq' :
        ['HIGHLANDER','openrouter'].includes(entry.provider) ? 'openrouter' : 'unknown';
      const model = typeof entry.model === 'string' && /^[a-zA-Z0-9_./:@-]{1,200}$/.test(entry.model) ? entry.model : 'unknown';
      const key = JSON.stringify([provider,model]);
      if (!providers.has(key) && providers.size >= 256) continue;
      const p = providers.get(key) || {provider,model,reportedInputTokens:0,reportedOutputTokens:0,usageEntries:0};
      p.reportedInputTokens=safeAdd(p.reportedInputTokens,entry.input_tokens);
      p.reportedOutputTokens=safeAdd(p.reportedOutputTokens,entry.output_tokens);
      p.usageEntries=safeAdd(p.usageEntries,1);
      providers.set(key,p);
    }
    return true;
  }
  function snapshot() {
    rotate();
    return { scope:'process', durable:false, dayUtc:day, missingEntries:missing,
      droppedObservations:dropped, coverage:'partial_unreconciled', actualCostMicroUsd:null,
      providerUsage:[...providers.values()].map(p=>({...p})),
      rows:[...rows.values()].map(r=>({...r})).sort((a,b)=>b.reportedInputTokens-a.reportedInputTokens) };
  }
  return {observe,snapshot};
}
module.exports={createUsageMonitor};
