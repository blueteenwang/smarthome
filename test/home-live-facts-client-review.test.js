const test=require('node:test'),assert=require('node:assert/strict');
const {createHomeLiveFacts}=require('../home-live-facts');
function fixture(){
 const state={visible:true,view:'home',sourceEpoch:1,sourceRevision:'synthetic-source',householdRevision:10,sourceReady:true},streams=[],applied=[];let reconciles=0;
 const client=createHomeLiveFacts({readState:()=>state,createSource(url){assert.equal(url,'/api/home3d/events');const s={readyState:1,closed:0,close(){this.closed++},send(value){this.onmessage?.({data:JSON.stringify(value)})}};streams.push(s);return s},applyFacts(value){applied.push(value);state.householdRevision=value.householdRevision;state.sourceReady=value.sourceReady},reconcile(){reconciles++}});
 return{state,streams,applied,client,get reconciles(){return reconciles},frame:(patch={})=>({type:'facts',sourceRevision:'synthetic-source',householdRevision:11,sourceReady:true,spaces:[{id:'synthetic-room',occupancy:'occupied',occupancyEvidence:{value:'occupied'},environment:{illuminance:{value:20,unit:'lx'}}}],...patch})};
}
test('construction is inert; only visible home and spaces create one stream',()=>{
 const f=fixture();assert.equal(f.streams.length,0);for(const view of ['settings','automations','account']){f.state.view=view;f.client.sync();assert.equal(f.streams.length,0)}f.state.view='home';f.state.visible=false;f.client.sync();assert.equal(f.streams.length,0);f.state.visible=true;f.client.sync();f.client.sync();assert.equal(f.streams.length,1);f.state.visible=false;f.client.sync();assert.equal(f.streams[0].closed,1);f.client.dispose();
});
test('same revision readiness invalidation and recovery are both accepted without mutating incoming facts',()=>{
 const f=fixture();f.client.sync();const frame=f.frame({householdRevision:10,sourceReady:false}),before=structuredClone(frame);f.streams[0].send(frame);assert.equal(f.applied.length,1);assert.equal(f.applied[0].spaces[0].occupancyEvidence,null);assert.equal(f.applied[0].spaces[0].environment,null);assert.deepEqual(frame,before);f.streams[0].send(f.frame({householdRevision:10,sourceReady:true}));assert.equal(f.applied.length,2);assert.equal(f.applied[1].spaces[0].environment.illuminance.value,20);f.streams[0].send(f.frame({householdRevision:10,sourceReady:true}));assert.equal(f.applied.length,2);f.client.dispose();
});
test('callbacks from old epochs, stopped streams and disposed clients cannot apply or reconcile',async()=>{
 const f=fixture();f.client.sync();const old=f.streams[0],callback=old.onmessage;f.state.sourceEpoch=2;f.client.sync();callback({data:JSON.stringify(f.frame({householdRevision:99}))});assert.equal(f.applied.length,0);assert.equal(old.closed,1);const active=f.streams[1];f.state.view='settings';active.send(f.frame());assert.equal(f.applied.length,0);f.client.sync();assert.equal(active.closed,1);f.client.dispose();active.send(f.frame({sourceRevision:'foreign'}));await new Promise(setImmediate);assert.equal(f.reconciles,0);f.client.sync();assert.equal(f.streams.length,2);
});
test('unfamiliar sources never apply and coalesce to one reconciliation per known catalog binding',async()=>{
 const f=fixture();f.client.sync();for(let i=0;i<30;i++)f.streams[0].send(f.frame({sourceRevision:'foreign-'+i,householdRevision:1000+i}));await new Promise(setImmediate);assert.equal(f.applied.length,0);assert.equal(f.reconciles,1);f.streams[0].send(f.frame({sourceRevision:'foreign'}));await new Promise(setImmediate);assert.equal(f.reconciles,1);f.client.dispose();
});
test('native connecting errors retain one stream; terminal errors never start a JavaScript retry loop',()=>{
 const f=fixture();f.client.sync();const stream=f.streams[0];stream.readyState=0;stream.onerror();f.client.sync();assert.equal(f.streams.length,1);assert.equal(stream.closed,0);stream.readyState=2;stream.onerror();for(let i=0;i<20;i++)f.client.sync();assert.equal(stream.closed,1);assert.equal(f.streams.length,1);f.state.sourceEpoch++;f.client.sync();assert.equal(f.streams.length,2);f.client.dispose();
});
test('legacy protocol messages, malformed revisions and stale replays cannot update facts or trigger reads',()=>{
 const f=fixture();f.client.sync();const stream=f.streams[0];for(const type of ['connected','context','device'])stream.send(f.frame({type}));for(const householdRevision of [9,-1,1.5,NaN,Infinity,'11',null])stream.send(f.frame({householdRevision}));stream.onmessage({data:'not-json'});assert.equal(f.applied.length,0);assert.equal(f.reconciles,0);stream.send(f.frame());assert.equal(f.applied.length,1);stream.send(f.frame({householdRevision:10}));assert.equal(f.applied.length,1);f.client.dispose();
});
test('the existing 3D consumer ignores additive facts without fetching or updating devices',()=>{
 const fs=require('node:fs'),vm=require('node:vm'),source=fs.readFileSync(require.resolve('../home3d/app.mjs'),'utf8'),start=source.indexOf('  connect() {'),end=start+source.slice(start+1).search(/\n  (?:async )?[A-Za-z_$][\w$]*\(/)+1;assert.ok(start>=0&&end>start);let instance,calls=0;const context={document:{hidden:false},EventSource:function(url){assert.equal(url,'/api/home3d/events');instance=this;},JSON};vm.createContext(context);const object=vm.runInContext('({'+source.slice(start,end)+'})',context);Object.assign(object,{active:true,events:null,updateDevice(){calls++},projectCatalog(){calls++},experience:{context:{invalidate(){calls++}}},deviceChanges:{reset(){calls++}}});object.connect();instance.onmessage({data:JSON.stringify({type:'facts',sourceRevision:'synthetic-source',householdRevision:1,sourceReady:true,spaces:[]})});assert.equal(calls,0);
});
