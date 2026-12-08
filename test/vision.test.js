const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {createVision}=require('../lib/services/vision');
async function fixture(t,respond,checkFrameQuality=async()=>({usable:true}),getCaptureHealth=()=>true){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vision-fixture-'));const file=path.join(dir,'snapshot.jpg');fs.writeFileSync(file,Buffer.from([255,216,255,217]));
 let source={},ingested=0,rules=0,memories=0;let requests=0,time=100000;fs.utimesSync(file,time/1000,time/1000);const server=http.createServer((req,res)=>{requests++;let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{req.fixtureBody=body;respond(req,res)});});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const config={ai:{baseUrl:'http://127.0.0.1:'+server.address().port+'/v1/chat/completions',model:'fixture-vision',apiKey:'synthetic-secret'}};
 const vision=createVision({getCaptureHealth,checkFrameQuality,config,SNAPSHOT_PATH:file,now:()=>time,getSourceKey:()=>source,FaceIdentity:{lastRecognition:{matched:true,name:'fixture-private-identity',confidence:1},refreshRecognition(){throw Error('legacy identity must remain isolated')}},HomeState:{ingestVision(){ingested++}},MemoryEngine:{promptFragment(){throw Error('legacy unassigned memory must not enter model prompts')},recordObservation(){memories++}},AutomationEngine:{promptFragment:()=>'',updateMatches(){rules++}},TokenUsage:{recordFromResponse(){}},spawn(){throw Error('not needed')}});
 const events=[];vision.visionSseClients.add({write:data=>events.push(data)});
 t.after(async()=>{vision.stop();server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
 return {vision,config,file,events,requests:()=>requests,advance:ms=>time+=ms,dir,touch(){fs.utimesSync(file,time/1000,time/1000)},setSource(){source={}},ingested:()=>ingested,rules:()=>rules,memories:()=>memories};
}
test('missing model blocks automatic retries, redacts provider body and recovers after configuration change',async t=>{
 let ok=false;const f=await fixture(t,(req,res)=>{res.writeHead(ok?200:404,{'Content-Type':'application/json'});res.end(JSON.stringify(ok?{choices:[{message:{content:'{"scene":"fixture","occupied":false,"suggestions":[]}'}}]}:{error:{message:'synthetic-secret and private payload',code:'model_not_found'}}));});
 await assert.rejects(f.vision.analyzeSnapshot(),e=>e.code==='model_unavailable'&&!e.message.includes('synthetic-secret'));
 assert.equal(f.vision.shouldAnalyze(),false);assert.equal(f.vision.lastAnalysis.status.state,'blocked');
 await assert.rejects(f.vision.analyzeSnapshot());assert.equal(f.requests(),1);assert.ok(!JSON.stringify(f.events).includes('synthetic-secret'));
 ok=true;f.config.ai.model='fixture-available';assert.equal(f.vision.shouldAnalyze(),true);await f.vision.analyzeSnapshot();assert.equal(f.requests(),2);assert.equal(f.vision.lastAnalysis.status.state,'ready');
});
test('rate limits use bounded exponential retry windows without issuing requests during cooldown',async t=>{
 const f=await fixture(t,(req,res)=>{res.writeHead(429);res.end('{}');});
 await assert.rejects(f.vision.analyzeSnapshot());assert.equal(f.vision.lastAnalysis.status.retryAt,105000);
 assert.equal(f.vision.shouldAnalyze(),false);await assert.rejects(f.vision.analyzeSnapshot());assert.equal(f.requests(),1);
 f.advance(5000);assert.equal(f.vision.shouldAnalyze(),true);await assert.rejects(f.vision.analyzeSnapshot());assert.equal(f.vision.lastAnalysis.status.retryAt,115000);
});
test('missing snapshot has a distinct retryable status and does not contact the provider',async t=>{
 const f=await fixture(t,()=>{});fs.unlinkSync(f.file);await assert.rejects(f.vision.analyzeSnapshot(),e=>e.code==='snapshot_unavailable');assert.equal(f.requests(),0);assert.equal(f.vision.lastAnalysis.status.retryable,true);
});
const responseBody=JSON.stringify({choices:[{message:{content:'{"scene":"fixture","occupied":true,"suggestions":[]}'}}],usage:{prompt_tokens:10,completion_tokens:5}});
async function until(predicate){for(let i=0;i<500;i++){if(predicate())return;await new Promise(r=>setTimeout(r,2));}throw Error('fixture condition not reached');}
test('in-flight changes coalesce into exactly one fresh follow-up, duplicate manual requests share the run',async t=>{
 const responses=[];const f=await fixture(t,(req,res)=>responses.push(res));
 const first=f.vision.analyzeSnapshot('first-frame');await until(()=>responses.length===1);
 f.advance(1000);f.touch();const joined=f.vision.analyzeSnapshot('scene-change');
 f.advance(1000);f.touch();f.vision.analyzeSnapshot('scene-change');f.vision.analyzeSnapshot('manual');
 assert.equal(f.vision.lastAnalysis.performance.queued,true);
 responses[0].end(responseBody);await Promise.all([first,joined]);await until(()=>responses.length===2);
 responses[1].end(responseBody);await until(()=>!f.vision.busy);
 assert.equal(f.requests(),2);assert.equal(f.vision.lastAnalysis.performance.completed,2);
 assert.equal(f.vision.lastAnalysis.frameTimestamp,102000);assert.equal(f.ingested(),2);assert.equal(f.rules(),2);
});
test('late results cannot refresh old evidence or fire rules; stale input never reaches the provider',async t=>{
 const responses=[];const f=await fixture(t,(req,res)=>responses.push(res));
 const pending=f.vision.analyzeSnapshot();await until(()=>responses.length===1);f.advance(61000);responses[0].end(responseBody);
 const result=await pending;assert.equal(result.discarded,true);assert.equal(f.ingested(),0);assert.equal(f.rules(),0);
 await assert.rejects(f.vision.analyzeSnapshot(),e=>e.code==='stale_frame');assert.equal(f.requests(),1);
});
test('camera replacement and stopping discard old work and cancel queued follow-up',async t=>{
 const responses=[];const f=await fixture(t,(req,res)=>responses.push(res));
 const pending=f.vision.analyzeSnapshot();await until(()=>responses.length===1);f.setSource();responses[0].end(responseBody);
 assert.equal((await pending).discarded,true);assert.equal(f.ingested(),0);
 f.advance(1000);f.touch();const active=f.vision.analyzeSnapshot();await until(()=>responses.length===2);
 f.advance(1000);f.touch();f.vision.analyzeSnapshot('scene-change');f.vision.stop();await active;
 await new Promise(r=>setTimeout(r,10));assert.equal(f.requests(),2);assert.equal(f.ingested(),0);
});
test('malformed model output cannot become successful household evidence or trigger automation',async t=>{
 const f=await fixture(t,(req,res)=>res.end(JSON.stringify({choices:[{message:{content:'fixture non-structured answer'}}]})));
 await assert.rejects(f.vision.analyzeSnapshot(),e=>e.code==='invalid_response');
 assert.equal(f.ingested(),0);assert.equal(f.rules(),0);assert.equal(f.vision.lastAnalysis.timestamp,0);
});

test('unusable frames never reach models, household state, memory or rules; next healthy frame recovers',async t=>{
 let usable=false;const f=await fixture(t,(req,res)=>res.end(responseBody),async()=>({usable}));
 await assert.rejects(f.vision.analyzeSnapshot(),e=>e.code==='bad_frame');
 assert.equal(f.requests(),0);assert.equal(f.ingested(),0);assert.equal(f.rules(),0);assert.equal(f.memories(),0);
 assert.equal(f.vision.lastAnalysis.timestamp,0);assert.equal(f.vision.lastAnalysis.status.retryable,true);
 usable=true;f.advance(5000);f.touch();await f.vision.analyzeSnapshot();assert.equal(f.requests(),1);assert.equal(f.ingested(),1);
});

test('model-reported damaged imagery is discarded before household evidence or rules',async t=>{
 const f=await fixture(t,(req,res)=>res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({scene:'fixture',image_quality:{usable:false},matched_rules:['fixture-rule']})}}]})));
 await assert.rejects(f.vision.analyzeSnapshot(),e=>e.code==='bad_frame');assert.equal(f.ingested(),0);assert.equal(f.rules(),0);assert.equal(f.vision.lastAnalysis.timestamp,0);
});

test('source failure during a model request discards its response before any side effects',async t=>{
 let healthy=true;const responses=[];const f=await fixture(t,(req,res)=>responses.push(res),async()=>({usable:true}),()=>healthy);
 const pending=f.vision.analyzeSnapshot();await until(()=>responses.length===1);healthy=false;responses[0].end(responseBody);
 await assert.rejects(pending,e=>e.code==='bad_frame');assert.equal(f.ingested(),0);assert.equal(f.rules(),0);assert.equal(f.memories(),0);
 f.advance(5000);f.touch();await assert.rejects(f.vision.analyzeSnapshot(),e=>e.code==='bad_frame');assert.equal(f.requests(),1);
});

test('slow capture is distinct from damaged imagery and a new frame bypasses only source cooldown',async t=>{
 let health={healthy:false,running:true,stopping:false,frameAgeMs:9000,lastCorruptFrameAt:null};
 const f=await fixture(t,(req,res)=>res.end(responseBody),async()=>({usable:true}),()=>health);
 await assert.rejects(f.vision.analyzeSnapshot(),e=>e.code==='source_stalled');
 assert.equal(f.requests(),0);assert.equal(f.ingested(),0);assert.equal(f.vision.shouldAnalyze(),false);
 f.advance(1000);f.touch();health={...health,healthy:true,frameAgeMs:0};
 assert.equal(f.vision.shouldAnalyze(),true);await f.vision.analyzeSnapshot();assert.equal(f.requests(),1);assert.equal(f.ingested(),1);
});

test('source stalling during a request rejects otherwise clear model output without claiming damaged imagery',async t=>{
 let health={healthy:true,running:true,frameAgeMs:0};const responses=[];
 const f=await fixture(t,(req,res)=>responses.push(res),async()=>({usable:true}),()=>health);
 const pending=f.vision.analyzeSnapshot();await until(()=>responses.length===1);
 health={healthy:false,running:true,stopping:false,frameAgeMs:9000,lastCorruptFrameAt:null};responses[0].end(responseBody);
 await assert.rejects(pending,e=>e.code==='source_stalled');assert.equal(f.ingested(),0);assert.equal(f.rules(),0);assert.equal(f.memories(),0);
});

test('recent decode corruption remains blocked even when the preview reports healthy',async t=>{
 const f=await fixture(t,(req,res)=>res.end(responseBody),async()=>({usable:true}),()=>({healthy:true,running:true,frameAgeMs:0,lastCorruptFrameAt:99000}));
 await assert.rejects(f.vision.analyzeSnapshot(),e=>e.code==='bad_frame');assert.equal(f.requests(),0);assert.equal(f.ingested(),0);
});

test('legacy face matches never enter cloud prompts or refresh automatically',async t=>{
 let body='';const f=await fixture(t,(req,res)=>{body=req.fixtureBody;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({scene:'fixture',occupied:false,suggestions:[]})}}]}))});
 await f.vision.analyzeSnapshot();assert.ok(body);assert.equal(body.includes('fixture-private-identity'),false);
});


test('successful vision updates HomeState without a duplicate legacy observation write',async t=>{
 const f=await fixture(t,(req,res)=>res.end(responseBody));
 await f.vision.analyzeSnapshot();
 assert.equal(f.ingested(),1);assert.equal(f.memories(),0);assert.equal(f.rules(),1);
});
