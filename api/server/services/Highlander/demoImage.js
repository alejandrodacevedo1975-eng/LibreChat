const fs = require('node:fs/promises');
const path = require('node:path');
const MODEL = 'black-forest-labs/flux-3-image-klein';
const DIR = '/data/highlander-demo-budget/images-v1';
const LIMIT = 10;
const MAX_BASE64 = 16 * 1024 * 1024;
const admitted = new WeakMap();

function authorized(req, env) {
  const id = String(req?.user?.id ?? '');
  return env.HIGHLANDER_DEMO_IMAGE_ENABLED === 'true' &&
    env.RAILWAY_VOLUME_MOUNT_PATH === '/data' &&
    !!env.HIGHLANDER_DEMO_IMAGE_KEY?.trim() && !!env.OPENROUTER_KEY?.trim() &&
    /^[a-f0-9]{24}$/i.test(id) &&
    (env.HIGHLANDER_DEMO_USER_IDS ?? '').split(',').map(v=>v.trim()).includes(id);
}
function isDemoImageRequest(req, env = process.env) {
  if (!authorized(req, env)) return false;
  const b = req.body;
  if (!b || ![null, undefined, 'new'].includes(b.conversationId) ||
      !['highlander-fast','highlander-general'].includes(b.spec) ||
      b.isRegenerate || b.isContinued || b.isEdited || b.isTemporary ||
      b.editedContent != null || b.addedConvo != null ||
      b.overrideParentMessageId != null || b.overrideConvoId != null ||
      b.overrideUserMessageId != null ||
      (b.files != null && (!Array.isArray(b.files) || b.files.length)) ||
      b.ephemeralAgent?.execute_code || b.ephemeralAgent?.file_search ||
      b.ephemeralAgent?.web_search || b.ephemeralAgent?.skills ||
      b.ephemeralAgent?.artifacts || b.ephemeralAgent?.mcp?.length) return false;
  const t = String(b.text ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
  return t.length <= 2000 && /^(?:(?:por favor[, ]+)?(?:crea(?:me)?|genera(?:me)?|dibuja(?:me)?|haz(?:me)?|disena(?:me)?|create|generate|draw)\s+(?:(?:una?|the|a|an)\s+)?(?:imagen|foto|fotografia|ilustracion|logo|logotipo|image|picture|photo|illustration)\b)/u.test(t);
}
function admit(req, env = process.env) {
  if (!isDemoImageRequest(req,env)) return false;
  admitted.set(req,{user:String(req.user.id),used:false});
  return true;
}
// HIGHLANDER STUDIO entry: same authorization, global lifetime cap and single call per
// admission as the chat demo. The Studio route additionally charges daily credits first.
function admitStudio(req, prompt, env = process.env) {
  if (!authorized(req, env) || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 2000) return false;
  admitted.set(req,{user:String(req.user.id),used:false});
  return true;
}
function isStudioImageAvailable(req, env = process.env) { return authorized(req, env); }
function hasDemoImage(req) { return !!req && admitted.has(req); }

// Fixed lifetime demo quota, shared by all authorized accounts.
// Atomic exclusive creation persists across container restarts.
async function claimSlot(dir = DIR, limit = LIMIT) {
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  for(let i=0;i<limit;i++){
    let fd;
    try{fd=await fs.open(path.join(dir,'slot-'+i),'wx',0o600);}
    catch(e){if(e.code==='EEXIST')continue;throw e;}
    await fd.close();return true;
  }
  return false;
}
async function generateDemoImage({req,prompt,env=process.env,signal,fetchImpl=fetch,reserve=claimSlot,chargeOp=(u,k,e)=>require('./unifiedCharge').chargeUnified(u,k,e)}){
  const state=admitted.get(req);
  if(!state||state.used||!authorized(req,env)||state.user!==String(req.user.id))throw Error('demo_not_authorized');
  if(typeof prompt!=='string'||!prompt.trim()||prompt.length>2000)throw Error('invalid_prompt');
  if(signal?.aborted)throw Error('demo_aborted');
  state.used=true;
  if(!await reserve())throw Error('demo_limit');
  const charge=await chargeOp(String(req.user.id),'demo_image',env);
  if(!charge.allowed)throw Error('demo_credits');
  const timeout=AbortSignal.timeout(100000);
  const res=await fetchImpl('https://openrouter.ai/api/v1/images',{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+env.HIGHLANDER_DEMO_IMAGE_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({model:MODEL,prompt,n:1}),
    signal:signal?AbortSignal.any([signal,timeout]):timeout
  });
  if(!res.ok){await res.body?.cancel().catch(()=>{});throw Error('demo_provider_'+res.status);}
  const reader=res.body?.getReader();
  if(!reader)throw Error('demo_missing_image');
  const chunks=[];let count=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;count+=value.byteLength;if(count>MAX_BASE64+65536)throw Error('demo_image_too_large');chunks.push(Buffer.from(value));}}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  const payload=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const data=payload.data?.[0]?.b64_json;
  if(typeof data!=='string'||data.length>MAX_BASE64||!(/^[A-Za-z0-9+/]+={0,2}$/).test(data))throw Error('demo_missing_image');
  return {data,model:MODEL,usage:payload.usage};
}
module.exports={isDemoImageRequest,admit,admitStudio,isStudioImageAvailable,hasDemoImage,claimSlot,generateDemoImage,MODEL,LIMIT};
