import test from 'node:test';import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';import G from '../home-layout-model.js';
import {RoomLighting} from '../home3d/lighting.mjs';import {createCrossLegDesk} from '../home3d/cross-leg-desk.mjs';
globalThis.HomeLayout=G;
function fixture(){
 const room={id:'synthetic_room',spaceId:'synthetic_area',x:0,z:0,rotation:0,height:2.7,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],decor:{kind:'none',items:[{id:'synthetic_desk',x:0,z:0,y:0,rotation:0,appearance:{type:'desk',style:'cross_leg',material:'default'}}]}};
 const group=new T.Group(),desk=new T.Group();desk.userData={type:'furniture',key:'synthetic_desk'};desk.position.y=.12;desk.add(createCrossLegDesk(T));group.add(desk);const scene=new T.Scene();scene.add(group);
 const lamp={entity_id:'light.synthetic_desk',state:'on',attributes:{friendly_name:'Synthetic desk lamp',brightness:26,color_temp_kelvin:3900}},ceiling={entity_id:'light.synthetic_ceiling',state:'on',attributes:{friendly_name:'Synthetic ceiling'}};
 const layout={rooms:[room],devices:[{entityId:lamp.entity_id,roomId:room.id,x:.3,z:-.1,y:.9,rotation:0,appearance:{type:'light',style:'desk_bar',material:'default'}},{entityId:ceiling.entity_id,roomId:room.id,x:0,z:0,y:2.6}]},catalog={devices:[lamp,ceiling]},effect=new RoomLighting(T,scene,G,{reduced:true,lowPower:true,realLights:true}),nodes=new Map([[room.id,group]]);
 const sync=()=>{effect.sync(layout,catalog,nodes);effect.setFocusLight(lamp.entity_id);effect.tick(.1)};sync();return{room,group,lamp,layout,catalog,effect,sync};
}
test('native low-brightness desk source illuminates its actual tabletop from the lamp head within the existing mobile pool',()=>{
 const f=fixture();try{const row=f.effect.lightRows.find(r=>r.source.id===f.lamp.entity_id),spot=f.effect.spotSlots[0],foot=f.effect.slots.find(s=>s.visible&&s.userData.sourceId===f.lamp.entity_id);
 assert.equal(row.field.supportId,'synthetic_desk');assert.ok(Math.abs(row.field.height-1.3)<.001);assert.ok(Math.abs(row.field.receiverY-.905)<.001);assert.equal(row.source.brightness,26/255);assert.ok(spot.visible&&spot.intensity>1);assert.equal(spot.userData.sourceId,f.lamp.entity_id);assert.ok(Math.abs(spot.position.y-1.3)<.001);assert.ok(Math.abs(spot.target.position.y-.905)<.001);assert.notEqual(spot.target.position.z,spot.position.z);
 assert.ok(foot&&foot.material.opacity>0);assert.ok(Math.abs(foot.position.y-.905)<1e-7);const pos=foot.geometry.getAttribute('position');for(let i=0;i<pos.count;i++){assert.ok(Math.abs(pos.getX(i))<=.55+1e-6);assert.ok(Math.abs(pos.getZ(i))<=.25+1e-6)}
 assert.equal(f.effect.spotSlots.length,1);assert.equal(f.effect.slots.length,3);assert.equal(spot.castShadow,false);assert.equal(f.lamp.attributes.brightness,26);
 for(let i=0;i<120;i++)assert.equal(f.effect.tick(.1),false);
 }finally{f.effect.dispose()}
});
test('OFF, stale and disconnected desk observations cannot retain a desktop spot or ghost footprint',()=>{
 for(const change of [f=>{f.lamp.state='off'},f=>{f.lamp.stateObservation={status:'stale'}},f=>{f.catalog.sourceReady=false}]){const f=fixture();try{change(f);f.sync();assert.ok(!f.effect.spotSlots.some(s=>s.visible&&s.userData.sourceId===f.lamp.entity_id));assert.ok(!f.effect.slots.some(s=>s.visible&&s.userData.sourceId===f.lamp.entity_id));}finally{f.effect.dispose()}}
});

test('overview reserves a supported desk surface effect without adding lights, while room view retains task priority after selection closes',()=>{
 const f=fixture();try{for(let i=0;i<5;i++){const id='light.synthetic_extra_'+i;f.catalog.devices.push({entity_id:id,state:'on',attributes:{friendly_name:'Synthetic ceiling'}});f.layout.devices.push({entityId:id,roomId:f.room.id,x:i*.1,z:1,y:2.6});}
 f.effect.sync(f.layout,f.catalog,f.effect.nodes);f.effect.setFocusLight(null);f.effect.tick(.1);assert.equal(f.effect.spotSlots[0].userData.sourceId,f.lamp.entity_id);assert.ok(f.effect.slots.some(s=>s.visible&&s.userData.sourceId===f.lamp.entity_id));
 f.effect.setViewRoom(f.room.id);f.effect.tick(.1);assert.equal(f.effect.spotSlots[0].userData.sourceId,f.lamp.entity_id);assert.equal(f.effect.spotSlots.length,1);assert.equal(f.effect.slots.length,3);assert.equal(f.lamp.attributes.brightness,26);
 }finally{f.effect.dispose()}
});

test('explicitly selected source outranks the previous camera room without changing source energy',()=>{
 const f=fixture();try{const room={...f.room,id:'synthetic_other',spaceId:'synthetic_other_area',decor:{kind:'none',items:[]}},group=new T.Group();f.layout.rooms.push(room);f.effect.nodes.set(room.id,group);const device={entity_id:'light.synthetic_other',state:'on',attributes:{friendly_name:'Synthetic ceiling'}};f.catalog.devices.push(device);f.layout.devices.push({entityId:device.entity_id,roomId:room.id,x:0,z:0,y:2.6});f.effect.sync(f.layout,f.catalog,f.effect.nodes);const before=JSON.stringify(f.effect.lightRows.map(r=>[r.key,r.source.energy]));f.effect.setViewRoom(f.room.id);f.effect.setFocusLight(device.entity_id);f.effect.tick(.1);assert.equal(f.effect.spotSlots[0].userData.sourceId,device.entity_id);assert.equal(JSON.stringify(f.effect.lightRows.map(r=>[r.key,r.source.energy])),before);
 }finally{f.effect.dispose()}
});
