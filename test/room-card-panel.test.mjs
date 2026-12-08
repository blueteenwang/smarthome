import * as fridgeBinding from '../home3d/fridge-binding.mjs';
import {syncFridgePanel} from '../home3d/fridge-panel.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
const context=vm.createContext({...fridgeBinding,syncFridgePanel,HomeLayout:{displayRole(){}},devicesForRoom:()=>[]});vm.runInContext(source+'\nthis.App=Home3DApp;',context);
function node(){return {dataset:{},hidden:false,attributes:{},setAttribute(k,v){this.attributes[k]=v;},focus(){this.focused=(this.focused||0)+1;}};}
function fixture(){
 const expand=node(),close=node(),fold=node(),restore=node(),title=node(),select=Object.assign(node(),{innerHTML:''}),count=node(),heading=Object.assign(node(),{querySelector:s=>s==='select'?select:count}),body={scrollTop:120},frames=[],resizes=[];
 const panel=Object.assign(node(),{querySelector:s=>s==='.h3-room-card-heading'?heading:expand});
 const scene={getBoundingClientRect:()=>({width:320,height:410})};
 const root={dataset:{},ownerDocument:{defaultView:{requestAnimationFrame:fn=>(frames.push(fn),frames.length),cancelAnimationFrame:()=>{}}}};
 const app=Object.assign(Object.create(context.App.prototype),{root,layout:{rooms:[{id:'room-a',name:'虚构起居室'},{id:'room-b',name:'虚构书房'}]},selected:{type:'room',id:'room-a'},edit:false,scene:{resizeViewport:(...args)=>resizes.push(args)},inspectorToggle:{foldButton:fold,restoreButton:restore},el:key=>({inspector:panel,properties:body,closeInspector:close,inspectorTitle:title,scene}[key])});
 return {app,root,panel,body,expand,close,title,select,count,heading,frames,resizes};
}
test('selected room opens the single named nonmodal panel, room switch resets sheet and scroller',()=>{
 const f=fixture();f.app.syncRoomCardPanel();assert.equal(f.root.dataset.roomPanel,'open');assert.equal(f.panel.dataset.roomCards,'true');assert.equal(f.panel.attributes['aria-label'],'虚构起居室的设备');assert.equal(f.body.scrollTop,0);
 f.app.roomCardExpanded=true;f.app.syncRoomCardPanel();assert.equal(f.root.dataset.roomPanel,'expanded');assert.equal(f.expand.textContent,'↧');
 f.body.scrollTop=80;f.app.selected={type:'room',id:'room-b'};f.app.syncRoomCardPanel();assert.equal(f.root.dataset.roomPanel,'open');assert.equal(f.body.scrollTop,0);assert.equal(f.panel.attributes['aria-label'],'虚构书房的设备');
});
test('unchanged state refresh preserves scrolling and does not focus or request new reframing',()=>{
 const f=fixture();f.app.syncRoomCardPanel();const count=f.frames.length;f.body.scrollTop=56;f.app.syncRoomCardPanel();assert.equal(f.frames.length,count);assert.equal(f.body.scrollTop,56);assert.equal(f.close.focused,undefined);assert.equal(f.expand.focused,undefined);
 f.frames[0]();assert.equal(f.resizes.length,1);assert.equal(f.resizes[0][1].reframe,true);
});
test('folded panel releases layout reservation; edit and object inspectors retain existing path',()=>{
 const f=fixture();f.app.syncRoomCardPanel();f.panel.hidden=true;f.app.syncRoomCardPanel();assert.equal(f.root.dataset.roomPanel,'closed');
 f.panel.hidden=false;f.app.edit=true;f.app.syncRoomCardPanel();assert.equal(f.panel.dataset.roomCards,'false');assert.equal(f.root.dataset.roomPanel,'closed');assert.equal(f.expand.hidden,true);
});
test('closing returns focus only after accepted close; rejected pending input retains panel focus',()=>{
 const f=fixture(),label=node();f.app.labelNodes=[{room:{id:'room-a'},node:label}];f.app.select=()=>false;assert.equal(f.app.closeInspector(),false);assert.equal(label.focused,undefined);
 f.app.select=()=>true;assert.equal(f.app.closeInspector(),true);assert.equal(label.focused,1);
});
test('retained room shortcut cannot actuate after room switch or detachment',()=>{
 let current=true,attached=true,calls=0;
 const button={dataset:{deviceId:'cover.synthetic',deviceAction:'open'},closest:s=>s==='.h3-room-card-grid'?{}:null};
 const app=Object.assign(Object.create(context.App.prototype),{roomOwnsDevice:()=>current,el:()=>({contains:()=>attached}),openControl:()=>calls++});
 app.bindInlineDeviceActions({querySelectorAll:()=>[button]});button.onclick();assert.equal(calls,1);
 current=false;button.onclick();assert.equal(calls,1);current=true;attached=false;button.onclick();assert.equal(calls,1);
});

test('compact heading uses one room selector and small count without repeated room chips',()=>{
 const f=fixture();f.app.syncRoomCardPanel();assert.equal(f.title.hidden,true);assert.equal(f.heading.hidden,false);assert.equal(f.select.value,'room-a');assert.equal(f.count.textContent,'0 设备');assert.match(f.select.innerHTML,/虚构起居室/);
 assert.doesNotMatch(source,/class="h3-room-card-rooms"|<p class="h3-room-control-summary">/);
});
test('power icon preserves precise accessible action and tooltip',()=>{
 const button={textContent:'关闭灯光',getAttribute:()=> '虚构客厅灯 · 关闭灯光'};
 context.App.prototype.syncRoomPowerIcons.call({root:{querySelectorAll:()=>[button]}});
 assert.equal(button.textContent,'⏻');assert.equal(button.title,'虚构客厅灯 · 关闭灯光');
});
test('compact room actions retain at most three while detailed actions stay complete',()=>{
 context.DeviceModel={inlineActions:()=>['open','stop','close','preset'].map(key=>({key,label:key})),describe:()=>({name:'虚构窗帘'})};
 const app=Object.assign(Object.create(context.App.prototype),{edit:false,airerControls:()=>null,controlBusy:new Set()});
 const device={entity_id:'cover.synthetic'};
 assert.equal([...app.inlineDeviceActions(device,{laundryRaw:true,compact:true}).matchAll(/data-device-action=/g)].length,3);
 assert.equal([...app.inlineDeviceActions(device,{laundryRaw:true}).matchAll(/data-device-action=/g)].length,4);
});
