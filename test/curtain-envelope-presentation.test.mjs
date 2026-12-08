import test from 'node:test';
import assert from 'node:assert/strict';
import {devicePresentations} from '../home3d/device-presentation.mjs';
const fixture=()=>({rooms:[{id:'synthetic_room',height:3,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}]}],devices:[
 {entityId:'cover.synthetic_fabric',roomId:'synthetic_room',x:0,z:0,y:1.5,rotation:90,appearance:{type:'cover',style:'standard',axisScale:{x:4,y:2.8,z:1}}},
 {entityId:'cover.synthetic_sheer',roomId:'synthetic_room',x:.12,z:0,y:1.5,rotation:90,appearance:{type:'cover',style:'sheer',axisScale:{x:4,y:2.8,z:1}}},
 {entityId:'camera.synthetic',roomId:'synthetic_room',x:.025,z:-1.2,y:2.75,rotation:0,appearance:{type:'camera',style:'standard'}}]});
const catalog=(l,state='open',position=100,patch={})=>({devices:l.devices.map(p=>({entity_id:p.entityId,state,attributes:{...(p.entityId.startsWith('cover.')?{device_class:'curtain',current_position:position}:{})},...patch}))});
test('soft side-drawn layers and nearby camera stay physical at every position and unknown status',()=>{
 for(const [state,position,patch] of [['open',100,{}],['closed',0,{}],['opening',35,{}],['closing',72,{}],['unknown',undefined,{}],['unavailable',undefined,{available:false}],['open',100,{stateObservation:{status:'stale'}}]]){
  const l=fixture(),before=structuredClone(l),c=catalog(l,state,position,patch),decisions=devicePresentations(l,c);
  for(const p of l.devices){assert.equal(decisions.get(p.entityId).markerOnly,false,`${state}: ${p.entityId}`);assert.equal(decisions.get(p.entityId).reason,null);}
  assert.deepEqual(l,before);
 }
});
test('curtain layer envelope overlap does not erase the pair, independent of catalog availability',()=>{
 const l=fixture();l.devices[1].x=.02;
 for(const c of [{},catalog(l)])for(const p of l.devices)assert.equal(devicePresentations(l,c).get(p.entityId).markerOnly,false);
});
test('strict placement callers retain original curtain envelope collision rejection',()=>{
 const l=fixture(),c=catalog(l),strict=devicePresentations(l,c,{strictDeviceCollisions:true});
 for(const p of l.devices){assert.equal(strict.get(p.entityId).markerOnly,true);assert.equal(strict.get(p.entityId).reason,'device-overlap');}
 for(const p of l.devices)assert.equal(devicePresentations(l,c).get(p.entityId).markerOnly,false);
});
test('rigid camera collisions and curtain room boundaries remain blocking',()=>{
 const l=fixture();l.devices.push({...l.devices[2],entityId:'camera.synthetic_second'});
 for(const p of l.devices.filter(p=>p.entityId.startsWith('camera.')))assert.equal(devicePresentations(l,catalog(l)).get(p.entityId).reason,'device-overlap');
 l.devices[0].x=4;assert.equal(devicePresentations(l,catalog(l)).get(l.devices[0].entityId).reason,'room-boundary');
});
test('roller blinds, non-curtain covers and airers do not receive the soft fabric exception',()=>{
 for(const variant of ['roller','window','airer']){
  const l=fixture();l.devices=l.devices.slice(0,1);const first=l.devices[0];first.appearance=variant==='airer'?{type:'airer',style:'standard'}:variant==='roller'?{type:'cover',style:'roller'}:first.appearance;first.y=1.5;first.rotation=0;
  l.devices.push({entityId:'camera.synthetic',roomId:'synthetic_room',x:0,z:0,y:1.5,rotation:0,appearance:{type:'camera',style:'standard'}});
  const c=catalog(l);if(variant==='window')c.devices[0].attributes.device_class='window';
  assert.equal(devicePresentations(l,c).get('camera.synthetic').reason,'device-overlap',variant);
 }
});
