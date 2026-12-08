import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {RoomExperience} from '../home3d/room-experience.mjs';
import {roomViewElement,unavailableViewDocument} from './helpers/room-view-fixture.mjs';

function statusFixture(mode,job=null){
 const elements=new Map(),attributes={};
 return {mode,state:{job},status:{setAttribute:(key,value)=>attributes[key]=value},attributes,
  q(selector){if(!elements.has(selector))elements.set(selector,roomViewElement());return elements.get(selector)}};
}

test('3D keeps photo suggestions quiet while a running task remains visible and cancellable',()=>{
 const f=statusFixture('3d');RoomExperience.prototype.syncSupportUI.call(f);
 assert.equal(f.q('[data-rx-status]').hidden,true);
 assert.equal(f.q('[data-rx-analyze]').hidden,true);
 assert.equal(f.q('[data-rx-cancel]').hidden,true);
 assert.equal(f.attributes['data-quiet'],'true');
 // Errors and retries keep their own visibility; this must not suppress failures.
 f.q('[data-rx-error]').textContent='Synthetic read failed';f.q('[data-rx-retry]').hidden=false;
 RoomExperience.prototype.syncSupportUI.call(f);
 assert.equal(f.q('[data-rx-error]').textContent,'Synthetic read failed');
 assert.equal(f.q('[data-rx-retry]').hidden,false);
 f.state.job={status:'running'};RoomExperience.prototype.syncSupportUI.call(f);
 assert.equal(f.q('[data-rx-status]').hidden,false);
 assert.equal(f.q('[data-rx-cancel]').hidden,false);
 assert.equal(f.attributes['data-quiet'],'false');
 f.mode='photo';f.state.job=null;RoomExperience.prototype.syncSupportUI.call(f);
 assert.equal(f.q('[data-rx-status]').hidden,false);
 assert.equal(f.q('[data-rx-analyze]').hidden,false);
});

test('ordinary 3D selection uses the shared properties instead of a second photo action bar',()=>{
 const f={mode:'3d',selection:{type:'device',id:'light.synthetic'},state:{objects:[]},
  app:{catalog:{devices:[{entity_id:'light.synthetic'}]}},selectionBar:{hidden:false}};
 RoomExperience.prototype.renderSelection.call(f);assert.equal(f.selectionBar.hidden,true);
});

test('the room header keeps common views direct and one optional menu without duplicate room navigation',()=>{
 const source=fs.readFileSync(new URL('../home3d/room-experience.mjs',import.meta.url),'utf8');
 const header=source.match(/this\.header\.innerHTML='([^']+)';/)[1];
 const [primary,more]=header.split('<details');
 for(const mode of ['3d','photo','live'])assert.ok(primary.includes('data-mode="'+mode+'"'));
 assert.equal((header.match(/<details/g)||[]).length,1);
 assert.match(more,/data-mode="scan"/);assert.match(more,/data-rx-manage/);
 assert.doesNotMatch(source,/adjacentRooms|floorMap|全屋位置|相邻空间/);
});

function modeFixture(mode){
 const f=Object.assign(Object.create(RoomExperience.prototype),statusFixture(mode));
 Object.assign(f,{roomId:'synthetic-room',intent:mode==='3d'?'3d':'real',forcePhoto:mode==='photo',
  app:{edit:false,root:{dataset:{spaceView:mode==='3d'?'3d':'real'}},layout:{rooms:[{id:'synthetic-room'}]},catalog:{devices:[]}},
  state:{photos:[{id:'synthetic-photo'}],job:null},cameraId:null,
  stage:{...roomViewElement(),hidden:mode!=='3d'},panel:{...roomViewElement(),hidden:mode==='3d'},selectionBar:roomViewElement(),header:{querySelectorAll:()=>[],querySelector:()=>({})},navigation:{},
  stopLive(){this.stopCount=(this.stopCount||0)+1},
  updateActive(){this.updateCount=(this.updateCount||0)+1}});
 f.q('[data-rx-place]').hidden=!['photo','live'].includes(mode);
 f.status.hidden=true;f.persistCalls=0;
 // Model the real persist path: it clears errors synchronously before awaiting I/O.
 f.persist=async()=>{f.persistCalls++;f.q('[data-rx-error]').textContent='';await Promise.resolve();};
 return f;
}
for(const origin of ['3d','photo','scan'])test(`missing camera keeps explicit live intent from ${origin}, clears old media and sends no preference request`,async t=>{
 unavailableViewDocument(t);const f=modeFixture(origin);
 f.setMode('live');await Promise.resolve();
 assert.equal(f.mode,'live');assert.equal(f.stage.hidden,true);assert.equal(f.panel.hidden,false);assert.equal(f.viewUnavailable,true);
 assert.equal(f.q('[data-rx-place]').hidden,true);assert.equal(f.status.hidden,false);
 assert.match(f.unavailableViewNode.children[1].textContent,/还没有关联可用摄像头/);assert.equal(f.persistCalls,0);assert.equal(f.stopCount,1);
 assert.equal(f.app.root.dataset.spaceView,'real');
});
test('missing photos shows the requested photo empty view and a later available view clears the previous failure',async t=>{
 unavailableViewDocument(t);const f=modeFixture('live');f.state.photos=[];f.cameraId='synthetic-camera';
 f.setMode('photo');await Promise.resolve();assert.equal(f.mode,'photo');assert.equal(f.stage.hidden,true);assert.equal(f.viewUnavailable,true);
 assert.equal(f.q('[data-rx-place]').hidden,true);assert.match(f.unavailableViewNode.children[1].textContent,/还没有参考照片/);
 assert.equal(f.status.hidden,false);assert.equal(f.persistCalls,0);assert.equal(f.stopCount,1);
 f.renderSelection=()=>{};f.renderAngles=()=>{};
 f.setMode('live',{persist:false});assert.equal(f.q('[data-rx-error]').textContent,'');assert.equal(f.viewUnavailable,false);assert.equal(f.unavailableViewNode,null);
 assert.equal(f.q('[data-rx-retry]').hidden,true);assert.equal(f.mode,'live');assert.equal(f.persistCalls,0);
});

for(const remembered of ['live','photo'])test(`restoring an unavailable ${remembered} preference enters a consistent 3D view without writing it`,async()=>{
 const f=modeFixture('photo'),calls=[];
 f.app.layout={rooms:[{id:'synthetic-room'}]};f.app.selected={type:'room',id:'synthetic-room'};
 f.cancelOwnedAnalysis=()=>{};f.stopLive=()=>{};
 f.panel.setAttribute=()=>{};f.stage.inert=false;f.selectionBar={};
 f.refresh=async()=>{f.sequence=1;f.state={preferences:{mode:remembered},photos:[]};};
 f.setMode=(mode,options)=>calls.push({mode,options});
 await f.chooseRoom('synthetic-room',{from3d:true});
 assert.deepEqual(calls,[{mode:'3d',options:{persist:false,focus:false}}]);
 assert.equal(f.persistCalls,0);
});

for(const status of ['failed','cancelled'])test(`a successful mode switch and preference save preserve the current ${status} task feedback`,async()=>{
 const f=modeFixture('photo');f.cameraId='synthetic-camera';
 f.state.job={status,error:'Synthetic task outcome'};f.q('[data-rx-error]').textContent='Previous view error';
 f.app.api=async()=>({});f.persist=RoomExperience.prototype.persist;
 f.stopLive=()=>{};f.updateActive=()=>{};f.renderSelection=()=>{};f.renderAngles=()=>{};
 f.setMode('3d',{focus:false});await Promise.resolve();await Promise.resolve();
 assert.equal(f.mode,'3d');assert.equal(f.q('[data-rx-error]').textContent,'Synthetic task outcome');
 assert.equal(f.status.hidden,false);
});
for(const status of ['failed','cancelled'])test(`room loading does not erase a ${status} photo task when returning to 3D`,async()=>{
 const f=modeFixture('photo');f.app.layout={rooms:[{id:'synthetic-room'}]};f.app.selected={type:'room',id:'synthetic-room'};
 f.cancelOwnedAnalysis=()=>{};f.stopLive=()=>{};f.panel.setAttribute=()=>{};f.selectionBar={};
 f.updateActive=()=>{};f.renderSelection=()=>{};f.renderAngles=()=>{};
 f.refresh=async()=>{f.sequence=1;f.state={preferences:{mode:'3d'},photos:[],job:{status,error:'Synthetic task outcome'}};f.q('[data-rx-error]').textContent=f.state.job.error;};
 await f.chooseRoom('synthetic-room',{from3d:true});
 assert.equal(f.mode,'3d');assert.equal(f.q('[data-rx-error]').textContent,'Synthetic task outcome');assert.equal(f.persistCalls,0);
});
