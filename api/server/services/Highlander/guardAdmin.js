'use strict';
const { integer } = require('./guardBudget');
const MODULES=Object.freeze(['CORE','GUARD','FREE','PREMIUM','FINANCE','QA','RESEARCH','STUDIO','BUILDER','ADS']);
const ROLES=Object.freeze({
  owner:Object.freeze(['operations','finance','security']),
  operations:Object.freeze(['operations']),
  finance:Object.freeze(['finance']),
  security:Object.freeze(['security']),
});
const validId=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(x);
const count=(x,name)=>integer(x,0,Number.MAX_SAFE_INTEGER,name);
function sanitize(view,raw) {
  if(!raw||typeof raw!=='object')throw Error('admin_metrics_unavailable');
  if(view==='operations'){
    if(!Array.isArray(raw.modules)||raw.modules.length!==MODULES.length||
      new Set(raw.modules.map(m=>m?.name)).size!==MODULES.length)
      throw Error('admin_module_metrics_invalid');
    const modules=MODULES.map(name=>{
      const m=raw.modules.find(m=>m?.name===name);
      if(!m||!['disabled','testing','healthy','degraded','unknown'].includes(m.status))
        throw Error('admin_module_metrics_invalid');
      return Object.freeze({name,status:m.status});
    });
    const users=count(raw.users,'admin_users'),paidUsers=count(raw.paidUsers,'admin_paid_users');
    if(paidUsers>users)throw Error('admin_metrics_inconsistent');
    return Object.freeze({users,paidUsers,modules:Object.freeze(modules)});
  }
  if(view==='finance'){
    if(!Array.isArray(raw.currencies)||raw.currencies.length>3||
      new Set(raw.currencies.map(c=>c?.currency)).size!==raw.currencies.length)
      throw Error('admin_currency_metrics_invalid');
    const currencies=raw.currencies.map(c=>{
      if(!['COP','MXN','EUR'].includes(c?.currency))throw Error('admin_currency_metrics_invalid');
      return Object.freeze({currency:c.currency,
        receivedMinor:count(c.receivedMinor,'admin_received'),
        refundedMinor:count(c.refundedMinor,'admin_refunds'),
        heldCommissionMinor:count(c.heldCommissionMinor,'admin_held_commission'),
        paidCommissionMinor:count(c.paidCommissionMinor,'admin_paid_commission')});
    });
    return Object.freeze({currencies:Object.freeze(currencies),
      apiSpentMicros:count(raw.apiSpentMicros,'admin_api_spent'),
      apiHeldMicros:count(raw.apiHeldMicros,'admin_api_held')});
  }
  if(view==='security')return Object.freeze({
    openIncidents:count(raw.openIncidents,'admin_incidents'),
    heldPayouts:count(raw.heldPayouts,'admin_held_payouts'),
    quarantinedRoutes:count(raw.quarantinedRoutes,'admin_quarantined_routes')});
  throw Error('admin_view_unknown');
}

/**
 * Read-only admin reporting, no account mutations or fund movement.
 * Identity and roles must come from authenticated server-side records;
 * require recent step-up authentication and persistent access audit.
 * Data provider must aggregate and reconcile trusted records, not prompts.
 */
function createAdminReader({loadAdmin,readMetrics,auditAccess,env=process.env,now=Date.now}) {
  return async function read({userId,view}) {
    if(env.HIGHLANDER_ADMIN_ENABLED!=='true')throw Error('admin_disabled');
    if(!validId(userId)||!['operations','finance','security'].includes(view))
      throw Error('invalid_admin_request');
    const t=now();
    integer(t,0,Number.MAX_SAFE_INTEGER,'admin_time');
    const actor=await loadAdmin(userId);
    if(!actor||actor.id!==userId||actor.active!==true||actor.mfaVerified!==true||
      !Object.hasOwn(ROLES,actor.role)||!ROLES[actor.role].includes(view)||
      !Number.isSafeInteger(actor.stepUpAt)||actor.stepUpAt>t||t-actor.stepUpAt>300000)
      throw Error('admin_not_authorized');
    // Fail closed if persistent audit cannot be recorded before data access.
    if(await auditAccess({actorId:userId,view,at:t,action:'read_aggregate'})!==true)
      throw Error('admin_audit_unavailable');
    const raw=await readMetrics({view});
    const data=sanitize(view,raw);
    return Object.freeze({view,data,asOf:t,readOnly:true});
  };
}
module.exports={MODULES,createAdminReader};
