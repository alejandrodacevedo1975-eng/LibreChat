const {createUsageMonitor}=require('./usageMonitor');
const monitor=createUsageMonitor();
function observeUsage(params) {
  if (process.env.HIGHLANDER_USAGE_MONITOR !== 'true') return;
  try { monitor.observe(params); } catch {}
}
module.exports={usageMonitor:monitor,observeUsage};
