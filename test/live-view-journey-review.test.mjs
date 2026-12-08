import test from 'node:test';
import assert from 'node:assert/strict';
import {RoomLiveView} from '../home3d/room-live.mjs';
import {RoomExperience} from '../home3d/room-experience.mjs';
import {roomViewElement,unavailableViewDocument} from './helpers/room-view-fixture.mjs';

function liveFixture(t){
  const previous=globalThis.document;globalThis.document={hidden:false};t.after(()=>{globalThis.document=previous});
  const anchor={entityId:'light.synthetic_live_review',objectId:null,verified:true,origin:'user',x:.3,y:.4};
  const view=Object.create(RoomLiveView.prototype);
  Object.assign(view,{running:true,showingLive:true,camera:{id:'synthetic-camera',primary:true},generation:4,
    playbackAt:Date.now(),lastCheck:Date.now(),validated:{status:'ready',captureReady:true,anchors:[anchor]},
    host:{active:true,mode:'live',cameraId:'synthetic-camera',roomId:'synthetic-room',app:{edit:false},overlayEditor:{active:false}}});
  return {view,anchor};
}
test('independent: detached video actions cannot survive stop, inactive page or a different view',t=>{
  for(const disable of [v=>{v.running=false},v=>{v.host.active=false},v=>{v.host.mode='photo'},()=>{globalThis.document.hidden=true}]){
    const {view,anchor}=liveFixture(t);assert.equal(view.canControlAnchor(anchor),true);disable(view);
    assert.equal(view.canControlAnchor(anchor),false,'fresh timestamps do not authorize controls outside the visible live view');
    globalThis.document.hidden=false;
  }
});
test('independent: playback age, alignment age and manual binding are all rechecked at the moment of action',t=>{
  const {view,anchor}=liveFixture(t);assert.equal(view.canControlAnchor(anchor),true);
  view.playbackAt=Date.now()-7000;assert.equal(view.canControlAnchor(anchor),false);view.playbackAt=Date.now();
  view.lastCheck=Date.now()-7000;assert.equal(view.canControlAnchor(anchor),false);view.lastCheck=Date.now();
  view.validated.captureReady=false;assert.equal(view.canControlAnchor(anchor),false);view.validated.captureReady=true;
  view.validated.anchors=[{...anchor,origin:'model'}];assert.equal(view.canControlAnchor(anchor),false);
  view.validated.anchors=[{...anchor,x:.7}];assert.equal(view.canControlAnchor(anchor),false);
  view.validated.anchors=[anchor];view.host.overlayEditor.active=true;assert.equal(view.canControlAnchor(anchor),false);
});
function element(){return roomViewElement();}
function experienceFixture(){
 const elements=new Map(),buttons=['3d','live','photo'].map(mode=>({...element(),dataset:{mode}}));
 const e=Object.create(RoomExperience.prototype),selection={type:'device',id:'light.synthetic_live_review'};
 const counts={stops:0,persist:[],commands:0,models:0};
 Object.assign(e,{active:true,roomId:'synthetic-room',cameraId:'synthetic-camera',photoId:'synthetic-photo',mode:'live',selection,
  selectedAnchor:{entityId:selection.id,verified:true,origin:'user',source:'video',x:.3,y:.4},
  state:{photos:[{id:'synthetic-photo'}],views:[],job:null,deviceIds:[]},selectionBar:element(),stage:element(),panel:element(),status:element(),navigation:element(),header:{...element(),querySelectorAll:()=>buttons,querySelector(){return element()}},
  q(key){if(!elements.has(key))elements.set(key,element());return elements.get(key)},
  stopLive(){counts.stops++},updateActive(){},renderSelection(){},renderAngles(){},syncSupportUI(){},fitPhoto(){},
  persist(patch){counts.persist.push(patch)},app:{edit:false,root:{dataset:{}},layout:{rooms:[{id:'synthetic-room'}]},catalog:{devices:[]},scene:{focusRoom(){}},control(){counts.commands++}}});
 return {e,selection,counts,buttons};
}
test('independent: viewing the same room in live, photo and 3D preserves the canonical device selection without issuing commands',()=>{
 const {e,selection,counts,buttons}=experienceFixture();
 for(const mode of ['photo','3d','live']){
  e.setMode(mode);assert.equal(e.mode,mode);assert.equal(e.roomId,'synthetic-room');assert.equal(e.selection,selection);
  assert.equal(e.cameraId,'synthetic-camera');assert.equal(e.photoId,'synthetic-photo');
  assert.equal(buttons.filter(button=>button.getAttribute('aria-pressed')==='true').length,1);
 }
 assert.equal(counts.commands,0);assert.equal(counts.models,0);assert.equal(counts.stops,2);
 assert.deepEqual(counts.persist.map(p=>p.mode),['photo','3d','live']);
});
test('independent: unavailable media preserves the requested presentation and selected device without issuing requests',t=>{
 unavailableViewDocument(t);const {e,selection,counts}=experienceFixture();e.mode='3d';e.state.photos=[];
 e.setMode('photo');assert.equal(e.mode,'photo');assert.equal(e.viewUnavailable,true);assert.equal(e.stage.hidden,true);assert.equal(e.panel.hidden,false);assert.equal(e.selection,selection);assert.equal(counts.persist.length,0);
 assert.match(e.unavailableViewNode.children[1].textContent,/还没有参考照片/);
 e.cameraId=null;e.setMode('live');assert.equal(e.mode,'live');assert.equal(e.viewUnavailable,true);assert.equal(e.selection,selection);assert.equal(counts.persist.length,0);assert.equal(counts.commands,0);assert.equal(counts.models,0);
 assert.match(e.unavailableViewNode.children[1].textContent,/还没有关联可用摄像头/);
});
