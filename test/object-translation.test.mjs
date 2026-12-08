import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Model from '../home-layout-model.js';
import {screenDirectionOffset} from '../home3d/object-translation.mjs';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
const context=vm.createContext({HomeLayout:Model,document:{hidden:false},screenDirectionOffset});
vm.runInContext(source+'\nglobalThis.App=Home3DApp;',context);
const App=context.App;
function fixture(){
 const room={id:'synthetic_room',name:'Synthetic',spaceId:null,x:5,z:3,rotation:37,height:2.7,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}]};
 const placement={entityId:'light.synthetic',roomId:room.id,x:.6,z:.4,y:2.4,rotation:21,inferredPosition:true};
 const layout=Model.validate({...Model.empty(),rooms:[room],devices:[placement]});
 const angle=.73,project=p=>({x:Math.cos(angle)*p.x-Math.sin(angle)*p.z,y:(Math.sin(angle)*p.x+Math.cos(angle)*p.z)*.6,visible:true});
 const app=Object.assign(Object.create(App.prototype),{active:true,edit:true,busy:false,layout,selected:{type:'device',id:placement.entityId},scene:{project,point:p=>p,setDraft(){},setGuides(){}},el:()=>({querySelector:()=>null}),undo:[],redo:[],render(){},status(){},validateTelevisionPlacement(){}});
 return {app,room,placement};
}
test('arrows remain screen relative through rotated room and camera, with an exact ground distance',()=>{
 const {app}=fixture(),state=app.deviceRotationState(),origin=state.project(state.center);
 for(const direction of ['left','right','up','down']){
  const delta=screenDirectionOffset(state.center,state.project,direction,.05),end=state.project({x:state.center.x+delta.x,z:state.center.z+delta.z});
  assert.ok(Math.abs(Math.hypot(delta.x,delta.z)-.05)<1e-10);
  if(['left','right'].includes(direction)){assert.ok(Math.abs(end.y-origin.y)<1e-10);assert.equal(Math.sign(end.x-origin.x),direction==='left'?-1:1);}
  else {assert.ok(Math.abs(end.x-origin.x)<1e-10);assert.equal(Math.sign(end.y-origin.y),direction==='up'?-1:1);}
 }
 assert.equal(screenDirectionOffset({x:0,z:0},p=>({x:p.x,y:0}),'up',.05),null);
});
test('one nudge is one undo transaction and retains device installation, direction and identity',()=>{
 const {app,placement}=fixture(),before=JSON.stringify(app.layout);
 assert.equal(app.nudgeObject('right',.05),true);assert.equal(app.undo.length,1);assert.equal(JSON.stringify(app.undo[0]),before);
 const moved=app.layout.devices[0];assert.equal(moved.entityId,placement.entityId);assert.equal(moved.y,placement.y);assert.equal(moved.rotation,placement.rotation);assert.equal(moved.inferredPosition,undefined);
 assert.ok(Math.hypot(moved.x-placement.x,moved.z-placement.z)>.049);
});
test('blocked furniture, invalid pending input and active gesture keep the original position and undo history',()=>{
 const {app}=fixture();app.selected={type:'furniture',id:'synthetic_room::chair'};app.scene.furnitureData=()=>({roomId:'synthetic_room',x:.6,z:.4,rotation:0});app.scene.furnitureFits=()=>false;
 const before=JSON.stringify(app.layout);assert.equal(app.nudgeObject('left',.05),false);assert.equal(JSON.stringify(app.layout),before);assert.equal(app.undo.length,0);
 app.pendingProperties=true;app.applyProperties=()=>false;assert.equal(app.nudgeObject('left',.05),false);assert.equal(app.pendingProperties,true);
 app.pendingProperties=false;app.scene.pointer={id:1};assert.equal(app.nudgeObject('left',.05),false);assert.equal(app.undo.length,0);
});
test('device drag retains the initial grab offset in a rotated room instead of jumping to the pointer',()=>{
 const {app,room,placement}=fixture(),hit={type:'device',id:placement.entityId};
 const start=Model.localToWorld(room,{x:1,z:.8}),point=Model.localToWorld(room,{x:1.2,z:.7});app.snap=false;
 app.drag({phase:'start',hit,point:start});app.drag({phase:'end',hit,start,point});
 assert.equal(app.layout.devices[0].x,.8);assert.equal(app.layout.devices[0].z,.3);assert.equal(app.undo.length,1);
});
test('a newly selected edit object folds properties while selecting the same object preserves manual expansion',()=>{
 const {app}=fixture();let folds=0,restores=0;
 Object.assign(app,{selected:null,inspectorToggle:{collapsed:false,fold(){folds++;this.collapsed=true;},restore(){restores++;this.collapsed=false;}},root:{dataset:{}},renderProperties(){},renderSpaces(){},renderLabels(){},updatePinStates(){},renderDeviceResult(){},syncEditNavigationControls(){}});
 app.scene.setSelection=()=>{};
 const previous=context.matchMedia;context.matchMedia=()=>({matches:false});
 try{
  app.select({type:'device',id:'light.synthetic'});assert.equal(folds,1);
  assert.equal(app.toggleObjectProperties(),true);assert.equal(restores,1);assert.equal(app.inspectorToggle.collapsed,false);
  app.select({type:'device',id:'light.synthetic'});assert.equal(folds,1);assert.equal(app.inspectorToggle.collapsed,false);
 }finally{context.matchMedia=previous;}
});

test('snapping device drag uses movement delta, so an off-grid grab does not jump at the start',()=>{
 const {app,room,placement}=fixture(),hit={type:'device',id:placement.entityId};
 const start=Model.localToWorld(room,{x:1.023,z:.867});app.snap=true;
 app.drag({phase:'start',hit,point:start});app.drag({phase:'end',hit,start,point:{x:start.x+.009,z:start.z-.009}});
 assert.equal(app.layout.devices[0].x,placement.x);assert.equal(app.layout.devices[0].z,placement.z);
});
