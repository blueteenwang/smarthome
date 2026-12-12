import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {observeCatalog,displayCatalog} from '../home3d/state-observation.mjs';
const source=(revision,state,stamp,extras={})=>({sourceRevision:revision,spaces:[],devices:[{entity_id:'light.synthetic',state,last_updated:stamp,...extras}]});
test('new HA source never inherits newer old-source state or control metadata for the same entity ID',()=>{
 const previous=observeCatalog(source('old','on','2026-12-12T12:00:00Z',{deviceId:'old-device',attributes:{supported_features:999},space:{id:'old-space'}}),{receivedAt:1000});
 for(const stamp of ['2026-12-11T12:00:00Z','2026-12-13T12:00:00Z']){
  const incoming=source('new','off',stamp);
  const next=observeCatalog(incoming,{previous,receivedAt:2000});
  const actual=displayCatalog(next,{now:2100}).devices[0];
  assert.equal(actual.state,'off');assert.equal(actual.observationAt,2000);
  assert.equal(actual.deviceId,undefined);assert.equal(actual.attributes,undefined);assert.equal(actual.space,undefined);
 }
 assert.equal(previous.devices[0].state,'on');
});
test('same-source racing read still preserves newer event and expires it by its own clock',()=>{
 const previous=observeCatalog(source('same','on','2026-12-12T12:00:00Z'),{receivedAt:1000});
 const next=observeCatalog(source('same','off','2026-12-11T12:00:00Z'),{previous,receivedAt:2000});
 assert.equal(displayCatalog(next,{now:2100}).devices[0].state,'on');
 assert.equal(displayCatalog(next,{now:61001}).devices[0].state,'unknown');
 assert.equal(displayCatalog(next,{now:999}).devices[0].state,'unknown');
});
const code=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
function appHarness(hidden){const frames=new Map();let serial=0;const context=vm.createContext({document:{hidden},requestAnimationFrame:fn=>{frames.set(++serial,fn);return serial},cancelAnimationFrame:id=>frames.delete(id)});vm.runInContext(code+'\nglobalThis.App=Home3DApp;',context);const app=Object.create(context.App.prototype);let projected=0;Object.assign(app,{active:true,projectCatalog(){projected++}});return{app,context,frames,get projected(){return projected}};}
test('hidden event burst defers expensive projection; returning visible coalesces into one frame',()=>{
 const h=appHarness(true);for(let i=0;i<100;i++)h.app.scheduleDeviceProjection();
 assert.equal(h.projected,0);assert.equal(h.frames.size,0);
 h.context.document.hidden=false;h.app.scheduleDeviceProjection();h.app.scheduleDeviceProjection();
 assert.equal(h.frames.size,1);const run=[...h.frames.values()][0];h.frames.clear();run();assert.equal(h.projected,1);
});
test('inactive event burst never projects a background workspace',()=>{
 const h=appHarness(false);h.app.active=false;for(let i=0;i<100;i++)h.app.scheduleDeviceProjection();assert.equal(h.projected,0);assert.equal(h.frames.size,0);
});
function sceneHarness(){
 const sceneCode=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
 const method=sceneCode.slice(sceneCode.indexOf('  setActive(active'),sceneCode.indexOf('  televisionAnimationView()',sceneCode.indexOf('  setActive(active')));
 const extra=sceneCode.slice(sceneCode.indexOf('  down(e)'),sceneCode.indexOf('  move(e)',sceneCode.indexOf('  down(e)')))+sceneCode.slice(sceneCode.indexOf('  cancelDrag()'),sceneCode.indexOf('  listFurniture(',sceneCode.indexOf('  cancelDrag()')))+sceneCode.slice(sceneCode.indexOf('  cancelWaypointNavigation()'),sceneCode.indexOf('  waypointFloorHeight(',sceneCode.indexOf('  cancelWaypointNavigation()')));
 const context=vm.createContext({Date,performance:{now:()=>100},requestAnimationFrame:()=>41,cancelAnimationFrame(){}});
 vm.runInContext('globalThis.methods=(class {'+method+extra+'}).prototype;',context);
 const view={roomId:'synthetic-room',eye:{x:1,y:1.6,z:2},yaw:.4,pitch:.1,fov:65,saved:{top:true},route:{index:1},gesture:{x:5},touchPoints:new Map([[1,{}]])};
 const scene=Object.assign(Object.create(context.methods),{active:true,frame:1,interiorView:view,cancelInteriorEntry(){},exitInterior(){this.interiorView=null},clearTelevisionPreview(){},updateDaylight(){},syncEntryWaypointVisibility(){},tick(){}});
 return{scene,view};
}
test('visibility suspension preserves interior pose and saved return view, while route departure clears it',()=>{
 const {scene,view}=sceneHarness();scene.setActive(false,{preserveInterior:true});
 assert.equal(scene.interiorView,view);assert.equal(view.roomId,'synthetic-room');assert.equal(view.yaw,.4);assert.equal(view.fov,65);assert.deepEqual(view.saved,{top:true});
 assert.equal(view.route,null);assert.equal(view.gesture,null);assert.equal(view.touchPoints.size,0);
 scene.setActive(true,{preserveInterior:true});assert.equal(scene.interiorView,view);assert.equal(scene.frame,41);
 scene.setActive(false);assert.equal(scene.interiorView,null);
});
test('a frame queued while visible cannot project after the workspace becomes hidden',()=>{
 const h=appHarness(false);h.app.scheduleDeviceProjection();assert.equal(h.frames.size,1);
 h.context.document.hidden=true;const run=[...h.frames.values()][0];h.frames.clear();run();assert.equal(h.projected,0);
 h.context.document.hidden=false;h.app.scheduleDeviceProjection();assert.equal(h.frames.size,1);
});

test('second touch cancels a pending object drag without committing placement',()=>{
 const {scene}=sceneHarness();scene.interiorView=null;scene.drag={hit:{type:'furniture',id:'synthetic'}};scene.pointer={id:1};scene.controls={enabled:false};const phases=[];scene.cb={drag:action=>phases.push(action.phase)};
 scene.down({pointerId:2,pointerType:'touch',isPrimary:false,button:0});
 assert.equal(scene.drag,null);assert.equal(scene.pointer,null);assert.equal(scene.controls.enabled,true);assert.deepEqual(phases,['cancel']);
});
test('suspending ordinary layout editing cancels unfinished drag but keeps draft, selection and undo',()=>{
 const {scene}=sceneHarness();scene.interiorView=null;scene.drag={hit:{type:'furniture',id:'synthetic'}};scene.pointer={id:1};scene.controls={enabled:false};const phases=[];scene.cb={drag:action=>phases.push(action.phase)};
 const layout={revision:4},undo=[{revision:3}],selection={type:'furniture',id:'synthetic'};Object.assign(scene,{layout,undo,selected:selection});
 scene.setActive(false,{preserveInterior:true});assert.equal(scene.drag,null);assert.equal(scene.pointer,null);assert.equal(scene.controls.enabled,true);assert.deepEqual(phases,['cancel']);assert.equal(scene.layout,layout);assert.equal(scene.undo,undo);assert.equal(scene.selected,selection);
});
