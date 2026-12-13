import test from 'node:test';
import assert from 'node:assert/strict';
import HomeLayout from '../home-layout-model.js';
import {OwlnestScene,cutawayWallHeight,openingCutawayHeight} from '../home3d/owlnest-scene.mjs';
import {updateWallSectionCaps} from '../home3d/shared-wall-render.mjs';
// Previous production algorithm retained as the comparison, not a forced-cache
// variant of the optimized implementation. It computes each target separately.
function previousUpdate(delta=1){
 const heights=new Map(),blend=this.view.reduced?1:1-Math.exp(-12*Math.max(0,delta));let changed=false;
 for(const {plane,room,wall,wallId,sharedSources,fixedGlazing,faceOwned,openingHeight,faceDoorSources}of this.clips||[]){
  const key=(faceDoorSources?.length?'faceDoor:'+faceDoorSources.map(s=>s.room.id+'::'+s.wall).join('|')+'::':'')+(openingHeight!==undefined?'door:'+openingHeight+'::':fixedGlazing?'glazing::':faceOwned?'finish::':'')+(this.view.cutaway&&!faceOwned?wallId:room.id+'::'+wall);
  if(!heights.has(key))heights.set(key,(faceDoorSources?.length?Math.min(...faceDoorSources.map(s=>openingCutawayHeight(this.view,s.room,s.wall,s.openingHeight,this.wallHeight(s.room,s.wall)))):openingHeight!==undefined?openingCutawayHeight(this.view,room,wall,openingHeight,this.wallHeight(room,wall)):fixedGlazing?(this.view.edit?.18:room.height):this.view.cutaway&&!faceOwned?Math.min(...sharedSources.map(item=>this.wallHeight(item.room,item.wall))):this.wallHeight(room,wall))+.11+(!this.view.edit&&!this.view.cutaway?.02:0));
  const target=heights.get(key),next=plane.constant+(target-plane.constant)*blend;if(Math.abs(next-plane.constant)>1e-6){plane.constant=next;changed=true;}
 }
 return updateWallSectionCaps(this.baySectionCaps)||changed;
}
function fixture(){
 const rooms=Array.from({length:12},(_,i)=>({id:'synthetic_memo_'+i,x:i*5,z:0,rotation:0,height:2.7,points:[{x:0,z:0},{x:4,z:0},{x:4,z:3},{x:0,z:3}]}));
 const clips=[];for(const room of rooms)for(let wall=0;wall<4;wall++)for(const height of [undefined,1.9,2,2.1,2.2])clips.push({plane:{constant:.5},room,wall,wallId:room.id+'::'+wall,sharedSources:[{room,wall}],openingHeight:height});
 const view={cutaway:true,reduced:false,edit:false,presentation:false,top:false,camera:{position:{x:8,y:7,z:8}},controls:{target:{x:0,y:0,z:0}}};let calls=0;
 const subject={view,clips,wallHeight(room,wall){calls++;return cutawayWallHeight(view,room,wall);}};
 return {subject,rooms,view,get calls(){return calls;}};
}
test('240 clip variants retain exact original interpolation with 80 percent fewer wall geometry evaluations',()=>{
 globalThis.HomeLayout=HomeLayout;const old=fixture(),next=fixture();
 for(let frame=0;frame<120;frame++){
  old.view.camera.position.x=next.view.camera.position.x=8+Math.sin(frame/10)*4;
  old.view.camera.position.z=next.view.camera.position.z=8+Math.cos(frame/10)*4;
  assert.equal(OwlnestScene.prototype.updateCutaway.call(next.subject,1/60),previousUpdate.call(old.subject,1/60));
  assert.deepEqual(next.subject.clips.map(c=>c.plane.constant),old.subject.clips.map(c=>c.plane.constant));
 }
 assert.equal(old.calls,28800);assert.equal(next.calls,5760);
});
test('per-update memo never retains geometry, mode or camera state between calls',()=>{
 globalThis.HomeLayout=HomeLayout;const old=fixture(),next=fixture();
 for(const mode of ['initial','camera','geometry','off','edit','presentation','reduced']){
  for(const f of [old,next]){if(mode==='camera')f.view.camera.position.x=-9;if(mode==='geometry')f.rooms[0].points[1].z=1;if(mode==='off')f.view.cutaway=false;if(mode==='edit')f.view.edit=true;if(mode==='presentation'){f.view.edit=false;f.view.cutaway=true;f.view.presentation=true;}if(mode==='reduced')f.view.reduced=true;}
  assert.equal(OwlnestScene.prototype.updateCutaway.call(next.subject,.02),previousUpdate.call(old.subject,.02));assert.deepEqual(next.subject.clips.map(c=>c.plane.constant),old.subject.clips.map(c=>c.plane.constant));
 }
});
