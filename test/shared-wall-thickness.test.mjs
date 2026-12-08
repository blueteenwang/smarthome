import test from 'node:test';
import assert from 'node:assert/strict';
import Layout from '../home-layout-model.js';
import {buildSharedWallPlan,projectSharedWallOpenings} from '../home3d/shared-wall-model.mjs';
globalThis.HomeLayout=Layout;
const room=(id,x)=>({id,name:'Synthetic '+id,spaceId:null,x,z:0,rotation:0,height:2.7,color:'#445566',points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],openings:[],decor:{kind:'none'}});
for(const gap of [-.004,0,.04,.11,.16,.25])test('shared wall uses gap once with minimum thickness: '+gap,()=>{
 const source={...Layout.empty(),rooms:[room('a',0),room('b',4+gap)]},before=JSON.stringify(source),plan=buildSharedWallPlan(source),pair=plan.pairs[0];assert.ok(pair);
 const xs=pair.footprint.map(p=>p.x);assert.ok(Math.abs(Math.max(...xs)-Math.min(...xs)-Math.max(.11,gap))<1e-6);assert.equal(JSON.stringify(source),before);
 const shift=(Math.max(...xs)+Math.min(...xs))/2;assert.ok(Math.abs(shift-(4+gap/2))<1e-6);
 source.rooms[1].openings=[{wall:3,type:'door',offset:.5,width:.9}];const projected=projectSharedWallOpenings(source);assert.equal(projected.layout.rooms[0].openings.length,1);assert.equal(projected.layout.rooms[1].openings.length,1);
});
