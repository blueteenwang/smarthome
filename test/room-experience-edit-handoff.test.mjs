import test from 'node:test';
import assert from 'node:assert/strict';
import {RoomExperience} from '../home3d/room-experience.mjs';
test.beforeEach(t=>{const old=globalThis.Option;globalThis.Option=class{constructor(text,value){this.text=text;this.value=value}};t.after(()=>{globalThis.Option=old})});
function element(){const attrs=new Map();return {children:[],querySelectorAll(){return[]},replaceChildren(...children){this.children=children},hidden:false,inert:false,setAttribute:(key,value)=>attrs.set(key,value),removeAttribute:key=>attrs.delete(key),getAttribute:key=>attrs.get(key)}}
function fixture(){
 const f=Object.create(RoomExperience.prototype),elements=new Map();let resolve,reject;const pending=new Promise((a,b)=>{resolve=a;reject=b});
 const counts={reads:0,renders:0,modes:[],stops:0,active:0,closes:0};
 Object.assign(f,{sequence:0,active:true,mode:'live',roomId:'synthetic-room',stage:element(),panel:element(),header:element(),navigation:element(),status:element(),selectionBar:element(),overlayEditor:{active:false,close(){counts.closes++}},q(key){if(!elements.has(key))elements.set(key,element());return elements.get(key)},stopLive(){counts.stops++},render(){counts.renders++},setMode(mode){counts.modes.push(mode)},updateActive(){counts.active++},app:{edit:false,active:true,layout:{rooms:[{id:'synthetic-room',name:'Synthetic room'}],devices:[],revision:1},root:{dataset:{spaceView:'real'}},select(){},api(){counts.reads++;return pending}}});
 const state={photos:[{id:'synthetic-photo'}],cameras:[{id:'synthetic-camera'}],camera:{id:'synthetic-camera'},preferences:{mode:'live'},views:[],job:{status:'running'}};
 return {f,counts,resolve:()=>resolve(state),reject:()=>reject(Error('Synthetic read failure'))};
}
function editable(f){assert.equal(f.stage.hidden,false);assert.equal(f.stage.inert,false);assert.equal(f.stage.getAttribute('aria-busy'),undefined);assert.equal(f.panel.inert,false);assert.equal(f.panel.getAttribute('aria-busy'),undefined);assert.equal(f.panel.hidden,true);assert.equal(f.status.hidden,true);assert.equal(f.navigation.hidden,true);assert.equal(f.selectionBar.hidden,true);assert.equal(f.mode,'3d');assert.equal(f.app.root.dataset.spaceView,'3d')}
for(const response of ['success','error'])for(const exitBeforeReply of [false,true])test(`edit handoff unlocks pending room selection and fences late ${response}, edit exit=${exitBeforeReply}`,async()=>{
 const {f,counts,resolve,reject}=fixture();const reading=f.chooseRoom('synthetic-room');assert.equal(f.stage.inert,true);assert.equal(f.panel.inert,true);assert.equal(f.panel.getAttribute('aria-busy'),'true');
 f.app.edit=true;f.reconcileLayout();editable(f);assert.equal(f.state,null);assert.equal(f.photoId,null);assert.equal(f.cameraId,null);
 if(exitBeforeReply)f.app.edit=false;
 response==='success'?resolve():reject();await reading;editable(f);assert.equal(f.state,null);assert.equal(counts.renders,0);assert.deepEqual(counts.modes,[]);assert.equal(f.poll,null);assert.equal(f.q('[data-rx-error]').textContent,undefined);
});
test('even an unchanged layout must transfer ownership to edit and cancel polling, live and overlay work',()=>{
 const {f,counts}=fixture();f.layoutSignature=JSON.stringify({rooms:f.app.layout.rooms,devices:[],revision:1});f.overlayEditor.active=true;f.panel.inert=true;f.stage.inert=true;f.stage.setAttribute('aria-busy','true');f.panel.setAttribute('aria-busy','true');
 f.poll=setTimeout(()=>assert.fail('Old view poll must not run'),1000);f.app.edit=true;f.reconcileLayout();editable(f);assert.equal(counts.closes,1);assert.equal(counts.stops,1);assert.equal(f.poll,null);assert.equal(f.layoutSignature,null);
});
test('entering edit while a read is pending remains usable even before explicit reconciliation',async()=>{
 const {f,counts,resolve}=fixture();const reading=f.chooseRoom('synthetic-room');f.app.edit=true;resolve();await reading;editable(f);assert.equal(counts.renders,0);assert.deepEqual(counts.modes,[]);
});
test('refresh, room selection and late view-mode requests cannot lock or reopen the editing stage',async()=>{
 const {f,counts}=fixture();f.app.edit=true;
 assert.equal(await f.refresh(),false);await f.chooseRoom('synthetic-room');RoomExperience.prototype.setMode.call(f,'live');RoomExperience.prototype.setMode.call(f,'photo');
 editable(f);assert.equal(counts.reads,0);assert.equal(counts.renders,0);assert.deepEqual(counts.modes,[]);
});
test('an old successful read cannot restore photo/live after edit hands ownership to a newer read',async()=>{
 const {f,counts,resolve}=fixture();const old=f.chooseRoom('synthetic-room');f.app.edit=true;f.reconcileLayout();f.app.edit=false;
 f.sequence++;f.state={synthetic:'newer state'};f.mode='3d';resolve();await old;assert.deepEqual(f.state,{synthetic:'newer state'});assert.deepEqual(counts.modes,[]);assert.equal(counts.renders,0);assert.equal(f.stage.inert,false);
});

test('editing refreshes renamed space options and clears a deleted selected room without requests',()=>{
 const {f,counts}=fixture();f.app.edit=true;f.app.layout.rooms[0].name='Synthetic renamed';f.reconcileLayout();
 const select=f.q('[data-rx-room]');assert.equal(select.value,'synthetic-room');assert.ok(select.children.some(option=>option.value==='synthetic-room'&&option.text==='Synthetic renamed'));editable(f);
 f.app.layout.rooms=[];f.reconcileLayout();assert.equal(f.roomId,null);assert.equal(select.value,'');assert.deepEqual(select.children.map(option=>option.value),['']);assert.equal(counts.reads,0);editable(f);
});

function realRendering(f){
 const buttons=['3d','photo','live'].map(mode=>({...element(),dataset:{mode},disabled:true}));
 f.header.querySelectorAll=()=>buttons;f.render=RoomExperience.prototype.render;
 for(const method of ['renderNavigation','renderPhoto','renderDevices','renderSelection'])f[method]=()=>{};
 f.q('[data-rx-camera]').parentElement={};return buttons;
}
test('the last bare refresh unlocks viewing modes even when the selecting chooseRoom continuation was superseded',async()=>{
 const {f,counts}=fixture(),buttons=realRendering(f),requests=[];f.mode='3d';f.active=false;
 f.app.api=()=>new Promise(resolve=>requests.push(resolve));
 const choosing=f.chooseRoom('synthetic-room'),newest=f.refresh();
 const state={photos:[{id:'synthetic-photo'}],cameras:[{id:'synthetic-camera',name:'Synthetic camera'}],camera:{id:'synthetic-camera'},preferences:{mode:'live'},views:[],objects:[],job:null};
 requests[0](state);await choosing;assert.ok(buttons.every(button=>button.disabled));assert.deepEqual(counts.modes,[]);
 requests[1](state);assert.equal(await newest,true);assert.ok(buttons.every(button=>!button.disabled));assert.equal(buttons[0].getAttribute('aria-pressed'),'true');assert.equal(buttons[1].getAttribute('aria-pressed'),'false');assert.equal(buttons[2].getAttribute('aria-pressed'),'false');assert.equal(f.header.hidden,false);assert.equal(f.stage.inert,false);assert.deepEqual(counts.modes,[]);assert.equal(f.mode,'3d');
});
test('rendered mode controls stay constrained without a room or during edit and reflect the actual photo mode',()=>{
 const {f}=fixture(),buttons=realRendering(f);f.state={photos:[],cameras:[],views:[],job:null};f.mode='photo';f.render();assert.ok(buttons.every(button=>!button.disabled));assert.equal(buttons[1].getAttribute('aria-pressed'),'true');
 f.roomId=null;f.render();assert.ok(buttons.every(button=>button.disabled&&button.getAttribute('aria-pressed')==='false'));assert.equal(f.header.hidden,true);
 f.roomId='synthetic-room';f.app.edit=true;f.render();editable(f);assert.equal(buttons[0].disabled,false);assert.equal(buttons[0].getAttribute('aria-pressed'),'true');assert.ok(buttons.slice(1).every(button=>button.disabled&&button.getAttribute('aria-pressed')==='false'));
});

test('a view selected during the initial room read cannot be overwritten by its old 3D restoration',async()=>{
 const {f,resolve,counts}=fixture();f.mode='3d';f.app.root.dataset.spaceView='3d';
 f.header.querySelectorAll=()=>[];f.header.querySelector=()=>element();f.app.scene={focusRoom(){}};f.currentView=()=>null;f.renderSelection=()=>{};f.renderAngles=()=>{};f.syncSupportUI=()=>{};
 f.setMode=RoomExperience.prototype.setMode;
 // refresh writes state/render synchronously before chooseRoom's awaited continuation.
 // The navigation can commit a newer view from that render's family event.
 f.render=()=>f.setMode('live',{persist:false,focus:false});
 const reading=f.chooseRoom('synthetic-room',{from3d:true,familyMode:'3d'});resolve();await reading;
 assert.equal(f.mode,'live');assert.equal(f.app.root.dataset.spaceView,'real');assert.equal(f.panel.hidden,false);assert.equal(f.stage.hidden,true);assert.equal(f.q('.rx-live').hidden,false);assert.deepEqual(counts.modes,[]);clearTimeout(f.poll);
});
