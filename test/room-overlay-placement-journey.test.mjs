import test from 'node:test';
import assert from 'node:assert/strict';
import {RoomOverlayEditor} from '../home3d/room-overlay-editor.mjs';
function element(){const controls=new Map();return {style:{},dataset:{},children:[],value:'',hidden:false,attributes:new Map(),setAttribute(k,v){this.attributes.set(k,v)},getAttribute(k){return this.attributes.get(k)??null},removeAttribute(k){this.attributes.delete(k)},append(...items){this.children.push(...items)},replaceChildren(...items){this.children=items},before(){},remove(){},focus(){this.focused=true},addEventListener(){},removeEventListener(){},setPointerCapture(){},releasePointerCapture(){},getBoundingClientRect(){return{left:10,top:20,width:200,height:100}},querySelector(s){if(!controls.has(s))controls.set(s,element());return controls.get(s)}}}
async function fixture(t,{video=false}={}){
 const previous={document:globalThis.document,Option:globalThis.Option,DeviceModel:globalThis.DeviceModel,HomeUI:globalThis.HomeUI};
 Object.assign(globalThis,{document:{createElement:element},Option:class{constructor(label,value){this.label=label;this.value=value}},DeviceModel:{describe:d=>({name:d.entity_id})},HomeUI:{confirm:async()=>false}});t.after(()=>Object.assign(globalThis,previous));
 const stage=element(),image={...element(),naturalWidth:200,parentElement:stage},nodes=new Map(),devices=['light.synthetic_a','light.synthetic_b','fan.synthetic_c'].map(entity_id=>({entity_id})),requests=[];
 let commands=0,revision=0,anchors=[];
 const state=()=>({photos:[{id:'synthetic-photo'}],contextToken:'synthetic-photo-'+revision,overlayToken:'synthetic-video-'+revision,markerRevision:revision,checkedAt:Date.now(),anchors:[...anchors],manualEntityIds:anchors.map(a=>a.entityId),views:[{photoId:'synthetic-photo',anchors:[...anchors],manualEntityIds:anchors.map(a=>a.entityId)}]});
 const host={roomId:'synthetic-room',cameraId:'synthetic-camera-a',photoId:'synthetic-photo',mode:video?'live':'photo',state:state(),panel:element(),selection:null,
  devices:()=>devices,currentView(){return this.state.views[0]},path:s=>'/synthetic/rooms/synthetic-room'+s,q:s=>{if(s==='[data-rx-photo]')return image;if(!nodes.has(s))nodes.set(s,element());return nodes.get(s)},render(){this.rendered=(this.rendered||0)+1},
  video:{showingLive:true,image,generation:4,validated:state(),present(){},lastCheck:0},app:{edit:false,root:{dataset:{}},openControl(){commands++},api:async(url,options)=>{const input=JSON.parse(options.body);requests.push({url,input});revision++;anchors=anchors.filter(a=>a.entityId!==input.entityId);if(!input.remove)anchors.push({entityId:input.entityId,x:input.x,y:input.y,origin:'user',verified:true,manual:true});return state()}}};
 const editor=new RoomOverlayEditor(host);await editor.open();return{editor,host,requests,devices,image,commands:()=>commands};
}
const pointer=(type,x,y,id=1)=>({type,clientX:x,clientY:y,pointerId:id,button:0,preventDefault(){},stopImmediatePropagation(){}});
for(const video of [false,true])test(`${video?'video':'photo'} placement saves one device and continues with the next, using returned revision without commands`,async t=>{
 const f=await fixture(t,{video});f.editor.pick(pointer('click',60,70));await f.editor.save();
 assert.equal(f.editor.active,true);assert.equal(f.editor.entityId,f.devices[1].entity_id);assert.equal(f.editor.point,null);assert.equal(f.editor.dirty,false);assert.equal(f.editor.markerRevision,1);
 f.editor.pick(pointer('click',160,50));await f.editor.save();assert.equal(f.editor.entityId,f.devices[2].entity_id);assert.equal(f.requests[1].input.markerRevision,1);assert.equal(f.requests[1].input.contextToken,video?'synthetic-video-1':'synthetic-photo-1');assert.equal(f.commands(),0);
 assert.deepEqual(f.requests.map(r=>({id:r.input.entityId,x:r.input.x,y:r.input.y})),[{id:f.devices[0].entity_id,x:.25,y:.5},{id:f.devices[1].entity_id,x:.75,y:.3}]);
});
test('touch/mouse placement drag stays within image, supports pointer cancel and undo without writes',async t=>{
 const f=await fixture(t);f.editor.dragStart(pointer('pointerdown',60,70));f.editor.dragMove(pointer('pointermove',260,0));assert.deepEqual(f.editor.point,{x:1,y:0});f.editor.dragEnd(pointer('pointercancel',260,0));assert.equal(f.editor.point,null);assert.equal(f.editor.dirty,false);
 f.editor.dragStart(pointer('pointerdown',70,60,2));f.editor.dragMove(pointer('pointermove',100,80,2));f.editor.dragEnd(pointer('pointerup',110,90,2));assert.deepEqual(f.editor.point,{x:.5,y:.7});assert.equal(f.editor.dirty,true);
 f.editor.undo();assert.equal(f.editor.point,null);assert.equal(f.editor.dirty,false);assert.equal(f.requests.length,0);assert.equal(f.commands(),0);
});
test('unsaved movement cannot be silently discarded by choosing another device or finishing',async t=>{
 const f=await fixture(t);f.editor.pick(pointer('click',60,70));f.editor.choose(f.devices[1].entity_id);assert.equal(f.editor.entityId,f.devices[0].entity_id);assert.match(f.editor.message.textContent,/先保存/);
 await f.editor.finish();assert.equal(f.editor.active,true);assert.equal(f.editor.dirty,true);globalThis.HomeUI.confirm=async()=>true;await f.editor.finish();assert.equal(f.editor.active,false);assert.equal(f.requests.length,0);
});
test('keyboard fine adjustment and undo restore saved coordinates without actuating devices',async t=>{
 const f=await fixture(t);f.editor.key({key:'ArrowRight',shiftKey:true,preventDefault(){}});assert.deepEqual(f.editor.point,{x:.55,y:.5});await f.editor.save();f.editor.choose(f.devices[0].entity_id);f.editor.key({key:'ArrowDown',preventDefault(){}});assert.deepEqual(f.editor.point,{x:.55,y:.51});f.editor.undo();assert.deepEqual(f.editor.point,{x:.55,y:.5});assert.equal(f.commands(),0);
});
test('camera switch invalidates pending drag, save and old finish confirmation',async t=>{
 const f=await fixture(t,{video:true});f.host.cameraId='synthetic-camera-b';f.editor.dragStart(pointer('pointerdown',60,70));assert.equal(f.editor.point,null);f.editor.point={x:.2,y:.3};f.editor.dirty=true;await f.editor.save();assert.equal(f.requests.length,0);assert.match(f.editor.message.textContent,/视角已变化/);
});

test('a rendering failure after a durable save is reported as saved and cannot retry the write blindly',async t=>{
 const f=await fixture(t);f.editor.pick(pointer('click',60,70));f.host.render=()=>{throw Error('Synthetic render failure')};await f.editor.save();
 assert.equal(f.requests.length,1);assert.equal(f.editor.active,true);assert.equal(f.editor.dirty,false);assert.equal(f.editor.needsReview,true);assert.match(f.editor.message.textContent,/位置已保存/);await f.editor.save();assert.equal(f.requests.length,1);assert.equal(f.commands(),0);
});

test('continuous video placement requires a fresh returned view token before the next device can save',async t=>{
 const f=await fixture(t,{video:true}),api=f.host.app.api;f.host.app.api=async(...args)=>({...await api(...args),overlayToken:null});f.editor.pick(pointer('click',60,70));await f.editor.save();
 assert.equal(f.requests.length,1);assert.equal(f.editor.active,true);assert.equal(f.editor.token,null);f.editor.pick(pointer('click',160,50));await f.editor.save();assert.equal(f.requests.length,1);assert.equal(f.editor.bar.querySelector('[data-save]').disabled,true);
});

test('video save and explicit recheck keep the chosen camera query independently of default preference',async t=>{
 const f=await fixture(t,{video:true});f.editor.pick(pointer('click',60,70));await f.editor.save();
 assert.equal(f.requests[0].url,'/synthetic/rooms/synthetic-room/video/anchor?cameraId=synthetic-camera-a');
 let recheckPath;f.host.app.api=async url=>{recheckPath=url;return{overlayToken:'synthetic-fresh-token',markerRevision:4}};
 await f.editor.recheck();assert.equal(recheckPath,'/synthetic/rooms/synthetic-room/video?cameraId=synthetic-camera-a');assert.equal(f.editor.token,'synthetic-fresh-token');assert.equal(f.editor.needsReview,true);
});

test('409 preserves the failed draft and error while restoring Undo, then recheck never submits implicitly',async t=>{
 const f=await fixture(t,{video:true});f.editor.pick(pointer('click',60,70));let writes=0;
 f.host.app.api=async(_url,options)=>{if(options){writes++;throw Object.assign(Error('Synthetic camera context changed'),{status:409})}return{overlayToken:'synthetic-fresh-token',markerRevision:5}};
 await f.editor.save();assert.equal(f.editor.bar.querySelector('[data-undo]').disabled,false);assert.equal(f.editor.bar.querySelector('[data-save]').disabled,true);assert.equal(f.editor.dirty,true);assert.match(f.editor.message.textContent,/Synthetic camera context changed/);
 await f.editor.recheck();assert.equal(f.editor.bar.querySelector('[data-undo]').disabled,false);assert.equal(f.editor.bar.querySelector('[data-save]').disabled,true);assert.equal(f.editor.token,'synthetic-fresh-token');assert.equal(writes,1);assert.match(f.editor.message.textContent,/重新读取/);
 f.editor.undo();assert.equal(f.editor.dirty,false);assert.equal(f.editor.point,null);assert.equal(f.editor.bar.querySelector('[data-undo]').disabled,true);assert.equal(writes,1);assert.equal(f.commands(),0);
});
