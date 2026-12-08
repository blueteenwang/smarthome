import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Model from '../home-layout-model.js';
import {workspaceFocusPoint,visibleWorkspaceRects} from '../home3d/workspace-panels.mjs';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
const context=vm.createContext({HomeLayout:Model,workspaceFocusPoint,visibleWorkspaceRects});vm.runInContext(source+'\nglobalThis.App=Home3DApp;',context);
function fixture(){
 const stage={getBoundingClientRect:()=>({left:0,top:0}),querySelectorAll:()=>[],ownerDocument:{defaultView:{getComputedStyle:()=>({})}}};
 const calls=[],messages=[],placement={entityId:'light.synthetic_locate',roomId:'synthetic-room',x:2,z:1,y:1,rotation:0,inferredPosition:true};
 const f={active:true,busy:false,pendingProperties:false,layout:{devices:[]},visibleDevices:()=>[placement],root:{querySelector:()=>stage},el:()=>({clientWidth:390,clientHeight:550}),scene:{focusDevice:(id,options)=>{calls.push({id,options});return true}},status:(message,error)=>messages.push({message,error})};
 return{f,calls,messages,placement};
}
test('safe focus target uses a clear part of a narrow viewport and never mutates panel geometry',()=>{
 const panels=[{left:10,top:170,right:380,bottom:450}],before=JSON.stringify(panels),p=workspaceFocusPoint(390,550,panels);
 assert.ok(p);assert.ok(p.y<170||p.y>450);assert.equal(JSON.stringify(panels),before);
 assert.equal(workspaceFocusPoint(390,550,[{left:0,top:0,right:390,bottom:550}]),null);
 assert.equal(workspaceFocusPoint(NaN,550,[]),null);
});
test('locating a derived browse position focuses only and labels its uncertainty without creating a saved placement',()=>{
 const x=fixture(),before=JSON.stringify(x.f.layout);assert.equal(context.App.prototype.locateDevice.call(x.f,x.placement.entityId),true);
 assert.equal(x.calls.length,1);assert.ok(x.calls[0].options.screenPoint);assert.match(x.messages[0].message,/位置示意/);assert.equal(JSON.stringify(x.f.layout),before);
});
test('pending valid coordinates are applied before location lookup; invalid input cannot move the view',()=>{
 const x=fixture(),order=[];x.f.pendingProperties=true;x.f.applyProperties=()=>{order.push('apply');return false};
 x.f.visibleDevices=()=>{order.push('visible');return[x.placement]};assert.equal(context.App.prototype.locateDevice.call(x.f,x.placement.entityId),false);assert.deepEqual(order,['apply']);assert.equal(x.calls.length,0);
 x.f.applyProperties=()=>{order.push('applied');x.placement.x=9;return true};x.f.scene.focusDevice=()=>{order.push('focus');assert.equal(x.placement.x,9);return true};
 assert.equal(context.App.prototype.locateDevice.call(x.f,x.placement.entityId),true);assert.deepEqual(order,['apply','applied','visible','focus']);
});
test('unplaced, inactive, busy and protected photo editing never start device focus',()=>{
 for(const mode of ['unplaced','inactive','busy','photo']){const x=fixture();if(mode==='unplaced')x.f.visibleDevices=()=>[];if(mode==='inactive')x.f.active=false;if(mode==='busy')x.f.busy=true;if(mode==='photo')x.f.experience={overlayEditor:{active:true,canLeave:()=>false}};
 assert.equal(context.App.prototype.locateDevice.call(x.f,x.placement.entityId),false,mode);assert.equal(x.calls.length,0,mode);}
});
test('auxiliary filter cannot silently discard invalid pending fields and restores its checkbox',()=>{
 const checkbox={checked:true},f={showAux:false,pendingProperties:true,applyProperties:()=>false,el:()=>({querySelector:()=>checkbox}),render:()=>assert.fail('must not rebuild pending form')};
 assert.equal(context.App.prototype.setAux.call(f,true),false);assert.equal(f.showAux,false);assert.equal(checkbox.checked,false);assert.equal(f.pendingProperties,true);
});
test('catalog location follows accepted selection and never follows a rejected selection',()=>{
 const button={dataset:{deviceSelect:'light.synthetic_locate'}},calls=[],f={select:()=>false,locateDevice:id=>calls.push(id)};
 context.App.prototype.bindDeviceList.call(f,{querySelectorAll:()=>[button]});button.onclick();assert.equal(calls.length,0);
 f.select=()=>true;button.onclick();assert.deepEqual(calls,['light.synthetic_locate']);
});
