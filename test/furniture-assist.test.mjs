import test from 'node:test';
import assert from 'node:assert/strict';
import {snapFurniture,findDuplicatePlacement,furnitureConflict} from '../home3d/furniture-assist.mjs';
import {footprintInRoom,footprintsOverlap} from '../home3d/device-presentation.mjs';
const room=()=>({id:'synthetic-room',height:3,rotation:37,x:20,z:-12,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}]});
const shape=(patch={})=>({id:'synthetic-chair',model:'chair',x:0,z:0,width:1,depth:.6,rotation:0,bottom:.12,top:1.1,anchor:{x:0,z:0},...patch});
const moved=(s,p)=>({...s,x:s.x+p.x-s.anchor.x,z:s.z+p.z-s.anchor.z,anchor:p});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} ≈ ${b}`);

test('drag snaps the measured footprint to a wall with centimetre clearance without moving any source',()=>{
 const r=room(),s=shape(),before=JSON.stringify({r,s});
 const result=snapFurniture({room:r,shape:s,point:{x:2.37,z:0}});
 assert.equal(result.valid,true);assert.equal(result.kind,'wall');assert.equal(result.snapped,true);near(result.position.x,2.46);
 near(result.guides.find(g=>g.kind==='distance').distance,.04);
 assert.equal(JSON.stringify({r,s}),before);
});

test('non-right-angle furniture uses its real support extent and room-local coordinates',()=>{
 const r=room(),s=shape({rotation:37}),extent=(Math.cos(37*Math.PI/180)+.6*Math.sin(37*Math.PI/180))/2;
 const result=snapFurniture({room:r,shape:s,point:{x:3-extent-.11,z:.4}});
 assert.equal(result.valid,true);near(result.position.x,Math.round((3-extent-.04)*1000)/1000);
 assert.ok(footprintInRoom(moved(s,result.position),r));
 assert.equal(s.rotation,37);assert.equal(r.rotation,37);assert.equal(r.x,20);
});

test('alignment is safe, supports off-centre pivots, and does not snap through another object',()=>{
 const s=shape({anchor:{x:-.1,z:0}}),other=shape({id:'synthetic-other',x:0,z:2});
 const result=snapFurniture({room:room(),shape:s,others:[other],point:{x:.01,z:0}});
 assert.equal(result.valid,true);assert.equal(result.kind,'align');near(result.position.x,-.1);
 const guide=result.guides.find(g=>g.kind==='align');near(guide.from.x,guide.to.x);
 const crowded=snapFurniture({room:room(),shape:s,others:[other],point:{x:-.1,z:2}});
 assert.equal(crowded.valid,false);assert.equal(crowded.conflict.kind,'furniture');assert.equal(crowded.conflict.id,other.id);
});

test('a blocked doorway is rejected and a failed drag leaves the requested position visible for correction',()=>{
 const door={id:'synthetic-door',x:2.5,z:0,width:1,depth:1.2,rotation:0,bottom:.17,top:2};
 const result=snapFurniture({room:room(),shape:shape(),doors:[door],point:{x:2.4,z:0}});
 assert.equal(result.valid,false);assert.equal(result.conflict.kind,'door');assert.equal(result.conflict.id,door.id);assert.match(result.message,/门口/);
 near(result.position.x,2.4);assert.equal(shape().x,0);
});

test('disabled snapping keeps the exact pointer anchor while still reporting boundary and spacing',()=>{
 const source=shape(),r=room(),raw={x:2.3729,z:.153};
 const result=snapFurniture({room:r,shape:source,point:raw,enabled:false});
 assert.deepEqual(result.position,raw);assert.equal(result.snapped,false);assert.equal(result.valid,true);assert.ok(result.guides.some(g=>g.kind==='distance'));
 assert.equal(snapFurniture({room:r,shape:source,point:{x:9,z:0},enabled:false}).conflict.kind,'boundary');
});

test('concave room edges and height limits remain authoritative',()=>{
 const r=room();r.points=[{x:0,z:0},{x:4,z:0},{x:4,z:1},{x:1,z:1},{x:1,z:4},{x:0,z:4}];
 assert.equal(furnitureConflict({room:r,shape:shape({x:.8,z:.8,width:1,depth:1,anchor:{x:.8,z:.8}})}).kind,'boundary');
 assert.equal(furnitureConflict({room:room(),shape:shape({top:3.2})}).kind,'boundary');
});

test('duplicate uses a free nearby anchor at the same rotation/size and does not overlap the source',()=>{
 const r=room(),s=shape({rotation:37}),other=shape({id:'synthetic-other',x:2,z:0}),snapshot=JSON.stringify({r,s,other});
 const result=findDuplicatePlacement({room:r,shape:s,others:[other]});assert.ok(result);
 const copy=moved(s,result.position);assert.ok(footprintInRoom(copy,r));assert.equal(footprintsOverlap(copy,s),false);assert.equal(footprintsOverlap(copy,other),false);
 assert.equal(copy.rotation,37);assert.equal(copy.width,s.width);assert.equal(copy.depth,s.depth);assert.equal(JSON.stringify({r,s,other}),snapshot);
});

test('duplicate cannot fill an occupied room or door approach and reports no invented placement',()=>{
 const r=room();r.points=[{x:-.5,z:-.3},{x:.5,z:-.3},{x:.5,z:.3},{x:-.5,z:.3}];
 assert.equal(findDuplicatePlacement({room:r,shape:shape()}),null);
 const d={x:0,z:0,width:6,depth:6,rotation:0,bottom:.17,top:2};
 assert.equal(findDuplicatePlacement({room:room(),shape:shape(),doors:[d]}),null);
});

test('id-less obstacles are still solid and preset rugs remain nonblocking',()=>{
 const selected=shape({id:undefined}),other=shape({id:undefined});
 assert.equal(furnitureConflict({room:room(),shape:selected,others:[other]}).kind,'furniture');
 assert.equal(furnitureConflict({room:room(),shape:selected,others:[shape({id:'rug',model:null,key:'living_rug'})]}),null);
});

test('invalid input is rejected without unbounded work or mutation',()=>{
 assert.throws(()=>snapFurniture({room:room(),shape:shape(),point:{x:NaN,z:0}}));
 assert.throws(()=>snapFurniture({room:room(),shape:shape(),point:{x:0,z:0},tolerance:5}));
 assert.throws(()=>findDuplicatePlacement({room:room(),shape:shape({width:0})}));
});


test('spacing references measure neighboring edges, not their object centers',()=>{
 const other=shape({id:'synthetic-gap',x:2,z:0});
 const result=snapFurniture({room:room(),shape:shape(),others:[other],point:{x:0,z:0},enabled:false});
 const guide=result.guides.find(g=>g.targetId===other.id);assert.ok(guide);near(guide.distance,1);near(Math.hypot(guide.to.x-guide.from.x,guide.to.z-guide.from.z),1);
 assert.equal(result.valid,true);
});


test('compound empty corners are free only with both live part footprints, and real parts still block',()=>{
 const base={bottom:.12,top:1.1,rotation:0};
 const cabinet=shape({id:'synthetic-l-cabinet',model:'cabinet',width:2,depth:2,parts:[
  {...base,x:-.8,z:0,width:.4,depth:2},
  {...base,x:0,z:-.8,width:2,depth:.4},
 ]});
 const box=shape({x:.5,z:.5,anchor:{x:.5,z:.5},width:.3,depth:.3});box.parts=[{...base,x:.5,z:.5,width:.3,depth:.3}];
 assert.equal(footprintsOverlap(box,cabinet),true);
 assert.equal(furnitureConflict({room:room(),shape:box,others:[cabinet]}),null);
 assert.equal(furnitureConflict({room:room(),shape:{...box,parts:undefined},others:[cabinet]}).kind,'furniture','missing live parts conservatively retain broad-phase rejection');
 const hit={...box,x:-.8,anchor:{x:-.8,z:.5},parts:[{...base,x:-.8,z:.5,width:.3,depth:.3}]};
 assert.equal(furnitureConflict({room:room(),shape:hit,others:[cabinet]}).kind,'furniture');
});

test('drag and duplicate translate compound parts with the pivot and preserve source snapshots',()=>{
 const base={bottom:.12,top:1.1,rotation:0};
 const cabinet=shape({id:'synthetic-cabinet',model:'cabinet',width:2,depth:2,parts:[
  {...base,x:-.8,z:0,width:.4,depth:2},{...base,x:0,z:-.8,width:2,depth:.4},
 ]});
 const box=shape({width:.3,depth:.3,parts:[{...base,x:0,z:0,width:.3,depth:.3}]});
 const before=JSON.stringify({cabinet,box});
 const snapped=snapFurniture({room:room(),shape:box,others:[cabinet],point:{x:.5,z:.5},enabled:false});
 assert.equal(snapped.valid,true,'moved selected part uses requested position, not its original origin');
 const collision=snapFurniture({room:room(),shape:box,others:[cabinet],point:{x:-.8,z:.5},enabled:false});
 assert.equal(collision.conflict.kind,'furniture');
 const clone=findDuplicatePlacement({room:room(),shape:cabinet,others:[box]});assert.ok(clone);
 assert.equal(JSON.stringify({cabinet,box}),before);
});

test('walkable rugs preserve the scene exemption in both selection directions while manual rug-like ids stay solid',()=>{
 const rug=shape({id:'synthetic-rug',model:'rug'}),preset=shape({id:'synthetic-preset-rug',model:null,key:'living_rug'}),chair=shape();
 for(const selected of [rug,preset]){
  assert.equal(furnitureConflict({room:room(),shape:selected,others:[chair]}),null);
  assert.equal(furnitureConflict({room:room(),shape:chair,others:[selected]}),null);
 }
 assert.equal(furnitureConflict({room:room(),shape:chair,others:[shape({id:'synthetic-manual_rug',key:'custom_rug',model:'table'})]}).kind,'furniture');
});


test('an already aligned orthogonal axis cannot swallow a real wall snap',()=>{
 const other=shape({id:'synthetic-aligned-copy'});
 const result=snapFurniture({room:room(),shape:shape(),others:[other],point:{x:2.37,z:0}});
 assert.equal(result.kind,'wall');near(result.position.x,2.46);near(result.position.z,0);
 assert.ok(result.guides.some(guide=>guide.kind==='align'&&guide.axis==='z'),'the unchanged aligned axis remains visible as guidance');
});

test('a neighboring gap candidate cannot prevent placing a sofa against its nearby wall',()=>{
 const r=room();r.points=[{x:-6,z:-5},{x:6,z:-5},{x:6,z:5},{x:-6,z:5}];
 const sofa=shape({id:'synthetic-sofa',model:'sofa',width:1.8,depth:.81});
 const copy={...sofa,id:'synthetic-sofa-copy',z:-.875,anchor:{x:0,z:-.875}};
 const result=snapFurniture({room:r,shape:sofa,others:[copy],point:{x:-5,z:0}});
 assert.equal(result.kind,'wall');near(result.position.x,-5.06);near(result.position.z,0);assert.equal(result.valid,true);
 near(result.guides.find(guide=>guide.kind==='distance'&&!guide.targetId).distance,.04);
});
