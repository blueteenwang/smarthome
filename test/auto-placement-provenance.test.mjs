import test from 'node:test';
import assert from 'node:assert/strict';
import G from '../home-layout-model.js';
import generation from '../lib/room-generation-model.js';
const {buildRoomGeneration}=generation;
function fixture(){
 const layout=G.schematic([{id:'synthetic-space',name:'示例房间'}]);
 layout.rooms[0].points=[{x:0,z:0},{x:6,z:0},{x:6,z:6},{x:0,z:6}];
 const devices=['automatic','manual','legacy','hidden'].map(key=>({entity_id:'light.synthetic_'+key,attributes:{friendly_name:'示例灯 '+key},space:{registryId:'synthetic-space',provenance:'ha-registry'}}));
 const roomId=layout.rooms[0].id;
 const place=(key,extra={})=>({entityId:'light.synthetic_'+key,roomId,x:1,z:1,y:.8,rotation:0,...extra});
 return {layout,devices,roomId,place};
}

test('new HA schematic positions survive validation as inferred and can be refined by a photo proposal',()=>{
 const f=fixture(),catalog={devices:[f.devices[0]]},source=structuredClone(f.layout),catalogBefore=structuredClone(catalog);
 const auto=G.autoPlace(f.layout,catalog);assert.equal(auto.added,1);assert.equal(auto.layout.devices[0].inferredPosition,true);assert.equal(G.validate(JSON.parse(JSON.stringify(auto.layout))).devices[0].inferredPosition,true);
 const before=structuredClone(auto.layout);
 const result=buildRoomGeneration(auto.layout,f.roomId,{items:[],devices:[{entityId:f.devices[0].entity_id,u:.8,v:.75,y:1.1}]},catalog.devices);
 assert.equal(result.review.suggested.devicePositionsUpdated,1);assert.equal(result.deviceReview[0].status,'updated');assert.equal(result.review.preserved.manualDevicePositions,0);
 assert.deepEqual({x:result.layout.devices[0].x,z:result.layout.devices[0].z,y:result.layout.devices[0].y},{x:4.8,z:4.5,y:1.1});assert.equal(result.layout.devices[0].inferredPosition,true);
 assert.deepEqual(auto.layout,before);assert.deepEqual(f.layout,source);assert.deepEqual(catalog,catalogBefore);
});

test('explicit coordinate editing promotes an automatic point to manual and future generation preserves it',()=>{
 const f=fixture(),auto=G.autoPlace(f.layout,{devices:[f.devices[0]]});
 const edited=G.updateProperty(auto.layout,{type:'device',id:f.devices[0].entity_id},'x',1.25);assert.equal(edited.devices[0].inferredPosition,undefined);
 const saved=G.validate(JSON.parse(JSON.stringify(edited))),before=structuredClone(saved.devices[0]);
 const result=buildRoomGeneration(saved,f.roomId,{items:[],devices:[{entityId:f.devices[0].entity_id,u:.8,v:.75}]},[f.devices[0]]);
 assert.deepEqual(result.layout.devices[0],before);assert.equal(result.deviceReview[0].status,'manual');assert.equal(result.review.suggested.devicePositionsUpdated,0);
});

test('auto placement does not relabel legacy or manual points, unhide devices, or discard display styling',()=>{
 const f=fixture();f.layout.devices=[f.place('manual',{name:'用户名称',featured:false,appearance:{model:'light',color:'#abcdef'}}),f.place('legacy')];f.layout.hiddenDevices=[f.devices[3].entity_id];
 const before=G.validate(f.layout),auto=G.autoPlace(before,{devices:f.devices});assert.equal(auto.added,1);assert.deepEqual(auto.layout.hiddenDevices,before.hiddenDevices);
 for(const old of before.devices){const point=auto.layout.devices.find(d=>d.entityId===old.entityId);assert.deepEqual(point,old);assert.equal(point.inferredPosition,undefined);}
 assert.equal(auto.layout.devices.some(d=>d.entityId===f.devices[3].entity_id),false);
 const result=buildRoomGeneration(auto.layout,f.roomId,{items:[],devices:f.devices.map(d=>({entityId:d.entity_id,u:.8,v:.8}))},f.devices);
 assert.equal(result.deviceReview.find(d=>d.entityId===f.devices[3].entity_id).status,'hidden');
 for(const old of before.devices)assert.deepEqual(result.layout.devices.find(d=>d.entityId===old.entityId),old);
 assert.equal(G.autoPlace(auto.layout,{devices:f.devices}).added,0);
});

test('missing or invalid model coordinates do not replace schematic points or manufacture extra positions',()=>{
 for(const devices of [[],[{entityId:'light.synthetic_automatic'}],[{entityId:'light.synthetic_automatic',u:'0.8',v:.5}],[{entityId:'light.synthetic_automatic',u:.5,v:2}]]){
  const f=fixture(),catalog=[f.devices[0]],auto=G.autoPlace(f.layout,{devices:catalog}),before=structuredClone(auto.layout.devices);
  const result=buildRoomGeneration(auto.layout,f.roomId,{items:[],devices},catalog);assert.deepEqual(result.layout.devices,before);assert.equal(result.review.suggested.devicePositionsUpdated,0);assert.equal(result.deviceReview[0].status,'unresolved');
  const fresh=buildRoomGeneration(f.layout,f.roomId,{items:[],devices},catalog);assert.deepEqual(fresh.layout.devices,[]);
 }
});

test('a styled inferred point can refine its position without changing appearance or hidden choices',()=>{
 const f=fixture();const auto=G.autoPlace(f.layout,{devices:[f.devices[0]]});auto.layout.devices[0].appearance={model:'light',color:'#abcdef'};auto.layout.hiddenDevices=[f.devices[3].entity_id];
 const saved=G.validate(auto.layout),result=buildRoomGeneration(saved,f.roomId,{items:[],devices:[{entityId:f.devices[0].entity_id,u:.8,v:.8}]},f.devices);
 assert.deepEqual(result.layout.devices[0].appearance,saved.devices[0].appearance);assert.deepEqual(result.layout.hiddenDevices,saved.hiddenDevices);assert.equal(result.layout.devices[0].inferredPosition,true);assert.equal(result.deviceReview.find(row=>row.entityId===f.devices[0].entity_id).status,'updated');
});
