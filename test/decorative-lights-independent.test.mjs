import test from 'node:test';
import assert from 'node:assert/strict';
import G from '../home-layout-model.js';
import * as T from '../vendor/three/three.module.min.js';
import {roomLighting,syncDecorativeFurnitureLights} from '../home3d/lighting.mjs';
import {furnitureLightIds} from '../home3d/light-circuit.mjs';
globalThis.HomeLayout=G;
const S='switch.synthetic_shared_power';
const light=(id,extra={})=>({id,name:'Synthetic accent',style:'strip',x:.4,y:.6,z:.2,rotation:0,tilt:0,width:.5,height:.01,depth:.01,color:'#19a7cd',lightEntityId:S,...extra});
const device=(extra={})=>({entity_id:S,state:'on',available:true,stateObservation:{status:'fresh'},last_updated:'2000-01-01T00:00:00Z',space:{id:'synthetic_other_area'},attributes:{friendly_name:'Synthetic power',brightness:0,rgb_color:[255,0,0]},...extra});
const room=(id,x=0)=>({id,name:'Synthetic room',spaceId:id,x,z:0,rotation:0,height:3,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],decor:{kind:'none',items:[{id:'host',appearance:{type:'bookcase',style:'glass',material:'default'},x:1,z:1,y:.3,rotation:90,scale:2,axisScale:{x:.5,y:.5,z:1},lightEntityId:S,decorativeLights:[light('first'),light('second')]}]}});
test('independent native shared source survives cross-area and long ON without duplication or synthetic IDs',()=>{
 const layout=G.validate({...G.empty(),rooms:[room('synthetic_a'),room('synthetic_b',10)]}),catalog={devices:[device(),device()]},before=structuredClone(catalog);
 for(const r of layout.rooms)assert.deepEqual(furnitureLightIds(r.decor.items[0]),[S]);
 for(const state of roomLighting(layout,catalog)){assert.equal(state.lights.length,1);assert.equal(state.lights[0].id,S);assert.equal(state.lights[0].fixturePlacements.length,3);const p=state.lights[0].fixturePlacements[1];assert.ok(Math.abs(p.x-.6)<1e-8);assert.ok(Math.abs(p.z-1.4)<1e-8);assert.ok(Math.abs(p.y-1.02)<1e-8);}
 assert.deepEqual(catalog,before);
});
test('independent stable sync preserves unrelated surfaces and omitted source stays dark',()=>{
 const root=new T.Group(),item={lightEntityId:S,decorativeLights:[light('first'),light('second',{lightEntityId:undefined})]},sources=new Map([[S,device()]]),materials=[];
 for(const id of ['first','second']){const m=new T.MeshStandardMaterial({color:'#eae8e0',emissive:0xffffff});m.userData={furnitureLightRole:'decorative',decorativeLightId:id};root.add(new T.Mesh(new T.BoxGeometry(),m));materials.push(m);}
 const glass=new T.MeshStandardMaterial({color:'#123456',transparent:true,opacity:.4,emissive:0x090807,emissiveIntensity:.2});root.add(new T.Mesh(new T.BoxGeometry(),glass));const unchanged=glass.toJSON();
 syncDecorativeFurnitureLights(root,item,sources);assert.equal(materials[0].emissive.getHexString(),'19a7cd');assert.equal(materials[1].emissiveIntensity,0);
 for(let i=0;i<120;i++)assert.equal(syncDecorativeFurnitureLights(root,item,sources),false);
 assert.deepEqual(glass.toJSON(),unchanged);
 for(const patch of [{state:'off'},{available:false},{stateObservation:{status:'stale'}}]){sources.set(S,device(patch));syncDecorativeFurnitureLights(root,item,sources);assert.equal(materials[0].emissiveIntensity,0);}
});
test('independent schema rejects services nested payloads nonfinite dimensions and excessive records',()=>{
 for(const patch of [{service:'turn_on'},{data:{}},{x:Infinity},{height:NaN},{rotation:'0'},{lightEntityId:'script.synthetic'},{color:'red'},{id:'bad/id'}]){const raw={...G.empty(),rooms:[room('synthetic_a')]};Object.assign(raw.rooms[0].decor.items[0].decorativeLights[0],patch);assert.throws(()=>G.validate(raw));}
 const raw={...G.empty(),rooms:[room('synthetic_a')]};raw.rooms[0].decor.items[0].decorativeLights=Array.from({length:17},(_,i)=>light('line_'+i));assert.throws(()=>G.validate(raw));
});
test('independent placement checks rotated attachment extents and concave crossing before mutation',async()=>{
 const {registerHooks}=await import('node:module'),fs=await import('node:fs'),vm=await import('node:vm');
 const hook=registerHooks({resolve(s,c,n){return n(s.startsWith('/vendor/')?new URL('..'+s,import.meta.url).href:s,c)}});
 try{
 const {furnishingObject,disposeTree}=await import('../home3d/objects.mjs');
 const text=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8'),start=text.indexOf('  validateDecorativeLightPlacement('),end=text.indexOf('  furnitureData(',start),realm=vm.createContext({THREE:T,G,furnishingObject,disposeTree});vm.runInContext('class Subject{'+text.slice(start,end)+'};globalThis.Subject=Subject;',realm);
 const r=room('synthetic_a');r.decor.items[0]={...r.decor.items[0],x:-2,z:-2,y:0,rotation:0,scale:1,axisScale:{x:1,y:1,z:1},decorativeLights:[light('first',{x:0,z:0,y:1})]};
 const layout=G.validate({...G.empty(),rooms:[r]}),scene=new realm.Subject(),id='synthetic_a::host';assert.equal(scene.validateDecorativeLightPlacement(id,layout),true);
 const high=structuredClone(layout);Object.assign(high.rooms[0].decor.items[0].decorativeLights[0],{y:2.85,width:1,depth:1,rotation:0,tilt:90});assert.throws(()=>scene.validateDecorativeLightPlacement(id,high),/高度/);
 const concave=structuredClone(layout);concave.rooms[0].points=[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:1,z:4},{x:1,z:0},{x:-1,z:0},{x:-1,z:4},{x:-4,z:4}];Object.assign(concave.rooms[0].decor.items[0].decorativeLights[0],{x:2,z:4,width:5,height:.01,depth:.01});const before=structuredClone(concave);assert.throws(()=>scene.validateDecorativeLightPlacement(id,concave),/轮廓/);assert.deepEqual(concave,before);
 }finally{hook.deregister();}
});
