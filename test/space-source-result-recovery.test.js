const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {SourceTask}=require('../space-management');
const {SpaceRegistry}=require('../lib/spatial-intelligence');
const {createSpaceSourceRoutes}=require('../lib/routes/space-sources');
const {writeJsonAtomic}=require('../lib/atomic-json');

// Exercise the production response decoder, including response.json() failures.
// SourceTask's injected request is backed by the real route and real writer.
function productionRequest(fetch){
 const source=fs.readFileSync(path.join(__dirname,'../space-management.js'),'utf8');
 const start=source.indexOf('  async function request(url, body) {');
 const end=source.indexOf('\n  const task = new SourceTask(request);',start);
 assert.ok(start>=0&&end>start,'production request function boundaries must exist');
 return vm.runInNewContext(source.slice(start,end)+'\nrequest',{fetch,location:{href:''},Error,JSON});
}
function fixture(t,{projectionFailure=false}={}){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-source-recovery-')),configPath=path.join(dataDir,'config.json');
 t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
 const config={rooms:[{id:'canonical-a',name:'Synthetic room A'},{id:'canonical-b',name:'Synthetic room B'}],spaceRegistry:{bindings:{},environmentSources:{}},unrelated:{retained:'synthetic-value'}};
 writeJsonAtomic(configPath,config);
 const registry=new SpaceRegistry({rooms:config.rooms,...config.spaceRegistry});registry.syncHaRegistry({areas:[{area_id:'source-a',name:'Synthetic source A'},{area_id:'source-b',name:'Synthetic source B'},{area_id:'source-window',name:'Synthetic source window'}],devices:[],entities:[{entity_id:'light.synthetic_a',area_id:'source-a'},{entity_id:'light.synthetic_b',area_id:'source-b'}]});
 const actor={id:'synthetic-admin',role:'admin'},revocations=[],notifications=[],requests=[];
 const route=createSpaceSourceRoutes({config,configPath,registry,accounts:{session:()=>actor},invalidateGrants:impact=>revocations.push(impact),onChanged:change=>{notifications.push(change);if(projectionFailure)throw Error('Synthetic projection IO failure')}})[0];
 let lostResponse=null,writes=0;
 const rename=fs.renameSync;t.mock.method(fs,'renameSync',(from,to)=>{if(to===configPath)writes++;return rename(from,to)});
 async function fetch(url,options={}){
  const method=options.method||'GET',rawInput=options.body||'';requests.push({url,method,body:rawInput?JSON.parse(rawInput):null});
  if(method==='POST'&&url==='/api/spaces/sources'&&lostResponse==='not-delivered'){lostResponse=null;throw TypeError('Synthetic request outcome unknown before delivery')}
  let status,raw;
  const req={method,account:actor,async *[Symbol.asyncIterator](){if(rawInput)yield Buffer.from(rawInput)}};
  await route.handle(req,{writeHead:code=>status=code,end:value=>raw=value},new URL(url,'http://synthetic.invalid'));
  if(method==='POST'&&url==='/api/spaces/sources'&&status===200&&lostResponse){
   const loss=lostResponse;lostResponse=null;
   if(loss==='network')throw TypeError('Synthetic response lost after durable commit');
   if(loss==='truncated-json')return new Response(raw.slice(0,Math.max(1,raw.length-5)),{status:200,headers:{'Content-Type':'application/json'}});
  }
  return new Response(raw,{status,headers:{'Content-Type':'application/json'}});
 }
 const request=productionRequest(fetch);
 return {config,registry,revocations,notifications,requests,request,newTask:()=>new SourceTask(request),loseNext:type=>lostResponse=type,writeCount:()=>writes,disk:()=>JSON.parse(fs.readFileSync(configPath,'utf8'))};
}
async function ready(task,spaceId='canonical-a',areaIds=['source-a','source-window']){await task.load();task.open(spaceId);task.choose(areaIds);return task.inspect()}
for(const loss of ['network','truncated-json'])test(`${loss}: a committed response loss requires reload and completes from a matching durable result without another POST`,async t=>{
 const f=fixture(t),task=f.newTask();await ready(task);const draft=structuredClone(task.draft);f.loseNext(loss);
 await assert.rejects(task.save(),error=>!error.status);assert.equal(task.uncertain,true);assert.equal(task.preview,null);assert.deepEqual(task.draft,draft);assert.equal(f.writeCount(),1);assert.equal(f.disk().spaceRegistry.revision,1);assert.equal(f.revocations.length,1);
 const beforeBlocked=f.requests.length;
 assert.throws(()=>task.choose(['source-a']),/结果尚未确认/);assert.throws(()=>task.open('canonical-b'),/结果尚未确认/);assert.throws(()=>task.openFamilyScope(),/结果尚未确认/);await assert.rejects(task.inspect(),/结果尚未确认/);await assert.rejects(task.save(),/预览并核对/);assert.equal(f.requests.length,beforeBlocked,'uncertain state must stop blind retries before transport');
 const beforeReload=f.requests.length;assert.deepEqual(await task.reload(),{matched:true});assert.equal(task.recovered,true);assert.equal(task.uncertain,false);assert.equal(task.needsReload,false);assert.deepEqual(task.draft.areaIds,draft.areaIds);assert.equal(task.draft.spaceId,draft.spaceId);assert.equal(Object.hasOwn(task.draft,'managedAreas'),false);assert.equal(task.draft.revision,1);
 assert.equal(f.requests.length,beforeReload+1);assert.equal(f.requests.at(-1).method,'GET');await assert.rejects(task.inspect(),/核对一致/);await assert.rejects(task.save(),/预览并核对/);assert.equal(f.writeCount(),1);assert.equal(f.revocations.length,1);assert.equal(f.notifications.length,1);
});
test('two clients at one revision cannot overwrite a winner, and reloading preserves a conflicting selection for explicit correction',async t=>{
 const f=fixture(t),a=f.newTask(),b=f.newTask();await ready(a);await ready(b,'canonical-b',['source-a']);await a.save();
 await assert.rejects(b.save(),error=>error.status===409);assert.equal(b.needsReload,true);assert.equal(b.uncertain,false);assert.deepEqual(b.draft.areaIds,['source-a']);assert.equal(f.writeCount(),1);assert.equal(f.revocations.length,1);
 const beforeReload=f.requests.length;await assert.rejects(b.inspect(),error=>error.status===409);assert.equal(f.requests.length,beforeReload);
 await b.reload();assert.equal(b.draft.revision,1);assert.deepEqual(b.draft.areaIds,['source-a']);assert.equal(b.view.sourceAreas.find(area=>area.id==='source-a').spaceId,'canonical-a');
 const beforeConflict=f.requests.length;await assert.rejects(b.inspect(),/归属已变化/);assert.equal(f.requests.length,beforeConflict,'conflict must remain visible instead of silently dropping or stealing the selection');
 await assert.rejects(f.request('/api/spaces/sources/preview',{spaceId:'canonical-b',areaIds:['source-a'],revision:1}),error=>error.status===409);assert.equal(f.writeCount(),1);
 b.choose(['source-b']);await b.inspect();const saved=await b.save();assert.equal(saved.revision,2);assert.equal(f.disk().spaceRegistry.areaBindings['source-a'],'canonical-a');assert.equal(f.disk().spaceRegistry.areaBindings['source-b'],'canonical-b');assert.equal(f.writeCount(),2);assert.equal(f.revocations.length,2);
});
test('a postcommit projection error is reported as saved and never becomes a retryable failed persistence result',async t=>{
 const f=fixture(t,{projectionFailure:true}),task=f.newTask();await ready(task);const result=await task.save();assert.equal(result.saved,true);assert.equal(result.projectionRefreshFailed,true);assert.equal(result.revision,1);assert.equal(task.view.projectionRefreshFailed,true);assert.equal(task.uncertain,false);assert.equal(task.preview,null);assert.equal(f.writeCount(),1);assert.equal(f.revocations.length,1);assert.equal(f.disk().spaceRegistry.revision,1);assert.equal(f.registry.managedAreas,false);
 await assert.rejects(task.save(),/预览并核对/);assert.equal(f.writeCount(),1);
});
test('a failed explicit reload preserves the uncertain draft and cannot unlock a blind save',async t=>{
 const f=fixture(t);let rejectReload=false;
 const task=new SourceTask((url,body)=>{if(rejectReload&&!body&&url==='/api/spaces/sources')throw TypeError('Synthetic reload failure');return f.request(url,body)});await ready(task);f.loseNext('network');await assert.rejects(task.save());const draft=structuredClone(task.draft);rejectReload=true;
 await assert.rejects(task.reload(),/Synthetic reload/);assert.equal(task.uncertain,true);assert.deepEqual(task.draft,draft);await assert.rejects(task.save(),/预览并核对/);assert.equal(f.writeCount(),1);assert.equal(f.revocations.length,1);
});
test('an unknown result that did not reach the writer still requires reload and explicit preview before its first commit',async t=>{
 const f=fixture(t),task=f.newTask();await ready(task);const draft=structuredClone(task.draft);f.loseNext('not-delivered');await assert.rejects(task.save(),error=>!error.status);assert.equal(task.uncertain,true);assert.equal(f.writeCount(),0);assert.equal(f.revocations.length,0);
 assert.deepEqual(await task.reload(),{matched:false});assert.equal(task.recovered,false);assert.deepEqual(task.draft.areaIds,draft.areaIds);assert.equal(task.draft.revision,0);const preview=await task.inspect();assert.equal(preview.proposal.noChange,false);assert.equal(preview.proposal.requiresReauthorization,true);assert.equal(f.writeCount(),0);const result=await task.save();assert.equal(result.saved,true);assert.equal(result.revision,1);assert.equal(f.writeCount(),1);assert.equal(f.revocations.length,1);
});

for(const loss of ['network','truncated-json','not-delivered'])test(`global scope ${loss}: reload compares global intent and never converts it into a room operation`,async t=>{
 const f=fixture(t),task=f.newTask();await task.load();task.openFamilyScope();task.chooseScope(true);await task.inspect();assert.deepEqual(task.draft,{operation:'familyScope',managedAreas:true,revision:0});f.loseNext(loss);await assert.rejects(task.save(),error=>!error.status);assert.equal(task.uncertain,true);assert.throws(()=>task.open('canonical-a'),/结果尚未确认/);
 const committed=loss!=='not-delivered';assert.equal(f.writeCount(),committed?1:0);assert.deepEqual(await task.reload(),{matched:committed});assert.equal(task.mode,'familyScope');assert.equal(Object.hasOwn(task.draft,'spaceId'),false);assert.equal(Object.hasOwn(task.draft,'areaIds'),false);assert.equal(task.draft.managedAreas,true);
 if(committed){assert.equal(task.recovered,true);await assert.rejects(task.save(),/预览并核对/)}else{assert.equal(task.recovered,false);await task.inspect();const saved=await task.save();assert.equal(saved.saved,true)}
 assert.equal(f.writeCount(),1);assert.equal(f.revocations.length,1);assert.equal(f.disk().spaceRegistry.managedAreas,true);assert.equal(f.disk().spaceRegistry.revision,1);
});
