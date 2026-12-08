import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {roomLighting,RoomLighting} from '../home3d/lighting.mjs';
globalThis.HomeLayout=G;
const id='switch.synthetic_shared',near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
function fixture(row=false,cross=false){
 const room={id:'synthetic_a',spaceId:'synthetic_area',height:2.7,x:0,z:0,rotation:0,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],decor:{kind:'none',items:[]}},other={...room,id:'synthetic_b',spaceId:'synthetic_other',decor:{kind:'none',items:[]}};
 const item={id:'synthetic_cabinet',x:1,z:1,appearance:{type:'shoe_cabinet',style:'recessed_console'},builtInLightsEnabled:false,decorativeLights:Array.from({length:4},(_,i)=>({id:'synthetic_strip_'+i,style:'strip',x:i*.1,y:1.5,z:0,width:.012,height:.5,depth:.012,lightEntityId:id}))};
 (cross?other:room).decor.items.push(item);
 return {layout:{rooms:cross?[room,other]:[room],devices:[{entityId:id,roomId:room.id,x:0,z:0,y:2.6,rotation:0,appearance:{type:'light',style:row?'recessed_row':'downlight',...(row?{lightCount:4,lightSpacing:.6}:{})}}]},catalog:{devices:[{entity_id:id,state:'on',available:true,attributes:{friendly_name:'Synthetic shared circuit'},stateObservation:{status:'fresh'}}]}};
}
test('one observed circuit preserves physical downlight and four furniture emitters with independent budgets',()=>{
 for(const row of[false,true]){const{layout,catalog}=fixture(row),state=roomLighting(layout,catalog)[0],source=state.lights[0];assert.equal(state.lights.length,1);assert.equal(source.id,id);assert.equal(source.fixturePlacements.length,row?8:5);near(source.energy,.37);const scene=new T.Scene(),fx=new RoomLighting(T,scene,G,{lowPower:true,realLights:true,reduced:true});try{fx.sync(layout,catalog,new Map([[layout.rooms[0].id,new T.Group()]]));const native=fx.lightRows.filter(r=>r.source.profile.type==='downlight'),strips=fx.lightRows.filter(r=>r.source.profile.type==='strip');assert.equal(native.length,row?4:1);assert.equal(strips.length,4);near(native.reduce((sum,r)=>sum+r.source.energy,0),.26);near(strips.reduce((sum,r)=>sum+r.source.energy,0),.11);assert.ok(native.every(r=>r.source.settings.range===2));assert.ok(strips.every(r=>r.source.settings.range===1.4));assert.equal(fx.slots.length,3);}finally{fx.dispose()}}
});
test('cross-room source keeps visible native emitter and hidden physical proxy remains suppressed',()=>{
 const{layout,catalog}=fixture(false,true),states=roomLighting(layout,catalog);assert.equal(states[0].lights.length,1);assert.equal(states[1].lights.length,1);near(states[0].lights[0].energy,.26);near(states[1].lights[0].energy,.11);layout.hiddenDevices=[id];assert.equal(roomLighting(layout,catalog)[0].on,false);assert.equal(roomLighting(layout,catalog)[1].lights[0].fixturePlacements.length,4);
});
test('unbound, off, stale, unavailable and disconnected sources cannot leave shared emitters active',()=>{
 const{layout,catalog}=fixture();for(const patch of[{state:'off'},{state:'unknown'},{available:false},{stateObservation:{status:'stale'}}])assert.equal(roomLighting(layout,{devices:[{...catalog.devices[0],...patch}]})[0].on,false);assert.equal(roomLighting(layout,{...catalog,sourceReady:false})[0].on,false);assert.equal(roomLighting(layout,{...catalog,stateObservation:{status:'stale'}})[0].on,false);assert.equal(roomLighting(layout,{devices:[]})[0].on,false);for(const l of layout.rooms[0].decor.items[0].decorativeLights)delete l.lightEntityId;near(roomLighting(layout,catalog)[0].lights[0].energy,.26);
});
