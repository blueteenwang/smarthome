import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import {WindowDaylight,windowDaylightFields,windowDaylightValue} from '../home3d/room-environment.mjs';
import {createRoomTrim} from '../home3d/room-environment.mjs';
import {RoomLighting} from '../home3d/lighting.mjs';
import Layout from '../home-layout-model.js';
const room=i=>({id:'synthetic-resource-'+i,x:i*20,z:0,height:2.7,rotation:0,points:[{x:0,z:0},{x:6,z:0},{x:6,z:6},{x:0,z:6}],openings:[{type:'window',wall:0,offset:.5,width:2}]});
test('clockwise window geometry points inward and changes no persistent room data',()=>{
 const r=room(0);r.points.reverse();r.openings=[{type:'window',wall:2,offset:.5,width:2}];
 const before=JSON.stringify(r),fields=windowDaylightFields({rooms:[r]},r);assert.equal(fields.length,1);
 assert.ok(fields[0].normal.z>.99);assert.ok(windowDaylightValue({x:3,z:.6},fields)>0);assert.equal(windowDaylightValue({x:3,z:-.6},fields),0);assert.equal(JSON.stringify(r),before);
});
test('all-house daylight is bounded, stable day/night updates reuse GPU resources and dispose once',()=>{
 const rooms=Array.from({length:40},(_,i)=>room(i)),parents=new Map(rooms.map(r=>[r.id,new T.Group()])),view=new WindowDaylight(T,{lowPower:true});
 view.rebuild({rooms},parents);assert.ok(view.rooms.length>0&&view.rooms.length<=16);
 const rows=[...view.rooms],textures=rows.map(r=>r.map),geometries=rows.map(r=>r.mesh.geometry),versions=textures.map(t=>t.version);let released=0;
 for(const row of rows){assert.equal(row.map.image.data.byteLength,96*96*4);assert.equal(row.map.generateMipmaps,false);for(const resource of [row.map,row.material,row.mesh.geometry])resource.addEventListener('dispose',()=>released++);}
 for(let i=0;i<90;i++){view.setAppearance({amount:i%2,strength:1,tint:[1,1,1]});assert.deepEqual(view.rooms.map(r=>r.map),textures);assert.deepEqual(view.rooms.map(r=>r.mesh.geometry),geometries);}
 assert.deepEqual(textures.map(t=>t.version),versions);view.setAppearance({amount:0});assert.ok(rows.every(r=>!r.mesh.visible&&r.material.uniforms.amount.value===0));
 assert.equal(view.setAppearance({amount:NaN}),false);assert.ok(rows.every(r=>!r.mesh.visible));view.dispose();view.dispose();assert.equal(released,rows.length*3);assert.ok(rows.every(r=>r.mesh.parent===null));
});
test('architectural trim is one noninteractive opaque mesh with bounded triangles and caller clipping',()=>{
 const r=room(0),plane=new T.Plane(new T.Vector3(0,-1,0),1.6),mesh=createRoomTrim(T,r,{clippingPlanes:[plane]});
 assert.equal(mesh.children.length,0);assert.equal(mesh.material.transparent,false);assert.equal(mesh.material.clippingPlanes[0],plane);assert.equal(mesh.castShadow,false);assert.equal(mesh.receiveShadow,true);assert.equal(mesh.userData.roomSurface,true);assert.ok(mesh.geometry.getAttribute('position').count<=256*72);
 const results=[];mesh.raycast(new T.Raycaster(),results);assert.equal(results.length,0);mesh.geometry.dispose();mesh.material.dispose();
});
test('scene rebuild disposal order releases daylight and trim originals and lighting clones once',()=>{
 const r=room(0),scene=new T.Scene(),parent=new T.Group(),trim=createRoomTrim(T,r),nodes=new Map([[r.id,parent]]),layout={rooms:[r],devices:[]};scene.add(parent);parent.add(trim);
 const daylight=new WindowDaylight(T,{lowPower:true});daylight.rebuild(layout,nodes);const row=daylight.rooms[0],owned=[trim.geometry,trim.material,row.mesh.geometry,row.material,row.map],counts=new Map(owned.map(resource=>[resource,0]));
 for(const resource of owned)resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1));
 const original=trim.material,lighting=new RoomLighting(T,scene,Layout,{reduced:true,lowPower:true});lighting.sync(layout,{devices:[]},nodes);lighting.tick(.1);const clone=trim.material;assert.notEqual(clone,original);assert.equal(row.mesh.material,row.material,'custom daylight shader is not cloned as household lighting');let cloneDisposals=0;clone.addEventListener('dispose',()=>cloneDisposals++);
 // Match HomeScene.setLayout: detach owned overlays before generic room
 // teardown, then restore original room materials before disposing the tree.
 daylight.dispose();lighting.prepareRebuild();assert.equal(trim.material,original);assert.equal(row.mesh.parent,null);trim.geometry.dispose();trim.material.dispose();parent.remove(trim);daylight.dispose();lighting.dispose();
 assert.equal(cloneDisposals,1);assert.ok([...counts.values()].every(count=>count===1));
});
