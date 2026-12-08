import test from 'node:test';import assert from 'node:assert/strict';
import G from '../home-layout-model.js';import * as T from '../vendor/three/three.module.min.js';
import {furnitureLightIds,linkedFurnitureLightContext} from '../home3d/light-circuit.mjs';
import {syncDecorativeFurnitureLights,roomLighting} from '../home3d/lighting.mjs';
import {syncMediaWallLight} from '../home3d/media-wall.mjs';import {syncDisplayCabinetLight} from '../home3d/display-cabinet.mjs';
globalThis.HomeLayout=G;
const light=()=>({id:'custom_a',name:'Custom light',style:'strip',x:0,y:.5,z:.1,rotation:0,tilt:0,width:.6,height:.012,depth:.012,color:'#12ab34',lightEntityId:'switch.synthetic_strip'});
const fixture=()=>{const item={id:'synthetic_host',appearance:{type:'tvstand',style:'media_wall',material:'default'},x:2,z:2,lightEntityId:'switch.synthetic_strip',decorativeLights:[light()]};return {...G.empty(),rooms:[{id:'synthetic_room',name:'Synthetic',spaceId:'synthetic_space',height:2.7,x:0,z:0,rotation:0,points:[{x:0,z:0},{x:5,z:0},{x:5,z:5},{x:0,z:5}],openings:[],decor:{kind:'none',items:[item]}}]}};
const source=(patch={})=>({entity_id:'switch.synthetic_strip',available:true,state:'on',stateObservation:{status:'fresh'},attributes:{friendly_name:'Synthetic strip',brightness:0,rgb_color:[255,0,0]},...patch});
test('strict additive schema roundtrip, reset and invalid records',()=>{
 const layout=G.validate(fixture()),item=layout.rooms[0].decor.items[0];assert.deepEqual(item.decorativeLights,[light()]);assert.equal(item.builtInLightsEnabled,undefined);
 const next=G.setFurniture(layout,'synthetic_room::'+item.id,{builtInLightsEnabled:false,decorativeLights:[]});assert.equal(next.rooms[0].decor.items[0].builtInLightsEnabled,false);assert.deepEqual(next.rooms[0].decor.items[0].decorativeLights,[]);
 const reset=G.setFurniture(next,'synthetic_room::'+item.id,{builtInLightsEnabled:null,decorativeLights:null});assert.equal('decorativeLights' in reset.rooms[0].decor.items[0],false);
 for(const patch of [{x:NaN},{y:-.01},{depth:7},{width:'1'},{extra:true},{style:'other'},{lightEntityId:'select.mode'},{id:''}]){const raw=fixture();Object.assign(raw.rooms[0].decor.items[0].decorativeLights[0],patch);assert.throws(()=>G.validate(raw));}
 const raw=fixture();raw.rooms[0].decor.items[0].decorativeLights.push(light());assert.throws(()=>G.validate(raw));raw.rooms[0].decor.items[0].decorativeLights=[];raw.rooms[0].decor.items[0].builtInLightsEnabled='false';assert.throws(()=>G.validate(raw));
});
test('native circuit dedup across builtin/custom/multiple hosts and builtin disable',()=>{
 const l=G.validate(fixture()),item=l.rooms[0].decor.items[0];item.decorativeLights.push({...light(),id:'custom_b',x:.5});l.rooms[0].decor.items.push({...structuredClone(item),id:'synthetic_second',x:3});
 assert.deepEqual(furnitureLightIds(item),['switch.synthetic_strip']);assert.equal(linkedFurnitureLightContext(l,'switch.synthetic_strip').length,2);
 let state=roomLighting(l,{devices:[source()]})[0];assert.equal(state.lights.length,1);assert.equal(state.lights[0].id,'switch.synthetic_strip');assert.equal(state.lights[0].fixturePlacements.length,6);
 item.builtInLightsEnabled=false;state=roomLighting(l,{devices:[source()]})[0];assert.equal(state.lights[0].fixturePlacements.length,5);assert.equal(roomLighting(l,{devices:[source()],sourceReady:false})[0].on,false);
});
test('custom emissive state independent of host, native light RGB and switch display color only',()=>{
 const root=new T.Group(),m=new T.MeshStandardMaterial({emissive:0xffffff});m.userData={furnitureLightRole:'decorative',decorativeLightId:'custom_a'};root.add(new T.Mesh(new T.BoxGeometry(),m));const item={decorativeLights:[light()]},devices=new Map([[source().entity_id,source()]]);
 syncDecorativeFurnitureLights(root,item,devices);assert.equal(m.emissiveIntensity,.9);assert.equal(m.emissive.getHexString(),'12ab34');assert.equal(syncDecorativeFurnitureLights(root,item,devices),false);
 for(const patch of [{state:'off'},{state:'unknown'},{available:false},{stateObservation:{status:'stale'}}]){devices.set(source().entity_id,source(patch));syncDecorativeFurnitureLights(root,item,devices);assert.equal(m.emissiveIntensity,0);}
 devices.set(source().entity_id,source());syncDecorativeFurnitureLights(root,item,devices,{sourceReady:false});assert.equal(m.emissiveIntensity,0);delete item.decorativeLights[0].lightEntityId;syncDecorativeFurnitureLights(root,item,devices);assert.equal(m.emissiveIntensity,0);
 item.decorativeLights[0].lightEntityId='light.synthetic_native';devices.set('light.synthetic_native',{...source(),entity_id:'light.synthetic_native',attributes:{brightness:128,rgb_color:[255,0,0]}});syncDecorativeFurnitureLights(root,item,devices);assert.equal(m.emissiveIntensity,.9*128/255);assert.equal(m.emissive.getHexString(),'ff0000');
});
test('legacy fixed emitter adapters preserve native valid ON indefinitely and reject auxiliary switches',()=>{
 for(const [sync,role] of [[syncMediaWallLight,'media'],[syncDisplayCabinetLight,'display']]){const root=new T.Group(),m=new T.MeshStandardMaterial({emissive:0xffffff});if(role==='media')m.userData.mediaWallLightRole='strip';else m.name='display_fixed_led_strip';root.add(new T.Mesh(new T.BoxGeometry(),m));sync(root,source({last_updated:'2000-01-01',stateObservation:{status:'fresh',confirmedAt:1}}),{allowMappedSwitch:true,now:1e12});assert.equal(m.emissiveIntensity,.9);sync(root,source({attributes:{friendly_name:'合成指示灯'}}),{allowMappedSwitch:true});assert.equal(m.emissiveIntensity,0);}
});

test('custom source unavailable/auxiliary/removed clears without changing neutral surface',()=>{
 const root=new T.Group(),m=new T.MeshStandardMaterial({color:'#e8e6e0',emissive:0xffffff});m.userData={furnitureLightRole:'decorative',decorativeLightId:'custom_a'};root.add(new T.Mesh(new T.BoxGeometry(),m));const item={decorativeLights:[light()]};
 const actual={...source(),entity_id:'light.synthetic_indicator',attributes:{friendly_name:'演示 指示灯'}};item.decorativeLights[0].lightEntityId=actual.entity_id;syncDecorativeFurnitureLights(root,item,new Map([[actual.entity_id,actual]]));assert.equal(m.emissiveIntensity,0);assert.equal(m.color.getHexString(),'e8e6e0');
 item.decorativeLights[0].lightEntityId=source().entity_id;syncDecorativeFurnitureLights(root,item,new Map([[source().entity_id,source()]]));assert.equal(m.emissiveIntensity,.9);syncDecorativeFurnitureLights(root,{decorativeLights:[]},new Map([[source().entity_id,source()]]));assert.equal(m.emissiveIntensity,0);assert.equal(m.color.getHexString(),'e8e6e0');
});
