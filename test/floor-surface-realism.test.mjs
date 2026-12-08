import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
const source=fs.readFileSync(new URL('../home3d/objects.mjs',import.meta.url),'utf8');
const body=source.slice(source.indexOf('export function floorMaterial'),source.indexOf('export function furnishingObject')).replace('export function','function');
function fixture(mode='normal'){
 const canvases=[];
 const document={createElement(){if(mode==='throw')throw Error('synthetic canvas unavailable');const commands=[];
  const ctx=new Proxy({},{get:(o,key)=>key in o?o[key]:(...args)=>commands.push([key,...args,o.fillStyle,o.strokeStyle]),set:(o,k,v)=>{o[k]=v;return true;}});
  const canvas={commands,getContext:()=>mode==='null'?null:ctx};canvases.push(canvas);return canvas;}};
 const context=vm.createContext({THREE,HomeLayout:G,document});vm.runInContext(body+'\nglobalThis.make=floorMaterial;',context);
 return{canvases,make:decor=>context.make({name:'Synthetic Room',decor})};
}
test('timber board tones remain close to chosen base and use nonrepeating stagger positions within tile',()=>{
 const f=fixture(),m=f.make({floor:'oak',floorColor:'#8899aa'}),commands=f.canvases[0].commands;
 const boards=commands.filter(c=>c[0]==='fillRect'&&c[3]===256&&c[4]===32);
 assert.equal(boards.length,8);
 for(const c of boards){const color=c[5];for(let i=0;i<3;i++)assert.ok(Math.abs(parseInt(color.slice(1+i*2,3+i*2),16)-[136,153,170][i])<=2,'large board-wide color bands should not dominate the grain');}
 const joints=commands.filter(c=>c[0]==='fillRect'&&c[3]===.22&&c[4]===32);
 assert.equal(new Set(joints.map(c=>c[1])).size,8);assert.ok(commands.filter(c=>c[0]==='bezierCurveTo').length>100);m.dispose();
});
test('satin relief maps are bounded linear data aligned to metre-scale albedo and release once',()=>{
 for(const floor of ['oak','walnut','stone','tile']){
  const f=fixture(),decor={floor,floorColor:'#9aafc1'},before=JSON.stringify(decor),m=f.make(decor),maps=[m.map,m.roughnessMap,m.bumpMap];
  assert.equal(f.canvases.length,1);assert.equal(maps[0].colorSpace,THREE.SRGBColorSpace);
  for(const map of maps.slice(1)){
   assert.ok(map.isDataTexture);assert.equal(map.image.width,128);assert.equal(map.image.height,128);assert.equal(map.image.data.length,128*128*4);
   assert.equal(map.colorSpace,THREE.NoColorSpace);assert.deepEqual(map.repeat,m.map.repeat);assert.equal(map.flipY,m.map.flipY);assert.equal(map.wrapS,THREE.RepeatWrapping);
  }
  assert.ok(m.bumpScale>0&&m.bumpScale<=.001);let disposed=0;for(const map of maps)map.addEventListener('dispose',()=>disposed++);
  m.dispose();m.dispose();assert.equal(disposed,3);assert.equal(JSON.stringify(decor),before);
 }
});
test('floor generation is deterministic and materials do not share mutable maps',()=>{
 const f=fixture(),a=f.make({floor:'walnut'}),b=f.make({floor:'walnut'});
 assert.deepEqual(f.canvases[0].commands,f.canvases[1].commands);assert.deepEqual(a.bumpMap.image.data,b.bumpMap.image.data);assert.notEqual(a.bumpMap,b.bumpMap);
 a.dispose();assert.ok(b.map);b.dispose();
});
test('plain finish has no artificial relief or roughness pattern',()=>{
 const f=fixture(),m=f.make({floor:'plain',floorColor:'#abc123'});assert.equal(m.bumpMap,null);assert.equal(m.roughnessMap,null);assert.equal(f.canvases[0].commands.length,1);m.dispose();
});
test('denied canvas allocation keeps correct color and finish metadata without crashing',()=>{
 for(const mode of ['throw','null']){const m=fixture(mode).make({floor:'stone',floorColor:'#89abcd'});assert.equal(m.map,null);assert.equal(m.color.getHexString(),'89abcd');assert.equal(m.userData.floorSurface.finish,'stone');m.dispose();}
});
test('stone reflects softly while ceramic remains more diffuse and neither alters the requested tint',()=>{
 const f=fixture(),stone=f.make({floor:'stone',floorColor:'#8a97ab'}),tile=f.make({floor:'tile',floorColor:'#8a97ab'});
 assert.ok(stone.roughness<tile.roughness-.1);assert.ok(stone.envMapIntensity>tile.envMapIntensity);
 assert.notDeepEqual(stone.roughnessMap.image.data,tile.roughnessMap.image.data);
 assert.deepEqual(Array.from(stone.map.repeat.toArray()),[1/1.2,1/.6]);
 assert.deepEqual(Array.from(tile.map.repeat.toArray()),[1/.6,1/.6]);
 for(const canvas of f.canvases)assert.equal(canvas.commands[0][5],'#8a97ab');stone.dispose();tile.dispose();
});

test('stone calcite is dense pale fine branching while timber has open mountain rings and pale pores',()=>{
 const f=fixture(),base='#817b72',stone=f.make({floor:'stone',floorColor:base});
 const commands=f.canvases[0].commands,strokes=commands.filter(c=>c[0]==='stroke'),calcite=strokes.filter(c=>c.at(-1).length===9&&parseInt(c.at(-1).slice(1,3),16)>129);
 assert.ok(calcite.length>=100,'many fine pale threads replace sparse dark cracks');
 for(const floor of ['oak','walnut']){
  const m=f.make({floor,floorColor:base}),ops=f.canvases.at(-1).commands;
  assert.ok(ops.filter(c=>c[0]==='lineTo').length>2000,'nested mountain rings are sampled inside each board');
  assert.ok(ops.filter(c=>c[0]==='bezierCurveTo').length>250,'broken pale vessel fibres retain long board direction');m.dispose();
 }
 const again=f.make({floor:'stone',floorColor:base});assert.deepEqual(commands,f.canvases.at(-1).commands);stone.dispose();again.dispose();
});
