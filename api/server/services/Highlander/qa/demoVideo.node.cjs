const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {admit,isDemoVideoRequest,submitDemoVideo,getDemoVideo,MODEL}=require('../demoVideo');
const id='1234567890abcdef12345678',other='abcdefabcdefabcdefabcdef';
const env={HIGHLANDER_DEMO_VIDEO_ENABLED:'true',RAILWAY_VOLUME_MOUNT_PATH:'/data',HIGHLANDER_DEMO_IMAGE_KEY:'test',OPENROUTER_KEY:'test-chat',HIGHLANDER_DEMO_USER_IDS:id+','+other};
function req(user=id,tenant='t'){return {user:{id:user,tenantId:tenant},body:{conversationId:'new',spec:'highlander-fast',text:'Créame un video corto de una joya'}};}
test('explicit private video only',()=>{
 assert.equal(isDemoVideoRequest(req(),env),true);
 assert.equal(isDemoVideoRequest(req(),{...env,HIGHLANDER_DEMO_VIDEO_ENABLED:'false'}),false);
 const r=req();r.body.text='Dame un prompt de video';assert.equal(isDemoVideoRequest(r,env),false);
 r.body.text='Crea un video';r.body.files=[{}];assert.equal(isDemoVideoRequest(r,env),false);
});
test('fixed budget, owner scoped persistent job, no second creation and safe content',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'video-demo-'));
 try{
 const r=req();admit(r,env);
 let posts=0,reads=0,complete=false;
 const mp4=Buffer.from([0,0,0,12,102,116,121,112,105,115,111,109]);
 const mock=async(url,opts)=>{
 assert.equal(opts.redirect,'error');
 assert.equal(opts.headers.Authorization,'Bearer test');
 if(opts.method==='POST'){
 posts++;assert.equal(url,'https://openrouter.ai/api/v1/videos');
 assert.deepEqual(JSON.parse(opts.body),{model:MODEL,prompt:'joya',duration:5,resolution:'480p',aspect_ratio:'16:9',generate_audio:false});
 return new Response(JSON.stringify({id:'job-123',status:'pending',polling_url:'https://invalid.example/'}));
 }
 reads++;if(url.endsWith('/content?index=0'))return new Response(mp4);
 assert.equal(url,'https://openrouter.ai/api/v1/videos/job-123');
 return new Response(JSON.stringify({id:'job-123',status:complete?'completed':'pending',unsigned_urls:['https://invalid.example/']}));
 };
 const job=await submitDemoVideo({chargeOp:async()=>({allowed:true,charged:1}),req:r,prompt:'joya',env,dir,fetchImpl:mock});
 assert.equal(posts,1);
 await assert.rejects(submitDemoVideo({chargeOp:async()=>({allowed:true,charged:1}),req:r,prompt:'joya',env,dir,fetchImpl:mock}),/demo_not_authorized/);
 assert.equal((await getDemoVideo({req:req(other),id:job.id,env,dir,fetchImpl:mock})).status,'not_found');
 assert.equal((await getDemoVideo({req:req(id,'other'),id:job.id,env,dir,fetchImpl:mock})).status,'not_found');
 assert.equal(reads,0);
 assert.equal((await getDemoVideo({req:req(),id:job.id,env,dir,fetchImpl:mock})).status,'pending');
 complete=true;assert.deepEqual((await getDemoVideo({req:req(),id:job.id,env,dir,fetchImpl:mock})).data,mp4);
 assert.equal(reads,3);assert.deepEqual((await getDemoVideo({req:req(),id:job.id,env,dir,fetchImpl:mock})).data,mp4);
 assert.equal(reads,3);
 for(let i=0;i<2;i++){const x=req();admit(x,env);await submitDemoVideo({chargeOp:async()=>({allowed:true,charged:1}),req:x,prompt:'joya',env,dir,fetchImpl:mock});}
 const x=req();admit(x,env);await assert.rejects(submitDemoVideo({chargeOp:async()=>({allowed:true,charged:1}),req:x,prompt:'joya',env,dir,fetchImpl:mock}),/demo_limit/);assert.equal(posts,3);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
