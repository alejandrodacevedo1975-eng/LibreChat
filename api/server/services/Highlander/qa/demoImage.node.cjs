const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {isDemoImageRequest,admit,claimSlot,generateDemoImage,MODEL}=require('../demoImage');
const id='1234567890abcdef12345678';
const env={HIGHLANDER_DEMO_IMAGE_ENABLED:'true',RAILWAY_VOLUME_MOUNT_PATH:'/data',HIGHLANDER_DEMO_IMAGE_KEY:'test-only',OPENROUTER_KEY:'chat-only',HIGHLANDER_DEMO_USER_IDS:id};
const request=()=>({user:{id},body:{conversationId:'new',spec:'highlander-fast',endpoint:'groq',text:'Créame una imagen de una joyería'}});
test('private explicit new chat only',()=>{
 const req=request();
 assert.equal(isDemoImageRequest(req,env),true);
 for(const b of [{text:'Explica cómo generar una imagen'},{conversationId:'other'},{files:[{}]},{isRegenerate:true},{ephemeralAgent:{web_search:true}}]) assert.equal(isDemoImageRequest({...req,body:{...req.body,...b}},env),false);
 assert.equal(isDemoImageRequest({...req,user:{id:'abcdefabcdefabcdefabcdef'}},env),false);
 assert.equal(isDemoImageRequest(req,{...env,HIGHLANDER_DEMO_IMAGE_ENABLED:'false'}),false);
 assert.equal(isDemoImageRequest(req,{...env,RAILWAY_VOLUME_MOUNT_PATH:''}),false);
});
test('atomic lifetime cap with concurrent attempts',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'demo-slots-'));
 try{const r=await Promise.all(Array.from({length:25},()=>claimSlot(dir,10)));assert.equal(r.filter(Boolean).length,10);assert.equal(await claimSlot(dir,10),false);}
 finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('one fixed-model call, private key, no automatic retries',async()=>{
 const req=request();assert.equal(admit(req,env),true);
 let calls=0;
 const result=await generateDemoImage({chargeOp:async()=>({allowed:true,charged:1}),req,prompt:'joyería',env,reserve:async()=>true,fetchImpl:async(url,opts)=>{
 calls++;assert.equal(url,'https://openrouter.ai/api/v1/images');assert.equal(opts.headers.Authorization,'Bearer test-only');assert.deepEqual(JSON.parse(opts.body),{model:MODEL,prompt:'joyería',n:1});return new Response(JSON.stringify({data:[{b64_json:'dGVzdA=='}]}));
 }});
 assert.equal(result.data,'dGVzdA==');assert.equal(calls,1);
 await assert.rejects(generateDemoImage({chargeOp:async()=>({allowed:true,charged:1}),req,prompt:'test',env,reserve:async()=>true,fetchImpl:async()=>{throw Error('must not call')}}),/demo_not_authorized/);
 const other=request();admit(other,env);
 await assert.rejects(generateDemoImage({chargeOp:async()=>({allowed:true,charged:1}),req:other,prompt:'test',env,reserve:async()=>false,fetchImpl:async()=>{throw Error('must not call')}}),/demo_limit/);
});
