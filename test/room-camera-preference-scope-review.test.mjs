import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/room-experience.mjs',import.meta.url),'utf8');
const line=source.split('\n').find(l=>l.includes("[data-rx-camera]').onchange="));
const expr=line.slice(line.indexOf('.onchange=')+10).replace(/;$/,'');
const handlerFactory=vm.runInNewContext('(function(){return '+expr+';})',{Promise});
const persist=vm.runInNewContext('(class {'+source.slice(source.indexOf('  async persist('),source.indexOf('  async analyze('))+'}).prototype.persist');
function fixture(api){
 const error={textContent:'',hidden:false},retry={hidden:true};
 const app={roomId:'synthetic-room-a',sequence:1,state:null,stopLive(){},renderLive(){},updateActive(){},q:s=>s.includes('error')?error:retry,app:{api},persist};
 return{app,error,retry,change:handlerFactory.call(app)};
}
const tick=async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve();};
test('a queued camera choice saves into its source room even after navigation',async()=>{
 const calls=[];let release;
 const f=fixture(async(path,options)=>{calls.push({path,body:JSON.parse(options.body)});return{saved:true};});
 f.app.cameraPersist=new Promise(r=>release=r);f.change({target:{value:'synthetic-camera-a'}});
 f.app.roomId='synthetic-room-b';f.app.sequence++;release();await f.app.cameraPersist;
 assert.deepEqual(calls,[{path:'/api/home3d/rooms/synthetic-room-a/experience/preferences',body:{cameraId:'synthetic-camera-a'}}]);
});
test('rapid camera changes remain serialized and preserve every source-room choice',async()=>{
 const calls=[];let release;
 const f=fixture((path,options)=>{calls.push({path,cameraId:JSON.parse(options.body).cameraId});return calls.length===1?new Promise(r=>release=r):Promise.resolve();});
 f.change({target:{value:'synthetic-camera-a1'}});await tick();
 f.change({target:{value:'synthetic-camera-a2'}});const completion=f.app.cameraPersist;
 f.app.roomId='synthetic-room-b';f.app.sequence++;assert.equal(calls.length,1);release();await completion;
 assert.deepEqual(calls.map(c=>c.cameraId),['synthetic-camera-a1','synthetic-camera-a2']);assert.ok(calls.every(c=>c.path.includes('/synthetic-room-a/')));
});
test('late preference rejection cannot replace another room feedback',async()=>{
 let reject;const f=fixture(()=>new Promise((_r,j)=>reject=j));const pending=f.app.persist({cameraId:'synthetic-camera-a'});
 f.app.roomId='synthetic-room-b';f.app.sequence++;f.error.textContent='current room feedback';f.retry.hidden=true;
 reject(Error('old room write failed'));await pending;assert.equal(f.error.textContent,'current room feedback');assert.equal(f.retry.hidden,true);
});
test('a failed preference in the same room remains actionable',async()=>{
 const f=fixture(async()=>{throw Error('save failed');});await f.app.persist({mode:'live'});assert.equal(f.error.textContent,'save failed');assert.equal(f.retry.hidden,false);
});
test('an unsaved overlay rejection does not queue a preference or change the chosen camera',()=>{
 let calls=0;const f=fixture(()=>{calls++;});f.app.cameraId='synthetic-camera-original';f.app.overlayEditor={active:true,canLeave:()=>false};const event={target:{value:'synthetic-camera-new'}};f.change(event);
 assert.equal(event.target.value,'synthetic-camera-original');assert.equal(f.app.cameraId,'synthetic-camera-original');assert.equal(f.app.cameraPersist,undefined);assert.equal(calls,0);
});
