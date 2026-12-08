import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {hybridPlan} from '../home3d/plan-recognition.mjs';
const {normalizeSemanticPlan}=createRequire(import.meta.url)('../lib/home-plan-semantic');
const box=(a,b,c,d)=>[[a,b],[c,b],[c,d],[a,d]];
function fixture(polygons,{rotation=0,width=20.357,depth=41.683,pixels=[1000,1700]}={}){
 const plan={imageId:'synthetic-shared-boundary',x:7,z:-3,width,depth,rotation};
 const parts=polygons.map((polygon,i)=>normalizeSemanticPlan({rooms:[{name:'Synthetic room '+i,kind:'living',polygon,confidence:1}]},plan));
 const semantic={rooms:parts.flatMap(part=>part.rooms),assessment:parts.flatMap(part=>part.assessment),warnings:[]};
 semantic.rooms.forEach((room,i)=>{room.id='synthetic-room-'+i;semantic.assessment[i].id=room.id;});
 assert.equal(semantic.rooms.length,polygons.length);
 return {plan,semantic,local:{width:pixels[0],height:pixels[1],regions:[]}};
}
function run(f){return hybridPlan(f.local,f.plan,f.semantic);}
test('independent millimetre rounding does not reject synthetic shared edges at any view rotation or raster aspect',()=>{
 for(const rotation of [0,17,37,90,137])for(const pixels of [[1000,1700],[360,900],[2048,1024]])for(const polygons of [
  [box(137,219,473,601),box(137,601,473,871)],
  [box(137,219,473,871),box(473,219,823,871)]
 ]){
  const f=fixture(polygons,{rotation,pixels}),before=structuredClone(f),out=run(f);
  assert.equal(out.hybrid.conflictCount,0,JSON.stringify({rotation,pixels,polygons}));
  assert.equal(out.rooms.length,2);assert.deepEqual(f,before);
  assert.ok(out.assessment.every(item=>item.requiresReview&&item.confidence===null&&item.geometrySource==='model'));
  assert.ok(out.rooms.every(room=>room.spaceId===null));
 }
});
test('genuine small overlap remains rejected independently of source resolution and confidence',()=>{
 for(const rotation of [0,37,137])for(const pixels of [[500,700],[2000,2800]]){
  // One normalized image unit is 20.357 mm: it must not become a percentage allowance.
  const f=fixture([box(100,100,500,900),box(499,100,900,900)],{rotation,pixels}),out=run(f);
  assert.equal(out.rooms.length,0);assert.equal(out.hybrid.conflictCount,2);
 }
});
test('overlap exceeding the canonical precision tube is rejected even at four millimetres',()=>{
 const f=fixture([box(100,100,500,900),box(499.8,100,900,900)],{width:20,depth:40});
 const out=run(f);assert.equal(out.rooms.length,0);assert.equal(out.hybrid.conflictCount,2);
});
test('duplicates, nested spaces and crossing interiors remain symmetric conflicts',()=>{
 const shapes=[
  [box(100,100,800,900),box(100,100,800,900)],
  [box(100,100,800,900),box(300,300,500,500)],
  [box(100,400,900,600),box(400,100,600,900)],
  [[[100,100],[800,100],[800,400],[400,400],[400,900],[100,900]],box(300,300,700,700)]
 ];
 for(const polygons of shapes)for(const source of [polygons,[...polygons].reverse()]){
  const out=run(fixture(source));assert.equal(out.rooms.length,0);assert.equal(out.hybrid.conflictCount,2);
 }
});
test('a matching local shared boundary can refine rooms without inventing a semantic conflict',()=>{
 const polygons=[box(137,219,473,601),box(137,601,473,871)],f=fixture(polygons);
 f.local.regions=polygons.map((polygon,i)=>({id:'synthetic-local-'+i,points:polygon.map(([x,z])=>({x:x*f.local.width/1000,z:z*f.local.height/1000})),recommended:true,area:10,reason:null,conflictsWith:[]}));
 const out=run(f);assert.equal(out.rooms.length,2);assert.equal(out.hybrid.conflictCount,0);assert.equal(out.hybrid.refinedCount,2);
});
test('pure local candidates retain strict overlap rejection below semantic quantization tolerance',()=>{
 const f=fixture([],{width:20,depth:40,pixels:[1000,1000]});
 f.local.regions=[box(100,100,500,900),box(499.9,100,900,900)].map((polygon,i)=>({id:'synthetic-local-only-'+i,points:polygon.map(([x,z])=>({x,z})),recommended:true,area:10,reason:null,conflictsWith:[]}));
 f.local.rawRegions=f.local.regions;
 const out=run(f);assert.equal(out.rooms.length,1);assert.equal(out.hybrid.additionalLocal,1);
});
