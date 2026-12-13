import {spatialDeviceNavigationTarget} from '../home3d/spatial-device-navigation.mjs';
import * as fridgeBinding from '../home3d/fridge-binding.mjs';
import {syncFridgePanel} from '../home3d/fridge-panel.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import HomeLayout from '../home-layout-model.js';
import Model from '../device-model.js';
import {devicePanelMarkup,syncDevicePanelControls} from '../home3d/device-panel-controls.mjs';
import {devicesForRoom} from '../home3d/display-policy.mjs';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
function fixture(){
 const frames=new Map(),resizes=[],focus=[],nodes={};let next=0;
 const doc={defaultView:{requestAnimationFrame(fn){frames.set(++next,fn);return next;},cancelAnimationFrame(id){frames.delete(id);}},createElement(tag){const n=node();if(tag==='div')n.parts={select:node(),small:node()};return n;}};
 function node(){return {dataset:{},hidden:false,attributes:{},ownerDocument:doc,setAttribute(k,v){this.attributes[k]=v;},before(e){nodes[e.className==='h3-room-card-heading'?'heading':'expand']=e;},querySelector(s){return this.parts?.[s]??null;},focus(){focus.push(this);}};}
 nodes.inspector=node();nodes.inspectorTitle=node();nodes.properties={scrollTop:175};nodes.closeInspector=node();nodes.immersive=node();nodes.scene={getBoundingClientRect:()=>({width:390,height:260})};nodes.inspector.querySelector=s=>s==='[data-room-sheet-expand]'?nodes.expand:s==='.h3-room-card-heading'?nodes.heading:null;
 const realm=vm.createContext({spatialDeviceNavigationTarget,...fridgeBinding,syncFridgePanel,HomeLayout,DeviceModel:Model,devicesForRoom,console:{info(){}}});vm.runInContext(source+'\nthis.App=Home3DApp;',realm);
 const app=Object.assign(Object.create(realm.App.prototype),{active:true,selected:{type:'room',id:'a'},edit:false,layout:{rooms:[{id:'a',name:'演示空间甲'},{id:'b',name:'演示空间乙'}],devices:[]},catalog:{devices:[]},root:{ownerDocument:doc,dataset:{}},el:key=>nodes[key],scene:{resizeViewport:(...args)=>resizes.push(args)},inspectorToggle:{foldButton:node(),restoreButton:node()}});
 return {app,nodes,frames,resizes,focus,flush(){const q=[...frames.values()];frames.clear();q.forEach(fn=>fn());}};
}
test('room selection opens one device rail, keeps same-room reading position and resets on room switch',()=>{
 const f=fixture();f.app.syncRoomCardPanel();const expand=f.nodes.expand;
 assert.equal(f.app.root.dataset.roomPanel,'open');assert.equal(f.nodes.inspector.dataset.roomCards,'true');assert.equal(f.nodes.properties.scrollTop,0);
 f.nodes.properties.scrollTop=260;f.app.syncRoomCardPanel();assert.equal(f.nodes.properties.scrollTop,260);assert.equal(f.nodes.expand,expand);
 expand.onclick();assert.equal(f.app.root.dataset.roomPanel,'expanded');assert.equal(expand.attributes['aria-expanded'],'true');
 f.app.selected={type:'room',id:'b'};f.app.syncRoomCardPanel();assert.equal(f.app.root.dataset.roomPanel,'open');assert.equal(f.nodes.properties.scrollTop,0);assert.equal(expand.attributes['aria-expanded'],'false');assert.equal(f.nodes.inspector.attributes['aria-label'],'演示空间乙的设备');
 f.flush();assert.equal(f.resizes.length,1,'pending resize should be coalesced');assert.equal(f.resizes[0][1].reframe,true);assert.equal(f.resizes[0][1].smooth,true,'final panel bounds should retarget the camera smoothly');
});
test('fold, close, edit and device selection release reserved room canvas space',()=>{
 for(const change of [f=>f.nodes.inspector.hidden=true,f=>f.app.selected=null,f=>f.app.edit=true,f=>f.app.selected={type:'device',id:'light.synthetic'}]){
  const f=fixture();f.app.syncRoomCardPanel();change(f);f.app.syncRoomCardPanel();assert.equal(f.app.root.dataset.roomPanel,'closed');
  if(f.app.edit||f.app.selected?.type!=='room')assert.equal(f.nodes.inspector.dataset.roomCards,'false');
  f.flush();assert.equal(f.resizes.length,1);
 }
});
test('room close returns keyboard focus to original room label and respects failed leave guards',()=>{
 const f=fixture(),label={...f.nodes.immersive,focus(){f.focus.push(label);}};f.app.labelNodes=[{room:{id:'a'},node:label}];
 f.app.select=()=>false;assert.equal(f.app.closeInspector(),false);assert.equal(f.focus.length,0);
 f.app.select=()=>true;assert.equal(f.app.closeInspector(),true);assert.equal(f.focus.at(-1),label);
 label.hidden=true;f.app.closeInspector();assert.equal(f.focus.at(-1),f.nodes.immersive);
});
test('room panel refresh does not schedule repeated camera work when state is unchanged',()=>{
 const f=fixture();f.app.syncRoomCardPanel();f.flush();
 for(let i=0;i<60;i++)f.app.syncRoomCardPanel();f.flush();assert.equal(f.resizes.length,1);assert.equal(f.frames.size,0);
});

test('retained cover shortcuts cannot act after room switch, detach, edit, navigation or busy',()=>{
 for(const mutate of [f=>f.app.selected={type:'room',id:'b'},f=>f.attached=false,f=>f.app.edit=true,f=>f.app.busy=true,f=>f.app.familyTransition=true,f=>f.app.active=false,f=>f.app.experience={overlayEditor:{active:true}}]){
  const f=fixture(),id='cover.synthetic_curtain',calls=[];f.app.catalog={devices:[{entity_id:id,state:'open',attributes:{supported_features:15},stateObservation:{status:'fresh'}}]};f.app.layout.devices=[{entityId:id,roomId:'a',featured:true}];f.app.control=(...args)=>calls.push(args);f.attached=true;f.nodes.properties.contains=()=>f.attached;
  const button={dataset:{deviceId:id,deviceAction:'close'},closest:s=>s==='.h3-room-card-grid'?{}:null};f.app.bindInlineDeviceActions({querySelectorAll:()=>[button]});
  button.onclick();assert.equal(calls.length,1,'fresh same-room explicit shortcut should act');mutate(f);button.onclick();assert.equal(calls.length,1,'stale shortcut must fail closed');
 }
});
test('offline or stale cover shortcuts are rejected using latest state, independent of old enabled markup',()=>{
 for(const patch of [{state:'unavailable'},{available:false},{stateObservation:{status:'stale'}}]){
  const f=fixture(),id='cover.synthetic_curtain',calls=[];const device={entity_id:id,state:'open',attributes:{supported_features:15},stateObservation:{status:'fresh'}};f.app.catalog={devices:[device]};f.app.layout.devices=[{entityId:id,roomId:'a',featured:true}];f.app.control=(...args)=>calls.push(args);f.nodes.properties.contains=()=>true;
  const button={dataset:{deviceId:id,deviceAction:'close'},closest:s=>s==='.h3-room-card-grid'?{}:null};f.app.bindInlineDeviceActions({querySelectorAll:()=>[button]});Object.assign(device,patch);button.onclick();assert.equal(calls.length,0);
 }
});

test('compact native room selector retains accessible navigation and expands without duplicating headings',()=>{
 const f=fixture(),entered=[];f.app.enterRoom=id=>entered.push(id);f.app.syncRoomCardPanel();const heading=f.nodes.heading,select=heading.querySelector('select');
 assert.equal(f.nodes.inspectorTitle.hidden,true);assert.equal(heading.hidden,false);assert.equal(select.value,'a');assert.match(select.innerHTML,/演示空间甲/);assert.match(select.innerHTML,/演示空间乙/);assert.match(heading.innerHTML,/aria-label="切换房间"/);
 select.value='b';select.onchange();assert.deepEqual(entered,['b']);f.app.syncRoomCardPanel();assert.equal(f.nodes.heading,heading);
 f.app.selected={type:'device',id:'light.synthetic'};f.app.syncRoomCardPanel();assert.equal(heading.hidden,true);assert.equal(f.nodes.inspectorTitle.hidden,false);select.onchange();assert.deepEqual(entered,['b']);
});

test('icon-only power retains exact device and action accessibility as live state changes',()=>{
 const f=fixture(),device={entity_id:'light.synthetic_reading',state:'off',attributes:{friendly_name:'演示阅读灯'},stateObservation:{status:'fresh'}};
 const model=f.app.roomPowerModel(),markup=devicePanelMarkup(device,{model});const label=markup.match(/aria-label="([^"]+)"/)[1];
 const button={dataset:{panelAction:'power'},attributes:{'aria-label':label},getAttribute(k){return this.attributes[k];},setAttribute(k,v){this.attributes[k]=v;}};
 const panel={dataset:{deviceId:device.entity_id},setAttribute(){},querySelectorAll:s=>s==='[data-panel-action]'?[button]:[]};f.app.root.querySelectorAll=()=>[button];
 syncDevicePanelControls(panel,{device,model});f.app.syncRoomPowerIcons();assert.equal(button.textContent,'⏻');assert.match(button.attributes['aria-label'],/演示阅读灯.*开启灯光/);assert.equal(button.title,button.attributes['aria-label']);assert.equal(button.disabled,false);
 device.state='on';syncDevicePanelControls(panel,{device,model});f.app.syncRoomPowerIcons();assert.match(button.title,/关闭灯光/);assert.equal(button.textContent,'⏻');
 device.stateObservation.status='stale';syncDevicePanelControls(panel,{device,model});f.app.syncRoomPowerIcons();assert.equal(button.disabled,true,'icon rendering cannot reenable stale control');
});
