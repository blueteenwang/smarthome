const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
// Load the real imported policy into this CommonJS VM fixture.
const roomPresence=vm.runInNewContext(fs.readFileSync(require.resolve('../home3d/spatial-presence.mjs'),'utf8').replace(/\bexport /g,'')+'\nroomPresence;',{Date});

function viewFixture(api){
 const elements=new Map(),timers=[];
 const element=()=>({open:false,hidden:false,children:[],dataset:{},textContent:'',replaceChildren(){this.children=[]},append(node){this.children.push(node)}});
 const document={hidden:false,createElement:element};
 const context=vm.createContext({document,roomPresence,AbortController,Date,JSON,Number,setTimeout:callback=>{timers.push(callback);return timers.length},clearTimeout(){}});
 const source=fs.readFileSync(require.resolve('../home3d/household-context.mjs'),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace(/\bexport /g,'');
 vm.runInContext(source+'\nglobalThis.View=HouseholdContextView;',context);
 const view=Object.create(context.View.prototype),rooms=[{id:'room-a',spaceId:'space-a'},{id:'room-b',spaceId:'space-b'}];
 Object.assign(view,{active:true,roomId:'room-a',sequence:0,host:{hidden:false},checkedAt:Date.now(),app:{edit:false,dirty:false,layout:{rooms},saved:{rooms:structuredClone(rooms)},api},q:key=>{if(!elements.has(key))elements.set(key,element());return elements.get(key)}});
 return {view,document,timers,details:view.q('[data-hc-basis]')};
}
function packet(roomId='room-a',spaceId='space-a') {return {schemaVersion:1,mode:'observe',executable:false,scope:{roomId,spaceId},contextId:'synthetic-context',generatedAt:Date.now(),expiresAt:Date.now()+60000,readiness:{status:'incomplete',gaps:[{code:'identity_unknown',label:'身份待确认'}]},summary:{headline:'演示依据',lines:['演示本地状态']}};}

test('Harness room explanation is lazy, never fetches while collapsed, editing or unsaved',async()=>{
 let calls=0;const {view,details}=viewFixture(async()=>{calls++;return packet()});
 await view.loadBasis();assert.equal(calls,0);
 details.open=true;view.app.edit=true;await view.loadBasis();assert.equal(calls,0);
 view.app.edit=false;view.app.dirty=true;await view.loadBasis();assert.equal(calls,0);
 view.app.dirty=false;await view.loadBasis();assert.equal(calls,1);assert.equal(view.basis.executable,false);assert.equal(view.basis.summary.headline,'演示依据');
});

test('Harness UI discards a late result after changing rooms or closing the explanation',async()=>{
 for(const changed of ['room','closed']){
  let release;const {view,details}=viewFixture(()=>new Promise(resolve=>release=resolve));details.open=true;
  const pending=view.loadBasis();if(changed==='room')view.roomId='room-b';else {details.open=false;view.resetBasis();}
  release(packet());await pending;assert.equal(view.basis,null);assert.equal(view.basisLoading,false);
 }
});

test('Harness UI rejects executable, expired, future or wrong-scope responses rather than presenting stale authority',async()=>{
 const variants=[{executable:true},{mode:'auto'},{schemaVersion:2},{scope:{roomId:'room-b',spaceId:'space-b'}},{expiresAt:Date.now()-1},{generatedAt:Date.now()+100000}];
 for(const variant of variants){const {view,details}=viewFixture(async()=>({...packet(),...variant}));details.open=true;await view.loadBasis();assert.equal(view.basis,null);assert.equal(view.basisError,true);}
});

test('Harness invalidation keeps only an explicitly historical snapshot with retry and no automatic private reread',async()=>{
 let calls=0;const {view,details}=viewFixture(async()=>{calls++;return packet()});details.open=true;await view.loadBasis();const original=view.basis;assert.ok(original);
 view.invalidate();assert.equal(view.basis,original);assert.equal(view.basisHistorical,true);assert.equal(calls,1);assert.equal(view.q('[data-hc-basis-retry]').hidden,false);
 const stamp=view.q('[data-hc-basis-snapshot]');assert.equal(stamp.hidden,false);assert.match(stamp.textContent,/上次读取/);assert.match(stamp.textContent,/待重新核对/);
 view.fail();assert.equal(view.basis,null);assert.equal(calls,1);
});

const {compileHouseholdAgentContext,MAX_BYTES,MAX_AGE_MS}=require('../lib/household-agent-context');
const {createHouseholdAgentContext}=require('../lib/services/household-agent-context');
function evidence(){const now=1800000000000,user={id:'synthetic-admin',memberId:'synthetic-member',role:'admin'};
 const layout={revision:3,rooms:[{id:'room-a',spaceId:'space-a',points:[{x:0,z:0},{x:4,z:0},{x:4,z:3},{x:0,z:3}],height:2.7,decor:{items:[]}},{id:'room-b',spaceId:'space-b',points:[{x:0,z:0},{x:2,z:0},{x:2,z:2}]}]};
 const room={id:'room-a',name:'演示空间',spaceId:'space-a',occupancy:{value:'occupied',kind:'fact',freshness:'fresh',confidence:1,observedAt:now,reason:'observed'},devices:[{entityId:'light.synthetic_a',name:'演示灯',domain:'light',roomId:'room-a',available:true,freshness:'fresh',state:'on',observedAt:now,attributes:{brightness:100,rawCredential:'synthetic-unexpected-value'}}],environment:{},activities:[],recentChanges:[{id:'synthetic-change',roomId:'room-a',type:'device.state.changed',receivedAt:now,occurredAt:now,label:'演示灯变化',raw:{credential:'synthetic-unexpected-value'}}]};
 const context={revision:'synthetic-context',generatedAt:now,connection:{state:'online',transport:'events'},rooms:[room,{id:'room-b',spaceId:'space-b',name:'synthetic-other-room-private',devices:[{entityId:'light.synthetic_b',name:'synthetic-other-room-private'}]}],rawConfig:{credential:'synthetic-unexpected-value'}};
 const identity={spaces:[{spaceId:'space-a',memberId:user.memberId,status:'confirmed',expiresAt:now+15000,sources:['manual']}]};
 const memory={kind:'preference',status:'active',predicate:'preference.approved',scopeId:user.memberId,value:45,updatedAt:now-1000,metadata:{context:{spaceId:'space-a',scene:'evening-lighting',attribute:'brightness',timeWindow:'evening'},raw:'synthetic-unexpected-value'}};
 return {now,user,layout,context,identity,memories:[memory],system:{perceptionEnabled:false}};
}
function freeze(value){if(value&&typeof value==='object'){Object.freeze(value);Object.values(value).forEach(freeze)}return value;}
test('Harness compiler scopes before serialization and removes raw fields without mutating its evidence',()=>{
 const input=freeze(evidence()),first=compileHouseholdAgentContext({...input,roomId:'room-a'}),second=compileHouseholdAgentContext({...input,roomId:'room-a'}),encoded=JSON.stringify(first);
 assert.equal(first.executable,false);assert.equal(first.mode,'observe');assert.equal(first.memory.items[0].value,45);assert.deepEqual(first,second);
 assert.equal(encoded.includes('synthetic-other-room-private'),false);assert.equal(encoded.includes('synthetic-unexpected-value'),false);assert.equal(encoded.includes('rawCredential'),false);assert.equal(first.history.length,1);
 assert.throws(()=>compileHouseholdAgentContext({...input,roomId:'missing'}));
});

test('Harness context has an honest UTF-8 byte budget with explicit deterministic omissions',()=>{
 const input=evidence(),room=input.context.rooms[0];room.devices=Array.from({length:200},(_,i)=>({...room.devices[0],entityId:'light.synthetic_'+i,name:'演示长名称'.repeat(100)}));
 room.recentChanges=Array.from({length:150},(_,i)=>({...room.recentChanges[0],id:'synthetic-change-'+i,label:'演示变化'.repeat(100)}));
 const packet=compileHouseholdAgentContext({...input,roomId:'room-a'}),bytes=Buffer.byteLength(JSON.stringify(packet));
 assert.ok(bytes<=MAX_BYTES);assert.equal(packet.budget.bytes,bytes);assert.equal(packet.budget.maxBytes,MAX_BYTES);assert.equal(packet.budget.truncated,true);assert.ok(packet.budget.omitted.devices>0);assert.ok(packet.budget.omitted.history>0);assert.notEqual(packet.readiness.status,'ready');
});

test('Harness service never reads private preferences when identity or household source is unknown or stale',async()=>{
 for(const condition of ['identity','offline','context-stale']){const input=evidence();let reads=0;
  if(condition==='identity')input.identity={spaces:[]};if(condition==='offline')input.context.connection.state='offline';if(condition==='context-stale')input.context.generatedAt=input.now-MAX_AGE_MS-1;
  const service=createHouseholdAgentContext({readIdentity:()=>input.identity,readPreferences:()=>{reads++;return input.memories},readSystem:()=>input.system,now:()=>input.now});
  const packet=await service.inspect({...input,roomId:'room-a'});assert.equal(reads,0,condition);assert.equal(packet.memory.items.length,0,condition);assert.notEqual(packet.readiness.status,'ready',condition);
 }
});

test('Harness evidence expiry cannot extend device evidence or an approved preference beyond their own validity',()=>{
 for(const basis of ['fact','memory']){const input=evidence();
  if(basis==='fact')input.context.rooms[0].devices[0].observedAt=input.now-MAX_AGE_MS+500;
  else input.memories[0].expiresAt=input.now+500;
  const packet=compileHouseholdAgentContext({...input,roomId:'room-a'});
  assert.ok(packet.expiresAt<=input.now+500,basis+' expiry');
 }
});

test('Harness service clears preferences when identity changes during the read and propagates revocation',async()=>{
 const input=evidence();let reads=0;
 const service=createHouseholdAgentContext({readIdentity:()=>++reads===1?input.identity:{spaces:[]},readPreferences:()=>input.memories,now:()=>input.now});
 const packet=await service.inspect({...input,roomId:'room-a'});assert.equal(packet.memory.items.length,0);assert.ok(packet.readiness.gaps.some(gap=>gap.code==='identity_changed'));
 let release,allowed=true;
 const pendingService=createHouseholdAgentContext({readIdentity:()=>new Promise(resolve=>release=resolve),readPreferences:()=>{throw Error('must not read')},now:()=>input.now});
 const promise=pendingService.inspect({...input,roomId:'room-a',assertAuthorized(){if(!allowed)throw Object.assign(Error('synthetic revoked'),{status:403})}});
 await Promise.resolve();allowed=false;release(input.identity);await assert.rejects(promise,error=>error.status===403);
});

test('Harness compiler includes only confirmed current-member same-space preferences, never candidates or other members',()=>{
 const input=evidence(),approved=input.memories[0];input.memories=[{...approved,scopeId:'synthetic-other-member',value:99},{...approved,predicate:'preference.candidate',value:98},{...approved,metadata:{context:{...approved.metadata.context,spaceId:'space-b'}},value:97},{...approved,expiresAt:input.now-1,value:96},approved];
 const packet=compileHouseholdAgentContext({...input,roomId:'room-a'});assert.deepEqual(packet.memory.items.map(item=>item.value),[45]);assert.equal(JSON.stringify(packet).includes('synthetic-other-member'),false);
 input.identity.spaces[0].memberId='synthetic-other-member';let reads=0;
 const service=createHouseholdAgentContext({readIdentity:()=>input.identity,readPreferences:()=>{reads++;return input.memories},now:()=>input.now});
 return service.inspect({...input,roomId:'room-a'}).then(other=>{assert.equal(reads,0);assert.equal(other.memory.items.length,0);assert.equal(other.identity.status,'confirmed-other')});
});

test('Harness explicitly maps a stable saved-space ID to a Unicode canonical identity/preference key',async()=>{
 const input=evidence(),canonical='演示起居室';input.spaceRef={registryId:'space-a',canonicalId:canonical};input.identity.spaces[0].spaceId=canonical;input.memories[0].metadata.context.spaceId=canonical;
 let reads=0;const service=createHouseholdAgentContext({readIdentity:()=>input.identity,readPreferences:()=>{reads++;return input.memories},readSystem:()=>input.system,now:()=>input.now});
 const packet=await service.inspect({...input,roomId:'room-a'});assert.equal(reads,1);assert.equal(packet.scope.spaceId,'space-a');assert.equal(packet.identity.isCurrentUser,true);assert.equal(packet.memory.items[0].value,45);
 const unavailable=await service.inspect({...input,roomId:'room-a',spaceRef:null});assert.equal(reads,1);assert.equal(unavailable.memory.items.length,0);assert.notEqual(unavailable.readiness.status,'ready');
});

test('Harness context identity changes when selected memory or system state changes even with stable layout/fact revisions',()=>{
 const input=evidence(),initial=compileHouseholdAgentContext({...input,roomId:'room-a'});
 input.memories[0].value=55;input.memories[0].updatedAt+=1;
 const changedMemory=compileHouseholdAgentContext({...input,roomId:'room-a'});assert.notEqual(changedMemory.contextId,initial.contextId);
 input.system.perceptionEnabled=true;
 const changedSystem=compileHouseholdAgentContext({...input,roomId:'room-a'});assert.notEqual(changedSystem.contextId,changedMemory.contextId);
});

test('Harness service itself rejects non-admin callers before touching private providers',async()=>{
 for(const role of ['member','guest']){const input=evidence();input.user.role=role;let reads=0;const service=createHouseholdAgentContext({readIdentity:()=>{reads++;return input.identity},readPreferences:()=>{reads++;return input.memories},now:()=>input.now});
  await assert.rejects(service.inspect({...input,roomId:'room-a'}),error=>error.status===403);assert.equal(reads,0);
 }
});

test('Harness HTTP room read rejects a source-readiness change during a pending provider without producing a packet',async()=>{
 const {createHome3dRoutes}=require('../lib/routes/home3d');const input=evidence();let ready=true,calls=0;
 const client={status:{connected:true,authenticated:true},snapshot:()=>({status:{connected:true,authenticated:true}})};
 const registry={rooms:[],haBindings:new Map(),allRooms:()=>[{id:'space-a',name:'演示空间'}],resolve:()=>null,resolveSpace:()=>({id:'space-a',registryId:'space-a',name:'演示空间'})};
 const routes=createHome3dRoutes({store:{get:()=>input.layout},SpatialRegistry:registry,HomeState:{snapshot:()=>({revision:1,spaces:{},devices:{}}),recentEvents:()=>[]},haRequest:async method=>{assert.equal(method,'GET');return []},getHaRealtime:()=>client,sourceReady:()=>ready,authorizeAdmin:req=>req.account?.role==='admin',AgentContext:{inspect:async()=>{calls++;ready=false;return packet()}}});
 const req={method:'GET',url:'/api/home3d/agent-context?roomId=room-a',account:input.user},res={writeHead(status){this.status=status},end(body){this.body=JSON.parse(body)}};
 await routes[0].handle(req,res,new URL(req.url,'http://invalid.example'));
 assert.equal(calls,1);assert.equal(res.status,409);assert.equal(res.body.executable,undefined);
});

test('Harness production route joins canonical room facts and preferences by exact registry identity and refuses duplicate names',async()=>{
 const {createHome3dRoutes}=require('../lib/routes/home3d');
 for(const duplicate of [false,true]){const input=evidence(),now=Date.now(),canonical='演示起居室';let memoryReads=0;
  input.identity.spaces[0]={...input.identity.spaces[0],spaceId:canonical,expiresAt:now+15000};input.memories[0].metadata.context.spaceId=canonical;input.memories[0].updatedAt=now-1000;
  const registryRooms=[{id:'space-a',name:canonical},...(duplicate?[{id:'space-b',name:canonical}]:[])],registry={rooms:registryRooms,haBindings:new Map(),allRooms:()=>registryRooms,resolve:()=>null,resolveSpace:id=>registryRooms.find(room=>room.id===id)};
  const household={revision:1,devices:{},spaces:{[canonical]:{id:canonical,name:canonical,occupancy:{value:'occupied',kind:'fact',updatedAt:now,since:now-1000,confidence:1,sources:[{adapter:'ha'}]}}}};
  const client={status:{connected:true,authenticated:true},snapshot:()=>({status:{connected:true,authenticated:true}})};
  const service=createHouseholdAgentContext({readIdentity:()=>input.identity,readPreferences:()=>{memoryReads++;return input.memories},readSystem:()=>input.system});
  const routes=createHome3dRoutes({store:{get:()=>input.layout},SpatialRegistry:registry,HomeState:{snapshot:()=>household,recentEvents:()=>[]},haRequest:async method=>{assert.equal(method,'GET');return []},getHaRealtime:()=>client,sourceReady:()=>true,authorizeAdmin:req=>req.account?.role==='admin',AgentContext:service});
  const req={method:'GET',url:'/api/home3d/agent-context?roomId=room-a',account:input.user},res={writeHead(status){this.status=status},end(body){this.body=JSON.parse(body)}};
  await routes[0].handle(req,res,new URL(req.url,'http://invalid.example'));assert.equal(res.status,200);assert.equal(memoryReads,duplicate?0:1);assert.equal(res.body.memory.items.length,duplicate?0:1);assert.equal(res.body.scope.spaceId,'space-a');
  if(!duplicate){assert.equal(res.body.facts.occupancy.value,'occupied');assert.equal(res.body.memory.items[0].value,45);}
 }
});

function semanticContext(){return {revision:'initial',generatedAt:Date.now(),connection:{state:'online',transport:'events'},rooms:[{id:'room-a',spaceId:'space-a',name:'演示一',occupancy:{value:'occupied',freshness:'fresh',observedAt:Date.now(),sources:[{adapter:'ha',eventId:'original'}]},devices:[{entityId:'light.synthetic_a',state:'on',freshness:'fresh',available:true,observedAt:Date.now()}],people:[{id:'synthetic-person',freshness:'fresh',identity:{status:'inferred',confidence:.9}}],environment:{},activities:[],recentChanges:[]},{id:'room-b',spaceId:'space-b',name:'演示二',devices:[]}]};}
test('identical heartbeat clocks and unrelated room updates preserve only historical evidence without extending expiry',async()=>{
 let privateReads=0,publicReads=0,next=semanticContext();const {view,details}=viewFixture(async path=>{if(path.includes('agent-context')){privateReads++;return packet()}publicReads++;return next});view.state=structuredClone(next);details.open=true;await view.loadBasis();const original=view.basis,expiry=original.expiresAt;
 view.invalidate();assert.equal(view.basisHistorical,true);next=structuredClone(next);next.revision='heartbeat';next.generatedAt+=1000;next.rooms[0].occupancy.observedAt+=1000;next.rooms[0].occupancy.sources[0].eventId='heartbeat';next.rooms[0].devices[0].observedAt+=1000;next.rooms[1].name='另一个空间更新';
 await view.refresh();assert.equal(view.basis,original);assert.equal(view.basis.expiresAt,expiry);assert.equal(view.basisHistorical,true);assert.equal(view.q('[data-hc-basis-snapshot]').hidden,false);assert.equal(privateReads,1);assert.equal(publicReads,1);assert.equal(view.q('[data-hc-basis-retry]').hidden,false);
});

test('actual selected-room, person, conflict or source changes clear historical evidence without fetching private context again',async()=>{
 for(const change of ['device','person','conflict','source']){let reads=0,next=semanticContext();const {view,details}=viewFixture(async path=>{if(path.includes('agent-context')){reads++;return packet()}return next});view.state=structuredClone(next);details.open=true;await view.loadBasis();view.invalidate();next=structuredClone(next);
  if(change==='device')next.rooms[0].devices[0].state='off';if(change==='person')next.rooms[0].people[0].id='synthetic-other-person';if(change==='conflict')next.rooms[0].occupancy.reason='conflict';if(change==='source')next.connection.state='offline';
  await view.refresh();assert.equal(view.basis,null,change);assert.equal(reads,1,change);
 }
});

test('pending context verification cannot bypass expiry or HTTP revocation',async()=>{
 for(const change of ['expiry','revoked']){let next=semanticContext();const {view,details}=viewFixture(async path=>{if(path.includes('agent-context'))return packet();throw Error('synthetic HTTP 403')});view.state=next;details.open=true;await view.loadBasis();view.invalidate();
  if(change==='expiry'){view.basis.expiresAt=Date.now()-1;view.renderBasis();}else await view.refresh();
  assert.equal(view.basis,null,change);assert.equal(view.q('[data-hc-basis-snapshot]').hidden,true,change);
 }
});

test('a delayed agent response cannot supersede a newer semantic room observation',async()=>{
 let release;const {view,details}=viewFixture(()=>new Promise(resolve=>release=resolve));view.state=semanticContext();details.open=true;const pending=view.loadBasis();
 view.state=structuredClone(view.state);view.state.rooms[0].devices[0].state='off';release(packet());await pending;assert.equal(view.basis,null);
});

test('unchanged historical snapshots do not rebuild live-region content on every metadata heartbeat',async()=>{
 const next=semanticContext();let privateReads=0;const {view,details}=viewFixture(async path=>{if(path.includes('agent-context')){privateReads++;return packet()}return structuredClone(next)});view.state=structuredClone(next);details.open=true;await view.loadBasis();
 view.invalidate();const line=view.q('[data-hc-basis-lines]').children[0],gap=view.q('[data-hc-basis-gaps]').children[0];assert.ok(line);assert.ok(gap);
 for(let i=0;i<5;i++){await view.refresh();view.invalidate();view.renderBasis();assert.equal(view.q('[data-hc-basis-lines]').children[0],line);assert.equal(view.q('[data-hc-basis-gaps]').children[0],gap);}
 assert.equal(privateReads,1);assert.equal(view.basisHistorical,true);
});
