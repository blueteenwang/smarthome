import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {RoomExperience} from '../home3d/room-experience.mjs';
function fixture(cameras=[{id:'video-a',haEntityId:'camera.synthetic_a'},{id:'video-b',haEntityId:'camera.synthetic_b'}]){
 const modes=[],errors=[],status=[],input={};
 const f={app:{active:true,selected:{type:'device',id:'camera.synthetic_a'},layout:{rooms:[{id:'room-a'}]},status(...v){status.push(v);}},sequence:0,state:null,
  chooseRoom(id){this.roomId=id;this.sequence++;this.state={cameras};this.cameraId='video-b';return Promise.resolve();},
  q:()=>input,setMode(mode){modes.push([mode,this.cameraId]);},stopLive(){},showUnavailableView(...args){errors.push(args);}};
 return {f,modes,errors,status,input};
}
test('camera click opens exact HA video association even when another camera is primary/default',async()=>{
 const {f,modes,input}=fixture();assert.equal(await RoomExperience.prototype.openCameraDevice.call(f,'camera.synthetic_a',{roomId:'room-a'}),true);
 assert.deepEqual(modes,[['live','video-a']]);assert.equal(input.value,'video-a');assert.equal(f.selectedAnchor,null);
});
test('unmapped or ambiguous cameras never fall back to unrelated default video and retry keeps exact intent',async()=>{
 for(const cameras of [[{id:'video-b',haEntityId:'camera.synthetic_b'}],[{id:'video-a',haEntityId:'camera.synthetic_a'},{id:'duplicate',haEntityId:'camera.synthetic_a'}]]){
  const {f,modes,errors}=fixture(cameras);f.openCameraDevice=(...args)=>RoomExperience.prototype.openCameraDevice.call(f,...args);
  assert.equal(await f.openCameraDevice('camera.synthetic_a',{roomId:'room-a'}),false);assert.equal(f.cameraId,null);assert.equal(modes.length,0);
  assert.match(errors[0][1],/明确关联/);assert.equal(typeof errors[0][2].retryAction,'function');
  await errors[0][2].retryAction();assert.equal(modes.length,0);
 }
});
test('camera navigation discards superseded requests and rejects editing, inactive views and missing room',async()=>{
 const {f,modes,status}=fixture();let finish;f.chooseRoom=function(id){this.roomId=id;this.sequence++;return new Promise(r=>finish=r);};
 const pending=RoomExperience.prototype.openCameraDevice.call(f,'camera.synthetic_a',{roomId:'room-a'});f.sequence++;finish();assert.equal(await pending,false);assert.equal(modes.length,0);
 f.app.edit=true;assert.equal(await RoomExperience.prototype.openCameraDevice.call(f,'camera.synthetic_a',{roomId:'room-a'}),false);
 f.app.edit=false;f.app.active=false;assert.equal(await RoomExperience.prototype.openCameraDevice.call(f,'camera.synthetic_a',{roomId:'room-a'}),false);
 f.app.active=true;assert.equal(await RoomExperience.prototype.openCameraDevice.call(f,'camera.synthetic_a',{roomId:'missing'}),false);assert.equal(status.length,1);
});
test('camera model and pin activation navigate without device actuation, while edit only selects',async()=>{
 const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
 const method=source.slice(source.indexOf('  activateDevice(id) {'),source.indexOf('  renderDeviceResult()'));
 const C=vm.runInNewContext('class App {'+method+'}; App',{laundryGroups:()=>[],Promise});
 const calls=[],app=Object.assign(new C(),{catalog:{devices:[{entity_id:'camera.synthetic_a'}]},layout:{devices:[{entityId:'camera.synthetic_a',roomId:'room-a'}]},select:s=>{calls.push(['select',s.id]);return true;},experience:{openCameraDevice:(id,options)=>calls.push(['video',id,options.roomId])},inspectorToggle:{fold(){}}});
 app.activateDevice('camera.synthetic_a');assert.deepEqual(calls.map(row=>Array.from(row)),[['select','camera.synthetic_a'],['video','camera.synthetic_a','room-a']]);
 calls.length=0;app.edit=true;app.activateDevice('camera.synthetic_a');assert.deepEqual(calls.map(row=>Array.from(row)),[['select','camera.synthetic_a']]);
});

test('camera navigation discards a late camera mapping after HA source revision changes',async()=>{
 const {f,modes}=fixture();let finish;f.app.catalogSource={sourceRevision:'synthetic-source-a'};
 f.chooseRoom=function(id){this.roomId=id;this.sequence++;return new Promise(resolve=>finish=()=>{this.state={cameras:[{id:'old-video',haEntityId:'camera.synthetic_a'}]};resolve();});};
 const selected=f.app.selected,pending=RoomExperience.prototype.openCameraDevice.call(f,'camera.synthetic_a',{roomId:'room-a'}),sequence=f.sequence;
 f.app.catalogSource={sourceRevision:'synthetic-source-b'};finish();
 assert.equal(f.sequence,sequence);assert.equal(f.app.selected,selected);assert.equal(await pending,false);assert.equal(modes.length,0);
});
