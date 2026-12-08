import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Model from '../home-layout-model.js';
import {DeviceRotationControl,normalizedDirection,rotationButtonPosition} from '../home3d/device-rotation.mjs';
function fixture(){
 let state={id:'light.synthetic_rotation',rotation:0,center:{x:0,z:0},point:e=>({x:e.x,z:e.z}),project:p=>({x:120+p.x*20,y:120+p.z*20,visible:true})},commits=0,cancels=0,previews=[];
 const button={style:{},setAttribute(){},setPointerCapture(){},hasPointerCapture:()=>false,focus(){}},f=Object.create(DeviceRotationControl.prototype);
 Object.assign(f,{host:{clientWidth:390,clientHeight:500},root:{style:{}},button,output:{},needle:{style:{}},getState:()=>state,prepare:()=>true,preview:angle=>{previews.push(angle);return true},commit:()=>commits++,cancel:()=>cancels++});
 const event=(x,z,extra={})=>({button:0,isPrimary:true,pointerId:7,x,z,preventDefault(){},stopPropagation(){},...extra});
 return {f,event,previews,get commits(){return commits},get cancels(){return cancels},setState:value=>state=value};
}
test('dragging rotates continuously and commits once on release without translating the device',()=>{
 const x=fixture();x.f.down(x.event(1,0));x.f.move(x.event(0,1));assert.equal(x.previews.at(-1),-90);
 x.f.move(x.event(-1,0));assert.equal(x.previews.at(-1),-180);assert.equal(x.commits,0);
 x.f.up(x.event(-1,0));assert.equal(x.commits,1);assert.equal(x.f.drag,null);assert.equal(x.cancels,0);
});
test('arbitrary angles and seam crossing remain continuous rather than snapping to 90 degrees',()=>{
 assert.equal(normalizedDirection(190),-170);assert.equal(normalizedDirection(-190),170);
 const x=fixture();x.f.down(x.event(0,1));x.f.move(x.event(Math.sin(37.25*Math.PI/180),Math.cos(37.25*Math.PI/180)));
 assert.equal(x.previews.at(-1),37.25);
});
test('cancel, Escape and losing valid selection restore preview without a layout commit',()=>{
 for(const mode of ['cancel','escape','selection']){
  const x=fixture();x.f.down(x.event(1,0));x.f.move(x.event(0,1));
  if(mode==='cancel')x.f.abort();else if(mode==='escape')x.f.key({key:'Escape',preventDefault(){},stopPropagation(){}});else{x.setState(null);x.f.sync()}
  assert.equal(x.cancels,1);assert.equal(x.commits,0);assert.equal(x.f.drag,null);
 }
});
test('secondary pointers, invalid start and rejected pending input cannot start or commit a rotation',()=>{
 const x=fixture();x.f.down(x.event(1,0,{isPrimary:false}));assert.equal(x.f.drag,undefined);
 x.f.prepare=()=>false;x.f.down(x.event(1,0));assert.equal(x.f.drag,undefined);assert.equal(x.commits,0);
 x.f.prepare=()=>true;x.f.down(x.event(1,0));x.f.move(x.event(0,1,{pointerId:8}));x.f.up(x.event(0,1,{pointerId:8}));assert.equal(x.previews.length,0);x.f.abort();
});
test('keyboard nudges preserve fine and accelerated rotation without moving the camera',()=>{
 const x=fixture(),event={key:'ArrowRight',preventDefault(){},stopPropagation(){}};
 x.f.key(event);assert.equal(x.previews.at(-1),1);x.f.key({...event,key:'ArrowLeft',shiftKey:true});assert.equal(x.previews.at(-1),-15);assert.equal(x.commits,2);
});
test('device rotation state converts pointer coordinates through rotated room geometry and only exposes active editing',()=>{
 const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp'),context=vm.createContext({HomeLayout:Model,document:{hidden:false}});
 vm.runInContext(source+'\nglobalThis.App=Home3DApp;',context);
 const room={id:'synthetic-room',x:10,z:4,rotation:37},placement={entityId:'light.synthetic',roomId:room.id,x:1,z:2,rotation:37.25};
 const app={active:true,edit:true,busy:false,selected:{type:'device',id:placement.entityId},layout:{rooms:[room],devices:[placement]},scene:{point:e=>e,project:p=>p},el:()=>({querySelector:()=>null})};
 const state=context.App.prototype.deviceRotationState.call(app),point=state.point(Model.localToWorld(room,{x:2,z:3}));
 assert.ok(Math.abs(point.x-2)<1e-8);assert.ok(Math.abs(point.z-3)<1e-8);assert.equal(state.rotation,37.25);
 for(const key of ['active','edit']){app[key]=false;assert.equal(context.App.prototype.deviceRotationState.call(app),null);app[key]=true}
 app.busy=true;assert.equal(context.App.prototype.deviceRotationState.call(app),null);
});

test('actual selection and edit-exit cancel in-flight yaw before pending form inputs can commit',async()=>{
 const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp'),context=vm.createContext({HomeLayout:Model});
 vm.runInContext(source+'\nglobalThis.App=Home3DApp;',context);
 for(const action of ['selection','edit']){
  let aborted=0;const app={selected:{type:'device',id:'light.synthetic'},edit:true,pendingProperties:true,dirty:false,root:{dataset:{}},scene:{setSelection(){},setEdit(){}},
   applyProperties(){assert.fail('unreleased rotation must not be applied');},clearLightPreview(){},renderProperties(){},renderSpaces(){},renderScene(){},viewButtons(){},renderLabels(){},renderButtons(){},status(){}};
  app.rotationControl={abort(){aborted++;app.pendingProperties=false;}};
  if(action==='selection')context.App.prototype.select.call(app,null);else await context.App.prototype.setEdit.call(app,false);
  assert.equal(aborted,1);assert.equal(app.pendingProperties,false);
 }
});

test('rotation handle avoids open panels and remains inside a narrow canvas',()=>{
 const p=rotationButtonPosition({x:100,y:80},356,550,[{x:12,y:12,width:148,height:160},{x:12,y:200,width:332,height:250}]);
 assert.ok(p.x>=164);assert.ok(p.x+92<=356);assert.ok(p.y+44<200);
});

test('furniture drag uses its opposite yaw convention and skips missing ray intersections',()=>{
 const x=fixture();x.setState({id:'synthetic-room::sofa',type:'furniture',label:'家具',directionSign:-1,rotation:0,center:{x:0,z:0},point:e=>e.missing?null:{x:e.x,z:e.z},project:p=>({x:120+p.x*20,y:120+p.z*20,visible:true})});
 x.f.down(x.event(1,0));x.f.move(x.event(0,1));assert.equal(x.previews.at(-1),90);
 const count=x.previews.length;x.f.move(x.event(0,1,{missing:true}));assert.equal(x.previews.length,count);
 x.f.up(x.event(0,1));assert.equal(x.commits,1);
});

test('furniture exposes a room-local rotation handle and can recover after a rejected angle',()=>{
 const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp'),context=vm.createContext({HomeLayout:Model,document:{hidden:false}});
 vm.runInContext(source+'\nglobalThis.App=Home3DApp;',context);
 const room={id:'synthetic-room',x:10,z:4,rotation:37},item={id:'synthetic-room::sofa',roomId:room.id,x:1,z:2,rotation:17};
 const input={dataset:{prop:'rotation'},value:'90'};let resets=0,clears=0;
 const app={active:true,edit:true,busy:false,pendingProperties:true,selected:{type:'furniture',id:item.id},layout:{rooms:[room],devices:[]},propertyValues:new Map([['rotation','17']]),
  el:()=>({querySelector:()=>input,querySelectorAll:()=>[input]}),scene:{furnitureData:()=>item,point:e=>e,project:p=>p},clearAnglePreview(){clears++},renderProperties(){resets++;this.pendingProperties=false},applyProperties(){assert.fail('a previously rejected angle must not block correction')}};
 const state=context.App.prototype.deviceRotationState.call(app);assert.equal(state.id,item.id);assert.equal(state.directionSign,-1);assert.equal(state.rotation,17);assert.equal(state.label,'家具');
 const point=state.point(Model.localToWorld(room,{x:2,z:3}));assert.ok(Math.abs(point.x-2)<1e-8);assert.ok(Math.abs(point.z-3)<1e-8);
 assert.equal(context.App.prototype.prepareRotation.call(app),true);assert.equal(clears,1);assert.equal(resets,1);
 app.pendingProperties=true;input.dataset.prop='name';app.applyProperties=()=>false;assert.equal(context.App.prototype.prepareRotation.call(app),false,'unrelated invalid input stays protected');
});

test('a fully obstructed rotation handle is hidden rather than placed under another control',()=>{
 assert.equal(rotationButtonPosition({x:100,y:80},356,550,[{x:0,y:0,width:356,height:550}]),null);
});


test('rotation guidance projects the real front for furniture and devices',()=>{
 for(const sign of [-1,1]){
  const x=fixture(),projected=[];
  x.setState({id:'synthetic-object',label:sign<0?'家具':'设备',directionSign:sign,rotation:90,center:{x:2,z:3},project:p=>{projected.push(p);return{x:100+p.x*20,y:100+p.z*20,visible:true}}});
  x.f.sync();assert.equal(projected[1].x,2+sign*.5);assert.ok(Math.abs(projected[1].z-3)<1e-8);
 }
});


test('rotation handle finds the free strip beside a mobile room panel',()=>{
 const p=rotationButtonPosition({x:115,y:349},368,698,[{x:10,y:10,width:348,height:94},{x:10,y:174,width:150,height:390},{x:278,y:174,width:78,height:44},{x:10,y:630,width:348,height:58}]);
 assert.ok(p);assert.ok(p.x>=164);assert.ok(p.y>104&&p.y+44<630);
});


test('screen drag starts without a floor intersection and preserves the initial angle',()=>{
 const x=fixture();x.f.down(x.event(0,0,{clientX:200}));x.f.move(x.event(0,0,{clientX:200}));assert.equal(x.previews.length,0);
 x.f.move(x.event(0,0,{clientX:260}));assert.equal(x.previews.at(-1),30);x.f.up(x.event(0,0,{clientX:260}));assert.equal(x.commits,1);
});
test('screen rotation snaps across the angle seam and Shift enables precise free adjustment',()=>{
 const x=fixture();x.setState({id:'synthetic-object',rotation:170,center:{x:0,z:0},project:p=>({x:100,y:100,visible:true})});x.f.snap=true;
 x.f.down(x.event(0,0,{clientX:200}));x.f.move(x.event(0,0,{clientX:240}));assert.equal(x.previews.at(-1),-175);
 x.f.move(x.event(0,0,{clientX:240,shiftKey:true}));assert.equal(x.previews.at(-1),-175);
 x.f.move(x.event(0,0,{clientX:250,shiftKey:true}));assert.equal(x.previews.at(-1),-174);x.f.abort();assert.equal(x.cancels,1);
});
test('rejected one-degree rotation rolls back and cannot create an undo entry',()=>{
 const x=fixture();x.f.preview=()=>false;x.f.turn(1);assert.equal(x.commits,0);assert.equal(x.cancels,1);
});
test('compact transform panel fits the mobile strip when the wide version cannot',()=>{
 const blocked=[{x:10,y:10,width:348,height:94},{x:10,y:174,width:150,height:390},{x:278,y:174,width:78,height:44},{x:10,y:630,width:348,height:58}];
 assert.equal(rotationButtonPosition({x:115,y:349},368,698,blocked,{width:256,height:100}),null);
 const p=rotationButtonPosition({x:115,y:349},368,698,blocked,{width:148,height:192});assert.ok(p);assert.ok(p.x>=164);assert.ok(p.y+192<630);
});


test('a click on a snapped non-grid angle does not round the object or create history',()=>{
 const x=fixture();x.setState({id:'synthetic-object',rotation:17,center:{x:0,z:0},project:p=>({x:100,y:100,visible:true})});x.f.snap=true;
 x.f.down(x.event(0,0,{clientX:200}));x.f.up(x.event(0,0,{clientX:200}));assert.equal(x.previews.length,0);assert.equal(x.commits,0);assert.equal(x.cancels,1);
});
test('switching fine precision mid gesture preserves accumulated angle and ignores nonfinite pointers',()=>{
 const x=fixture();x.f.down(x.event(0,0,{clientX:200}));x.f.move(x.event(0,0,{clientX:260}));assert.equal(x.previews.at(-1),30);
 x.f.move(x.event(0,0,{clientX:260,shiftKey:true}));assert.equal(x.previews.at(-1),30);
 x.f.move(x.event(0,0,{clientX:270,shiftKey:true}));assert.equal(x.previews.at(-1),31);
 const count=x.previews.length;x.f.move(x.event(0,0,{clientX:NaN}));assert.equal(x.previews.length,count);x.f.abort();
});

test('dedicated angle slider previews freely but commits once when native change and pointer-up both finish',()=>{
 const x=fixture();x.f.beginScrub();x.f.previewScrub(12);x.f.previewScrub(37);assert.equal(x.commits,0);assert.equal(x.previews.at(-1),37);
 x.f.finishScrub();x.f.finishScrub();assert.equal(x.commits,1);assert.equal(x.f.scrub,null);
});
test('slider cancel, external abort and stale selection reject late native events without history',()=>{
 for(const mode of ['cancel','abort','selection']){
  const x=fixture();x.f.beginScrub();x.f.previewScrub(45);
  if(mode==='cancel')x.f.cancelScrub();else if(mode==='abort')x.f.abort();else{x.setState(null);x.f.sync();}
  x.f.finishScrub();x.f.previewScrub(90);assert.equal(x.commits,0);assert.equal(x.cancels,1);assert.equal(x.f.scrub,null);
 }
});
test('absolute input accepts full angles, refuses blank/nonfinite values and skips equivalent orientations',()=>{
 const x=fixture();assert.equal(x.f.applyAngle(''),false);assert.equal(x.f.applyAngle(' '),false);assert.equal(x.f.applyAngle('bad'),false);assert.equal(x.commits,0);
 x.f.applyAngle('270');assert.equal(x.previews.at(-1),-90);assert.equal(x.commits,1);
 x.setState({id:'light.synthetic_rotation',rotation:-180,center:{x:0,z:0},point:e=>e,project:p=>({x:120,y:120,visible:true})});x.f.applyAngle(180);assert.equal(x.commits,1,'equivalent 180/-180 does not create history');
});
test('numeric Enter followed by blur is one absolute change after the committed state advances',()=>{
 const x=fixture();let rotation=0;x.f.getState=()=>({id:'synthetic',rotation,center:{x:0,z:0},project:()=>({x:100,y:100,visible:true})});x.f.commit=()=>{rotation=x.previews.at(-1);x.count=(x.count||0)+1;};
 x.f.applyAngle('37');x.f.applyAngle('37');assert.equal(x.count,1);assert.equal(rotation,37);
});

test('late numeric change from a closed editor cannot rotate the next selected object',()=>{
 const x=fixture();x.f.editorOpen=true;x.f.editorId='light.synthetic_rotation';x.f.abort();x.setState({id:'other',rotation:0,center:{x:0,z:0},project:()=>({x:100,y:100,visible:true})});
 assert.equal(x.f.applyEditorAngle('90'),false);assert.equal(x.commits,0);
});

test('quick turns cannot compete with a live slider preview and original-angle reset clears rejected form input',()=>{
 const x=fixture();x.f.beginScrub();x.f.previewScrub(20);x.f.turn(90);assert.equal(x.commits,0);assert.equal(x.previews.at(-1),20);x.f.cancelScrub();
 let pending=true;x.f.prepare=()=>{pending=false;return true;};x.f.applyAngle(0);assert.equal(pending,false);assert.equal(x.commits,0);
 x.f.prepare=()=>false;assert.equal(x.f.applyAngle(0),false,'an unrelated invalid draft is retained instead of silently bypassed');
});

test('closing the angle editor restores its mode flag and rejects late slider starts',()=>{
 const x=fixture();x.f.rotationTools={};x.f.tools={dataset:{angleEditor:'true'}};x.f.editorOpen=true;x.f.editorId='light.synthetic_rotation';x.f.abort();assert.equal(x.f.tools.dataset.angleEditor,'false');
 x.f.beginScrub();assert.equal(x.f.scrub,null);
 x.f.rotationTools=null;x.f.tools=null;x.f.commit=()=>false;assert.equal(x.f.applyAngle(90),false,'collision rejection reports an unsuccessful change');
});

test('a 320px screen keeps the 146px angle editor below the selected centre without covering it',()=>{
 const point={x:138.87,y:147.29},blocked=[{x:point.x-16,y:point.y-16,width:32,height:32},{x:8,y:321,width:290,height:56}];
 const position=rotationButtonPosition(point,306,385,blocked,{width:256,height:146,gap:20});assert.ok(position);assert.ok(position.y>=point.y+20);assert.ok(position.y+146+4<=321);
});
