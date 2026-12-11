const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { claimSlot } = require('./demoImage');
const MODEL = 'x-ai/grok-imagine-video-1.5-lite';
const BASE = 'https://openrouter.ai/api/v1/videos';
const DIR = '/data/highlander-demo-budget/videos-v1';
const LIMIT = 3;
const MAX_BYTES = 20 * 1024 * 1024;
const admitted = new WeakMap();
const validId = id => typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id);
const validJob = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(id);
function identity(req) { return { user: String(req?.user?.id ?? ''), tenant: String(req?.user?.tenantId ?? '') }; }
function authorized(req,env) {
 const {user}=identity(req);
 return env.HIGHLANDER_DEMO_VIDEO_ENABLED==='true' && env.RAILWAY_VOLUME_MOUNT_PATH==='/data' &&
 !!env.HIGHLANDER_DEMO_IMAGE_KEY?.trim() && !!env.OPENROUTER_KEY?.trim() &&
 /^[a-f0-9]{24}$/i.test(user) && (env.HIGHLANDER_DEMO_USER_IDS??'').split(',').map(v=>v.trim()).includes(user);
}
function isDemoVideoRequest(req,env=process.env){
 if(!authorized(req,env))return false;
 const b=req.body;
 if(!b||![null,undefined,'new'].includes(b.conversationId)||!['highlander-fast','highlander-general'].includes(b.spec)||
 b.isRegenerate||b.isContinued||b.isEdited||b.isTemporary||b.editedContent!=null||b.addedConvo!=null||
 b.overrideParentMessageId!=null||b.overrideConvoId!=null||b.overrideUserMessageId!=null||
 (b.files!=null&&(!Array.isArray(b.files)||b.files.length))||
 b.ephemeralAgent?.execute_code||b.ephemeralAgent?.file_search||b.ephemeralAgent?.web_search||b.ephemeralAgent?.skills||b.ephemeralAgent?.artifacts||b.ephemeralAgent?.mcp?.length)return false;
 const t=String(b.text??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
 return t.length<=2000&&/^(?:(?:por favor[, ]+)?(?:crea(?:me)?|genera(?:me)?|haz(?:me)?|create|generate)\s+(?:(?:un|a|the)\s+)?video\b)/u.test(t);
}
function admit(req,env=process.env){if(!isDemoVideoRequest(req,env))return false;admitted.set(req,{...identity(req),used:false});return true;}
// HIGHLANDER STUDIO entry: same authorization and lifetime cap; no audio, 5 s, one call per admission.
function admitStudio(req,prompt,env=process.env){if(!authorized(req,env)||typeof prompt!=='string'||!prompt.trim()||prompt.length>2000)return false;admitted.set(req,{...identity(req),used:false});return true;}
function isStudioVideoAvailable(req,env=process.env){return authorized(req,env);}
function hasDemoVideo(req){return !!req&&admitted.has(req);}
function headers(env){return {Authorization:'Bearer '+env.HIGHLANDER_DEMO_IMAGE_KEY,'Content-Type':'application/json'};}
async function bounded(res,max){
 const reader=res.body?.getReader();if(!reader)throw Error('demo_missing_body');
 const chunks=[];let bytes=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>max)throw Error('demo_oversize');chunks.push(Buffer.from(value));}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 return Buffer.concat(chunks);
}
async function jsonRequest(url,opts,fetchImpl){
 const res=await fetchImpl(url,{...opts,redirect:'error',signal:AbortSignal.timeout(30000)});
 if(!res.ok){await res.body?.cancel().catch(()=>{});throw Error('demo_provider_'+res.status);}
 return JSON.parse((await bounded(res,65536)).toString('utf8'));
}
async function submitDemoVideo({req,prompt,env=process.env,signal,fetchImpl=fetch,dir=DIR,reserve=()=>claimSlot(dir,LIMIT),chargeOp=(u,k,e)=>require('./unifiedCharge').chargeUnified(u,k,e)}){
 const state=admitted.get(req),who=identity(req);
 if(!state||state.used||!authorized(req,env)||state.user!==who.user||state.tenant!==who.tenant)throw Error('demo_not_authorized');
 if(typeof prompt!=='string'||!prompt.trim()||prompt.length>2000||signal?.aborted)throw Error('demo_invalid_prompt');
 state.used=true;
 if(!await reserve())throw Error('demo_limit');
 const charge=await chargeOp(String(req.user.id),'demo_video',env);
 if(!charge.allowed)throw Error('demo_credits');
 await fs.mkdir(dir,{recursive:true,mode:0o700});
 const id=randomUUID();
 // Write intent before the charged request. Unknown outcomes never resubmit.
 const file=path.join(dir,id+'.json');
 await fs.writeFile(file,JSON.stringify({...who,job:null}),{mode:0o600,flag:'wx'});
 const response=await jsonRequest(BASE,{method:'POST',headers:headers(env),body:JSON.stringify({model:MODEL,prompt,duration:5,resolution:'480p',aspect_ratio:'16:9',generate_audio:false})},fetchImpl);
 if(!validJob(response.id))throw Error('demo_invalid_job');
 const temp=file+'.tmp';
 await fs.writeFile(temp,JSON.stringify({...who,job:response.id}),{mode:0o600,flag:'wx'});
 await fs.rename(temp,file);
 return {id,href:'/api/agents/demo-video/'+id};
}
async function ownedJob(req,id,env,dir){
 if(!authorized(req,env)||!validId(id))return null;
 try{
 const record=JSON.parse(await fs.readFile(path.join(dir,id+'.json'),'utf8'));
 const who=identity(req);
 return record.user===who.user&&record.tenant===who.tenant&&validJob(record.job)?record:null;
 }catch{return null;}
}
// GET-only recovery. No provider creation or automatic retry from status requests.
async function getDemoVideo({req,id,env=process.env,dir=DIR,fetchImpl=fetch}){
 const record=await ownedJob(req,id,env,dir);
 if(!record)return {status:'not_found'};
 const local=path.join(dir,id+'.mp4');
 try{
 const data=await fs.readFile(local);
 if(data.length<=MAX_BYTES&&data.length>=12&&data.subarray(4,8).toString()==='ftyp')return {status:'completed',data};
 }catch(e){if(e.code!=='ENOENT')throw e;}
 const jobUrl=BASE+'/'+encodeURIComponent(record.job);
 const result=await jsonRequest(jobUrl,{method:'GET',headers:headers(env)},fetchImpl);
 if(result.id!==record.job)throw Error('demo_job_mismatch');
 if(['pending','in_progress','failed','cancelled','expired'].includes(result.status))return {status:result.status};
 if(result.status!=='completed')throw Error('demo_unknown_status');
 // Construct URL locally; never forward credentials to a provider-returned URL.
 const response=await fetchImpl(jobUrl+'/content?index=0',{method:'GET',headers:headers(env),redirect:'error',signal:AbortSignal.timeout(90000)});
 if(!response.ok){await response.body?.cancel().catch(()=>{});throw Error('demo_content_'+response.status);}
 const data=await bounded(response,MAX_BYTES);
 if(data.length<12||data.subarray(4,8).toString()!=='ftyp')throw Error('demo_invalid_mp4');
 const temp=local+'.'+randomUUID()+'.tmp';
 try{await fs.writeFile(temp,data,{mode:0o600,flag:'wx'});await fs.rename(temp,local);}
 finally{await fs.unlink(temp).catch(()=>{});}
 return {status:'completed',data};
}
module.exports={MODEL,LIMIT,isDemoVideoRequest,admit,admitStudio,isStudioVideoAvailable,hasDemoVideo,submitDemoVideo,getDemoVideo};
