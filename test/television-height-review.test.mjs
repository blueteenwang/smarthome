import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Layout from '../home-layout-model.js';
import * as Presentation from '../home3d/device-presentation.mjs';
import {axisScaleForDimension} from '../home3d/furniture-size.mjs';
const close=(a,b)=>assert.ok(Math.abs(a-b)<.0011,a+' versus '+b);
const room=()=>({id:'synthetic-height-room',name:'Synthetic room',spaceId:null,x:0,z:0,rotation:0,height:3,color:'#445566',points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],decor:{kind:'none',items:[]}});
const tv=(extra={})=>({entityId:'media_player.synthetic_height_tv',roomId:'synthetic-height-room',name:'Synthetic TV',x:0,z:0,y:.35,rotation:37.5,inferredPosition:true,appearance:{model:'auto',color:'#aabbcc',axisScale:{x:2.5/1.2,y:1,z:1}},...extra});
const source=()=>({entity_id:'media_player.synthetic_height_tv',state:'off',attributes:{device_class:'tv',friendly_name:'Synthetic TV'}});
const bottom=(p,e=source())=>p.y+Presentation.deviceModelDimensions(p,{entity:e}).bottom;
function fixture({placement=tv(),height=3,additional=[]}={}){
 const r=room();r.height=height;
 const layout=Layout.validate({...Layout.empty(),rooms:[r],devices:[placement,...additional]});
 const yInput={dataset:{prop:'y'},type:'number',value:String(placement.y),checkValidity:()=>true};
 const inputs=[yInput],messages=[],renders=[];
 const body={querySelectorAll:selector=>selector==='[data-prop]'?inputs:[],querySelector:selector=>['[data-prop="y"]',"[data-prop='y']"].includes(selector)?yInput:null};
 const code=fs.readFileSync('home3d/app.mjs','utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
 const context=vm.createContext({HomeLayout:Layout,...Presentation});vm.runInContext(code+'\nglobalThis.App=Home3DApp;',context);
 const app=Object.assign(Object.create(context.App.prototype),{layout,selected:{type:'device',id:placement.entityId},edit:true,active:true,busy:false,pendingProperties:false,undo:[],redo:[],propertyValues:new Map([['y',yInput.value]]),catalog:{spaces:[],devices:[source(),...additional.map(p=>({entity_id:p.entityId,state:'off',attributes:{}}))]},
  scene:{devicePresentation:Presentation.devicePresentations(layout,{devices:[source()]}),furnitureNodes:new Map(),listFurniture:()=>[],furnitureFits:()=>true},
  el:()=>body,status:(message,error=false)=>messages.push({message,error}),clearAnglePreview(){},renderSizeChange:()=>renders.push('size'),render:()=>renders.push('render'),renderScene:()=>renders.push('scene'),renderProperties:()=>renders.push('properties'),renderButtons:()=>renders.push('buttons'),
 });
 return{app,inputs,yInput,messages,renders,device:()=>app.layout.devices.find(p=>p.entityId===app.selected.id),decision:()=>Presentation.devicePresentations(app.layout,app.catalog).get(app.selected.id)};
}
const axesForHeight=(p,height)=>axisScaleForDimension({shape:Presentation.deviceModelDimensions(p,{entity:source()}),axisScale:p.appearance?.axisScale,dimension:'height',target:height});

test('independent reproduction: stretching a low television around its center puts its bottom below the floor and downgrades it',()=>{
 const p=tv(),r=room(),catalog={devices:[source()]};
 assert.equal(Presentation.devicePresentations({rooms:[r],devices:[p]},catalog).get(p.entityId).markerOnly,false);
 const stretched={...p,appearance:{...p.appearance,axisScale:axesForHeight(p,1.2)}};
 assert.ok(bottom(stretched)<-.05);assert.equal(Presentation.devicePresentations({rooms:[r],devices:[stretched]},catalog).get(p.entityId).reason,'room-boundary');
});

test('actual television resize keeps its original base height while increasing height above one metre',()=>{
 const extra={entityId:'light.synthetic_unchanged',roomId:'synthetic-height-room',x:3,z:3,y:2,rotation:11},f=fixture({additional:[extra]}),before=structuredClone(f.app.layout),p=f.device(),base=bottom(p),axes=axesForHeight(p,1.2);
 assert.equal(f.app.resizeAxes(axes),true);close(bottom(f.device()),base);close(Presentation.deviceModelDimensions(f.device(),{entity:source()}).height,1.2);
 assert.equal(f.decision().markerOnly,false);assert.equal(f.device().rotation,p.rotation);assert.equal(f.device().name,p.name);assert.equal(f.device().inferredPosition,true);
 assert.equal(f.device().appearance.color,p.appearance.color);assert.deepEqual(f.app.layout.devices[1],before.devices[1]);assert.equal(f.app.undo.length,1);assert.deepEqual(JSON.parse(JSON.stringify(f.app.undo[0])),before);
 close(Number(f.yInput.value),f.device().y);assert.equal(f.app.propertyValues.get('y'),f.yInput.value);
 const correctedY=f.device().y;assert.equal(f.app.applyProperties(),true);assert.equal(f.device().y,correctedY);assert.equal(f.app.undo.length,1,'applying the unchanged panel cannot restore the old center height');
});

test('cabinet-level base height and independent width/depth are preserved through repeated television height changes',()=>{
 const f=fixture({placement:tv({y:.908})}),base=bottom(f.device());
 for(const height of [1.3,.9,1.6]){
  const p=f.device(),oldX=p.appearance.axisScale.x,oldZ=p.appearance.axisScale.z;
  assert.equal(f.app.resizeAxes(axesForHeight(p,height)),true);close(bottom(f.device()),base);assert.equal(f.device().appearance.axisScale.x,oldX);assert.equal(f.device().appearance.axisScale.z,oldZ);assert.equal(f.decision().markerOnly,false);
 }
 assert.equal(f.app.undo.length,3);
});

test('invalid television dimensions preserve the previous visible layout and undo history',()=>{
 for(const axes of [{x:2.5/1.2,y:5,z:1},{x:10,y:1,z:1}]){
  const f=fixture(),before=structuredClone(f.app.layout),originalInput=f.yInput.value;assert.equal(f.app.resizeAxes(axes),false);assert.deepEqual(f.app.layout,before);assert.equal(f.app.undo.length,0);assert.equal(f.decision().markerOnly,false);assert.equal(f.messages.at(-1).error,true);assert.equal(f.yInput.value,originalInput);assert.equal(f.app.propertyValues.get('y'),originalInput);
 }
});

test('direct height edits accept valid elevation but reject an above-ceiling television without losing entered values',()=>{
 for(const [value,accepted] of [[1.2,true],[2.8,false]]){
  const f=fixture(),before=structuredClone(f.app.layout),input=f.yInput;input.value=String(value);
  f.app.pendingProperties=true;
  assert.equal(f.app.applyProperties(),accepted);assert.equal(input.value,String(value));
  if(accepted){assert.equal(f.device().y,value);assert.equal(f.app.undo.length,1);assert.equal(f.decision().markerOnly,false);}
  else{assert.deepEqual(f.app.layout,before);assert.equal(f.app.undo.length,0);assert.equal(f.app.pendingProperties,true);assert.equal(f.messages.at(-1).error,true);}
 }
});

test('unrelated devices retain their established anchor semantics during axis resizing',()=>{
 const p={entityId:'light.synthetic_height_light',roomId:'synthetic-height-room',x:2,z:2,y:2.2,rotation:23,appearance:{model:'ceiling_light',axisScale:{x:1,y:1,z:1}}},f=fixture({placement:p});
 f.app.catalog.devices=[{entity_id:p.entityId,state:'off',attributes:{}}];
 assert.equal(f.app.resizeAxes({x:1.2,y:2,z:.8}),true);assert.equal(f.device().y,p.y);assert.equal(f.device().rotation,p.rotation);assert.equal(f.device().entityId,p.entityId);
});

test('growing a television into another device rejects the draft instead of silently replacing the television with a marker',()=>{
 const obstacle={entityId:'climate.synthetic_height_obstacle',roomId:'synthetic-height-room',x:0,z:0,y:1.4,rotation:0},f=fixture({additional:[obstacle]}),before=structuredClone(f.app.layout);
 assert.equal(f.decision().markerOnly,false);assert.equal(f.app.resizeAxes(axesForHeight(f.device(),1.6)),false);
 assert.deepEqual(f.app.layout,before);assert.equal(f.app.undo.length,0);assert.equal(f.decision().markerOnly,false);
});
