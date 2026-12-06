// Server-to-server read-only bridge. URL and dedicated credential are server configuration only.
const counts = ['generations','pending','completed','failed','refunded','netCreditsCharged'];
function validateStudioReport(data) {
  if (data?.version !== 1 || data.source !== 'studio_generation' || data.scope !== 'generation_created_utc_day' ||
      typeof data.dayUtc !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.dayUtc) ||
      data.actualCostUsd !== null || counts.some(k => !Number.isSafeInteger(data[k]) || data[k] < 0) ||
      data.pending + data.completed + data.failed !== data.generations || data.refunded > data.generations ||
      !(data.recordedQuoteUsd === null ? data.generations === 0 : data.generations > 0 && typeof data.recordedQuoteUsd === 'number' && Number.isFinite(data.recordedQuoteUsd) && data.recordedQuoteUsd >= 0)) {
    throw Error('invalid_studio_report');
  }
  return { version:1, source:data.source, scope:data.scope, dayUtc:data.dayUtc,
    ...Object.fromEntries(counts.map(k=>[k,data[k]])), recordedQuoteUsd:data.recordedQuoteUsd, actualCostUsd:null };
}
async function readStudioReport({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  if (env.HIGHLANDER_STUDIO_REPORT_ENABLED !== 'true') return { state:'unavailable' };
  try {
    const origin = new URL(env.HIGHLANDER_STUDIO_REPORT_ORIGIN);
    const token = env.HIGHLANDER_STUDIO_REPORT_TOKEN;
    if (origin.protocol !== 'https:' || origin.username || origin.password ||
        origin.pathname !== '/' || origin.search || origin.hash ||
        typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return {state:'unavailable'};
    const res = await fetchImpl(new URL('/api/internal/studio-report',origin).href, {
      method:'GET', headers:{ Authorization:'Bearer '+token, Accept:'application/json' },
      redirect:'error', cache:'no-store', signal:AbortSignal.timeout(8000)
    });
    if (!res.ok) return {state:'unavailable'};
    return {state:'ok', value:validateStudioReport(await res.json())};
  } catch { return {state:'unavailable'}; }
}
module.exports = {readStudioReport,validateStudioReport};
