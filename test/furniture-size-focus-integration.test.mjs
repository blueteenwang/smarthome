import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Layout from '../home-layout-model.js';
import {deviceModelDimensions,resolvedDeviceModel,devicePresentations} from '../home3d/device-presentation.mjs';
import {bindFurnitureSize} from '../home3d/furniture-size-editor.mjs';
const code=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
const realm=vm.createContext({HomeLayout:Layout,deviceModelDimensions,resolvedDeviceModel,devicePresentations});vm.runInContext(code+'\nglobalThis.App=Home3DApp;',realm);
function fixture(){
 const layout=Layout.validate({...Layout.empty(),rooms:[{id:'synthetic-room',name:'示例房间',spaceId:null,x:0,z:0,rotation:0,height:3,color:'#445566',points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],decor:{kind:'none',items:[{id:'custom_sofa',model:'sofa',name:'示例沙发',x:0,z:0,rotation:37,scale:1}]}}],devices:[{entityId:'light.synthetic_lamp',roomId:'synthetic-room',x:1,z:1,y:1,rotation:23}]});
 const property={dataset:{prop:'name'},value:'新沙发名称',type:'text',checkValidity:()=>true};
 const rotation={dataset:{prop:'rotation'},value:'53',type:'number',checkValidity:()=>true};
 const inputs=['width','depth','height'].map((dimension,index)=>({dataset:{furnitureDimension:dimension},value:[1.8,.8,.9][index].toFixed(2)}));
 const lock={checked:false},status={dataset:{}},slider={value:'1'},renders=[];
 const body={querySelectorAll:selector=>selector==='[data-prop]'?[property,rotation]:selector==='[data-furniture-dimension]'?inputs:[],querySelector:selector=>selector==='[data-size-lock]'?lock:selector.includes('size-status')?status:selector==='[data-furniture-scale]'?slider:null};
 const app=Object.assign(Object.create(realm.App.prototype),{layout,selected:{type:'furniture',id:'synthetic-room::custom_sofa'},edit:true,busy:false,pendingProperties:true,propertyValues:new Map([['name','示例沙发'],['rotation','37']]),undo:[],redo:[],
  el:()=>body,status(){},clearAnglePreview(){},renderProperties:()=>assert.fail('size editing must retain the existing property controls'),render:()=>assert.fail('size editing must not rebuild the property panel'),
  renderScene:()=>renders.push('scene'),renderSpaces:()=>renders.push('spaces'),renderButtons:()=>renders.push('buttons'),renderLabels:()=>renders.push('labels'),familyModelChanged:()=>renders.push('family'),
 });
 const item=()=>app.layout.rooms[0].decor.items[0];
 app.scene={furnitureData:()=>item(),furnitureFits:()=>true};
 const current=()=>{const value=item(),axis=value.axisScale||{x:1,y:1,z:1};return{shape:{width:1.8*value.scale*axis.x,depth:.8*value.scale*axis.z,height:.9*value.scale*axis.y},scale:value.scale,axisScale:axis}};
 return{app,body,inputs,property,renders,item,current};
}
test('real pending-name/rotation commit and sequential axis edits retain property nodes and refresh the canvas',()=>{
 const f=fixture(),nodes=[...f.inputs];
 bindFurnitureSize({body:f.body,getState:f.current,prepare:()=>!f.app.pendingProperties||f.app.prepareSizeProperties(),apply:scale=>f.app.resizeFurniture(scale),applyAxes:axes=>f.app.resizeAxes(axes)});
 f.inputs[0].value='2.4';f.inputs[0].onchange();f.inputs[0].onblur();
 assert.equal(f.item().name,'新沙发名称');assert.equal(f.app.propertyValues.get('name'),'新沙发名称');assert.equal(f.app.undo.length,2,'pending property and size each remain independently undoable');
 f.inputs[1].value='1.1';f.inputs[1].onblur();f.inputs[2].value='1.25';f.inputs[2].onchange();
 assert.equal(f.app.undo.length,4);assert.deepEqual(f.inputs,nodes);assert.deepEqual(f.inputs.map(input=>input.value),['2.40','1.10','1.25']);
 assert.equal(f.item().rotation,53);assert.equal(f.item().x,0);assert.equal(f.item().z,0);
 for(const part of ['scene','spaces','buttons','labels','family'])assert.ok(f.renders.includes(part),part);
});
test('real invalid pending properties block size edits without dropping the current inputs',()=>{
 const f=fixture(),before=JSON.stringify(f.app.layout);f.property.checkValidity=()=>false;
 assert.equal(f.app.resizeAxes({x:2,y:1,z:1}),false);assert.equal(JSON.stringify(f.app.layout),before);assert.equal(f.app.undo.length,0);assert.equal(f.app.pendingProperties,true);
});
test('real uniform size and device axes use the same panel-preserving commit path',()=>{
 const f=fixture();f.app.pendingProperties=false;
 assert.equal(f.app.resizeFurniture(1.2),true);assert.equal(f.item().scale,1.2);assert.equal(f.app.undo.length,1);
 f.app.selected={type:'device',id:'light.synthetic_lamp'};
 assert.equal(f.app.resizeAxes({x:1.2,y:.8,z:1.5}),true);assert.equal(f.app.undo.length,2);
 const device=f.app.layout.devices[0];assert.equal(device.entityId,'light.synthetic_lamp');assert.equal(device.rotation,23);assert.deepEqual(JSON.parse(JSON.stringify(device.appearance.axisScale)),{x:1.2,y:.8,z:1.5});
});
