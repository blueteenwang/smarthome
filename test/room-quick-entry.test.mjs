import Layout from '../home-layout-model.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {devicePins,pinState,pinIcon,arrangeRoomLabels,arrangeDevicePins,unclutterLabels,deviceSelectionSummary} from '../home3d/display-policy.mjs';
import {deviceVisualKind} from '../home3d/device-presentation.mjs';
import {DeviceChangeFeedback} from '../home3d/device-change-feedback.mjs';
const source=fs.readFileSync('home3d/app.mjs','utf8'),css=fs.readFileSync('home3d/workspace.css','utf8');
const start=source.indexOf('  renderLabels() {'),end=source.indexOf('\n  async focusDeviceForPlacement(',start),fitStart=source.indexOf('    this.el("fit").onclick ='),fitEnd=source.indexOf('    this.el("cut").onclick',fitStart);
function fixture({edit=false}={}){
 const clock={value:0},calls={focus:[],choose:[],selection:[],overview:0},layer={children:[],replaceChildren(){this.children=[]},append(n){this.children.push(n)}};
 const node=tag=>({tag,dataset:{},attrs:{},children:[],style:{},classList:{toggle(){}},append(...n){this.children.push(...n)},setAttribute(k,v){this.attrs[k]=v},querySelector(selector){return selector==='[data-presence-badge]'?this.children.find(c=>Object.hasOwn(c.dataset||{},'presenceBadge')):null}});
 const context=vm.createContext({document:{createElement:node,hidden:false},performance:{now:()=>clock.value},matchMedia:()=>({matches:false}),devicePins,pinState,pinIcon,deviceVisualKind,DeviceChangeFeedback,deviceSelectionSummary,arrangeRoomLabels,arrangeDevicePins,unclutterLabels,bindDevicePin(){},G:{...Layout,area:()=>9,interior:()=>({x:0,z:0})}});
 vm.runInContext('globalThis.View=class {'+source.slice(start,end)+'\n bindFit(){'+source.slice(fitStart,fitEnd)+'}}',context);
 const fit={},room={id:'synthetic-room',name:'示例空间',points:[]},app=Object.assign(new context.View(),{active:true,edit,labels:true,layout:{rooms:[room],devices:[]},catalog:{devices:[]},controlBusy:new Set(),selected:null,root:{dataset:{}},el:key=>key==='fit'?fit:layer,visibleDevices:()=>[],renderProperties(){},renderSpaces(){},clearLightPreview(){},renderDeviceResult(){},viewButtons(){},status(){},updateHouseholdContext(){},syncEditNavigationControls(){},syncNavigationBack(){},scene:{setSelection:s=>calls.selection.push(s),focusRoom:(id,o)=>{calls.focus.push({id,options:o});return true}}});
 app.experience={lock:false,roomId:null,mode:'3d',onSelection(){assert.equal(this.lock,true,'quick entry suppresses duplicate experience selection fetch')},chooseRoom(id,options){calls.choose.push({id,options});this.roomId=id;this.mode=options.familyMode},showOverview(){calls.overview++;this.roomId=null;app.selected=null}};
 app.bindFit();app.renderLabels();return{app,calls,clock,room,fit,label:app.labelNodes[0].node};
}
const event=(extra={})=>({pointerId:1,clientX:10,clientY:10,button:0,isPrimary:true,detail:1,stopPropagation(){},...extra});

test('browse room names are native accessible controls and perform one coordinated smooth room focus',()=>{
 const f=fixture();assert.equal(f.label.tag,'button');assert.equal(f.label.type,'button');assert.equal(f.label.attrs['aria-label'],'进入示例空间');assert.equal(f.label.attrs['aria-hidden'],undefined);
 f.label.onpointerdown(event());f.clock.value=100;f.label.onpointerup(event());f.label.onclick(event());assert.equal(f.calls.focus.length,1);assert.equal(f.calls.focus[0].id,f.room.id);assert.equal(f.calls.focus[0].options.select,false);assert.equal(f.calls.choose.length,1);assert.equal(f.calls.choose[0].options.from3d,true);assert.equal(f.calls.choose[0].options.familyMode,'3d');assert.equal(f.app.experience.lock,false);assert.equal(f.app.selected.id,f.room.id);
 f.fit.onclick();assert.equal(f.calls.overview,1);assert.equal(f.app.experience.roomId,null);
});

test('drag, long hold, cancellation and nonprimary pointer gestures never enter another space',()=>{
 for(const mode of ['drag','hold','cancel','secondary']){const f=fixture();f.label.onpointerdown(event(mode==='secondary'?{isPrimary:false}:{}));if(mode==='drag')f.label.onpointermove(event({clientX:30}));if(mode==='hold')f.clock.value=700;if(mode==='cancel')f.label.onpointercancel(event());f.label.onpointerup(event());f.label.onclick(event());assert.equal(f.calls.focus.length,0,mode);assert.equal(f.calls.choose.length,0,mode)}
});

test('keyboard activation remains available after a cancelled pointer gesture',()=>{
 const f=fixture();f.label.onpointerdown(event());f.label.onpointercancel(event());f.label.onclick(event({detail:0}));assert.equal(f.calls.focus.length,1);
});

test('entry preserves selection guards and rejects editing, drawing, inactive, busy and family transitions',()=>{
 for(const patch of [{edit:true},{drawing:{}},{active:false},{busy:true},{pinPressed:true},{familyTransition:1},{pendingProperties:true,applyProperties:()=>false},{experience:{overlayEditor:{active:true,canLeave:()=>false},lock:false}}]){const f=fixture();Object.assign(f.app,patch);assert.equal(f.app.enterRoom(f.room.id),false);assert.equal(f.calls.focus.length,0);assert.equal(f.calls.choose.length,0)}
 const f=fixture();assert.equal(f.app.enterRoom('synthetic-missing'),false);assert.equal(f.calls.focus.length,0);
});

test('editing room captions remain passive and repeated room entry does not fetch or change device targets',()=>{
 const editing=fixture({edit:true});assert.equal(editing.label.tag,'div');assert.equal(editing.label.attrs['aria-hidden'],'true');assert.equal(editing.label.onclick,undefined);
 const f=fixture(),before=JSON.stringify(f.app.layout);f.app.enterRoom(f.room.id);f.app.enterRoom(f.room.id);assert.equal(f.calls.focus.length,2);assert.equal(f.calls.choose.length,1);assert.equal(JSON.stringify(f.app.layout),before);
 assert.match(css,/\.h3-labels>button\.h3-room-label\{[^}]*pointer-events:auto[^}]*min-width:44px[^}]*min-height:44px/);assert.match(css,/\.h3-labels>button\.h3-room-label:focus-visible/);
});

test('existing experience locks are restored and an asynchronous room change starts exactly once',()=>{
 const locked=fixture();locked.app.experience.lock=true;assert.equal(locked.app.enterRoom(locked.room.id),true);assert.equal(locked.app.experience.lock,true);assert.equal(locked.calls.choose.length,0);
 const changing=fixture();let settle;changing.app.experience.chooseRoom=(id,options)=>{changing.calls.choose.push({id,options});changing.app.experience.roomId=id;return new Promise(r=>settle=r)};
 changing.app.enterRoom(changing.room.id);changing.app.enterRoom(changing.room.id);assert.equal(changing.calls.choose.length,1);assert.equal(changing.app.experience.lock,false);settle();
 const rejected=fixture();rejected.app.pendingProperties=true;rejected.app.applyProperties=()=>false;assert.equal(rejected.app.enterRoom(rejected.room.id),false);assert.equal(rejected.app.experience.lock,false);assert.equal(rejected.calls.focus.length,0);assert.equal(rejected.calls.choose.length,0);
});

test('failed room focus restores selection and never opens the destination experience',()=>{
 const f=fixture();f.app.scene.focusRoom=()=>false;assert.equal(f.app.enterRoom(f.room.id),false);assert.equal(f.app.selected,null);assert.equal(f.calls.choose.length,0);assert.equal(f.app.experience.lock,false);
});

test('real scene pointer handling only enters the same room on a short primary tap and retains device/edit behavior',()=>{
 const sceneSource=fs.readFileSync('home3d/scene.mjs','utf8'),a=sceneSource.indexOf('  down(e) {'),b=sceneSource.indexOf('\n  cancelDrag()',a),navStart=sceneSource.indexOf('  navigateRoom(roomId) {'),navEnd=sceneSource.indexOf('  setPositionPicking(',navStart);assert.ok(a>=0&&b>a);
 function sceneFixture({edit=false,hit={type:'room',id:'synthetic-room',roomFloor:true,world:{x:0,y:.11,z:0}}}={}){
  const clock={value:0},calls={entry:[],select:[],control:[],drag:[]},context=vm.createContext({performance:{now:()=>clock.value},setTimeout,clearTimeout});
  const cancelStart=sceneSource.indexOf('  cancelInteriorEntry('),cancelEnd=sceneSource.indexOf('  setInteriorFov(',cancelStart);assert.ok(cancelStart>=0&&cancelEnd>cancelStart);
  vm.runInContext('globalThis.Scene=class {'+sceneSource.slice(a,b)+sceneSource.slice(navStart,navEnd)+sceneSource.slice(cancelStart,cancelEnd)+'}',context);
  const scene=Object.assign(new context.Scene(),{edit,drawing:false,renderer:{domElement:{setPointerCapture(){},releasePointerCapture(){},style:{}}},controls:{enabled:true},pick:()=>hit,point:()=>({x:0,z:0}),positionFloor:point=>({point,roomId:hit.id}),cb:{enterRoom:id=>calls.entry.push(id),select:s=>calls.select.push(s),control:id=>calls.control.push(id),drag:e=>calls.drag.push(e)}});return{scene,clock,calls,setHit:value=>hit=value};
 }
 const tap=sceneFixture();tap.scene.down(event());tap.clock.value=120;tap.scene.up(event());assert.deepEqual(tap.calls.entry,['synthetic-room']);assert.equal(tap.calls.select.length,0);
 for(const mode of ['hold','drag','cross-room','secondary']){const f=sceneFixture();f.scene.down(event());if(mode==='hold')f.clock.value=700;if(mode==='drag')f.scene.move(event({clientX:30}));if(mode==='cross-room')f.setHit({type:'room',id:'synthetic-other'});if(mode==='secondary')f.scene.down(event({isPrimary:false,pointerId:2}));f.scene.up(event(mode==='drag'?{clientX:30}:{}));assert.equal(f.calls.entry.length,0,mode)}
 const device=sceneFixture({hit:{type:'device',id:'light.synthetic'}});device.scene.down(event());device.scene.up(event());assert.deepEqual(device.calls.control,['light.synthetic']);assert.equal(device.calls.entry.length,0);
 const editing=sceneFixture({edit:true});editing.scene.down(event());editing.scene.up(event());assert.equal(editing.calls.entry.length,0);assert.equal(editing.calls.select[0].type,'room');assert.equal(editing.calls.drag[0].phase,'start');
 const points=[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}],layout={rooms:[{id:'synthetic-a',x:0,z:0,rotation:0,points,openings:[{wall:1,type:'sliding',offset:.5,width:1.2}]},{id:'synthetic-b',x:4.1,z:0,rotation:0,points,openings:[{wall:3,type:'sliding',offset:.5,width:1.2}]}]};
 const portal=sceneFixture({hit:{type:'room',id:'synthetic-a',wall:1,walkPortal:true,world:{x:2,y:1,z:0}}});portal.scene.layout=layout;portal.scene.focusedRoomId='synthetic-a';portal.scene.down(event());portal.scene.up(event());assert.deepEqual(portal.calls.entry,[],'a door never starts movement into the adjacent room');assert.equal(portal.calls.select[0].id,'synthetic-a');
 const wall=sceneFixture({hit:{type:'room',id:'synthetic-a',wall:1,world:{x:2,y:1,z:0}}});wall.scene.down(event());wall.scene.up(event());assert.equal(wall.calls.entry.length,0,'wall faces never become floor destinations');
});
