import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {OwlnestScene} from '../home3d/owlnest-scene.mjs';
const source=fs.readFileSync(new URL('../home3d/objects.mjs',import.meta.url),'utf8');
const root=fileURLToPath(new URL('..',import.meta.url)),temp=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-room-finish-'));
const rewritten=source.replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,s,b)=>a+pathToFileURL(s.startsWith('/vendor/')?path.join(root,s.slice(1)):path.resolve(root,'home3d',s)).href+b);
fs.writeFileSync(path.join(temp,'objects.mjs'),rewritten);
const objects=await import(pathToFileURL(path.join(temp,'objects.mjs')));test.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
const floorSource=source.slice(source.indexOf('export function floorMaterial'),source.indexOf('export function furnishingObject')).replace('export function','function');
function fixture(){
  const canvases=[];
  const context=vm.createContext({THREE,HomeLayout:G,document:{createElement(){
    const records={fills:[],strokes:[],lines:[],curves:0},ctx={fillRect(){records.fills.push(this.fillStyle);},beginPath(){},moveTo(){},lineTo(x,y){records.lines.push([x,y]);},bezierCurveTo(){records.curves++;},stroke(){records.strokes.push({width:this.lineWidth,color:this.strokeStyle});}};
    const canvas={width:0,height:0,getContext:()=>ctx,records};canvases.push(canvas);return canvas;
  }}});
  vm.runInContext(floorSource+'\nglobalThis.makeFloor=floorMaterial;',context);
  return{make:(floor,name='演示空间')=>context.makeFloor({name,decor:typeof floor==='string'?{floor}:floor}),canvases};
}
test('metric floor patterns use large stone slabs, ceramic tiles and narrow timber planks',()=>{
  const f=fixture();
  for(const [finish,width,depth] of [['stone',1.2,.6],['tile',.6,.6],['oak',1.8,1.44],['walnut',1.8,1.44]]){
    const m=f.make(finish),meta=m.userData.floorSurface;
    assert.equal(meta.tileMeters[0],width);assert.equal(meta.tileMeters[1],depth);
    assert.equal(m.map.repeat.x,1/width);assert.equal(m.map.repeat.y,1/depth);
    if(finish==='stone'||finish==='tile'){
      assert.equal(meta.groutMeters,.002);
      const joints=f.canvases.at(-1).records.strokes.slice(-4);
      assert.ok(joints.every(joint=>joint.width<2),'2 mm grout remains fine on the 512 px tile texture');
      const mineral=f.canvases.at(-1).records.strokes.slice(0,-4);
      if(finish==='stone'){
        assert.ok(mineral.some(stroke=>stroke.width>=32),'very pale mineral clouds support the fine fractures');
        assert.ok(mineral.some(stroke=>parseInt(stroke.color.slice(-2),16)>=0x38),'fine mineral contrast remains visible');
        assert.equal(f.canvases.at(-1).records.curves,0,'stone has no periodic curved wave strokes');
        assert.ok(f.canvases.at(-1).records.lines.length>40,'short veins include irregular branches');
      }else assert.equal(mineral.length,0,'ceramic tile has no mineral or wave pattern');
    }else assert.equal(depth/8,.18);
    m.dispose();
  }
});
test('floor colors remain per-room sRGB bases with subtle dielectric reflections and owned texture disposal',()=>{
  const f=fixture();
  for(const finish of ['stone','tile','oak','walnut','plain']){
    const decor={floor:finish,floorColor:'#7c9cab'},before=JSON.stringify(decor),m=f.make(decor),canvas=f.canvases.at(-1);
    assert.equal(canvas.records.fills[0],'#7c9cab');assert.equal(m.color.getHexString(),'ffffff');
    assert.equal(m.map.colorSpace,THREE.SRGBColorSpace);assert.equal(m.map.wrapS,THREE.RepeatWrapping);
    assert.equal(m.metalness,0);
    const expected={stone:[.26,.62],tile:[.58,.24],oak:[.62,.28],walnut:[.62,.28],plain:[.9,.2]}[finish];
    assert.equal(m.roughness,expected[0],'polished stone and matte ceramic/timber retain distinct dielectric response');
    assert.equal(m.envMapIntensity,expected[1]);
    const resolution=['stone','tile'].includes(finish)?512:256;
    assert.equal(m.map.image.width,resolution);assert.equal(m.map.image.height,resolution);
    if(finish==='plain')assert.equal(canvas.records.strokes.length,0);
    const owned=[m.map,m.roughnessMap,m.bumpMap].filter(Boolean),releases=new Map(owned.map(texture=>[texture,0]));
    for(const texture of owned)texture.addEventListener('dispose',()=>releases.set(texture,releases.get(texture)+1));
    m.dispose();m.dispose();for(const count of releases.values())assert.equal(count,1);
    assert.equal(JSON.stringify(decor),before);
  }
  assert.equal(f.canvases.length,5,'one bounded albedo canvas per rebuild; relief maps use bounded linear data');
});
test('automatic wet-room finish and reconstruction base retain shared appearance defaults',()=>{
  const f=fixture(),decor={floor:'auto',reconstruction:{items:[]}},m=f.make(decor);
  // A neutral room remains timber; explicit stone reconstruction gets its
  // shared, lighter reference base without overriding custom picker colors.
  assert.equal(m.userData.floorSurface.finish,'oak');m.dispose();
  const automatic=f.make({floor:'auto'},'演示厨房');
  assert.equal(automatic.userData.floorSurface.finish,'stone');assert.equal(automatic.map.repeat.x,1/1.2);automatic.dispose();
  const stone=f.make({...decor,floor:'stone'});
  assert.equal(f.canvases.at(-1).records.fills[0],G.floorAppearance({decor:{...decor,floor:'stone'}}).color);
  assert.equal(stone.userData.floorSurface.finish,'stone');stone.dispose();
});
test('default architecture receives owned procedural floors and room-local metric UVs without moving geometry',()=>{
  const previousDocument=globalThis.document,previousLayout=globalThis.HomeLayout;
  globalThis.HomeLayout=G;
  globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>new Proxy({createLinearGradient:()=>({addColorStop(){}})},{get:(o,k)=>o[k]??(()=>{}),set:(o,k,v)=>{o[k]=v;return true;}})})};
  try{
    const room={id:'synthetic_finish',name:'演示空间',spaceId:null,x:8,z:-3,rotation:90,height:2.7,color:'#445566',points:[{x:0,z:0},{x:4,z:0},{x:4,z:2},{x:0,z:2}],openings:[],decor:{kind:'none',floor:'stone',floorColor:'#7c9cab'}};
    const layout=G.validate({...G.empty(),rooms:[room]}),before=JSON.stringify(layout);
    for(const floor of ['stone','plain']){
      const current=structuredClone(layout);current.rooms[0].decor.floor=floor;
      const view={world:new THREE.Group(),renderer:{},cutaway:false,presentation:true},adapter=new OwlnestScene(view,objects.disposeTree,{floorMaterialFactory:objects.floorMaterial});
      const prepared=adapter.prepare(current);assert.ok(prepared);assert.equal(adapter.status.engine,'owlnest');
      const group=new THREE.Group();group.position.set(room.x,0,room.z);group.rotation.y=-Math.PI/2;view.world.add(group);prepared.attach(new Map([[room.id,group]]));view.world.updateMatrixWorld(true);
      const mesh=group.children.find(n=>n.name.startsWith('room_')),box=new THREE.Box3().setFromObject(mesh);
      assert.ok(Math.abs(box.min.x-6)<1e-6&&Math.abs(box.max.x-8)<1e-6);assert.ok(Math.abs(box.min.z+3)<1e-6&&Math.abs(box.max.z-1)<1e-6);
      const positions=mesh.geometry.getAttribute('position'),uv=mesh.geometry.getAttribute('uv');
      const us=Array.from({length:uv.count},(_,i)=>uv.getX(i)),vs=Array.from({length:uv.count},(_,i)=>uv.getY(i));
      assert.ok(Math.abs(Math.max(...us)-Math.min(...us)-4)<1e-5);
      assert.ok(Math.abs(Math.max(...vs)-Math.min(...vs)-2)<1e-5);
      for(let i=0;i<positions.count;i++){
        const p=new THREE.Vector3().fromBufferAttribute(positions,i).applyMatrix4(mesh.matrixWorld),local=G.worldToLocal(room,{x:p.x,z:p.z});
        assert.ok(Math.abs(uv.getX(i)-local.x)<1e-5&&Math.abs(uv.getY(i)+local.z)<1e-5);
      }
      assert.equal(mesh.material.userData.floorSurface.finish,floor);assert.equal(mesh.material.color.getHexString(),'ffffff');assert.equal(mesh.material.map.image.width,floor==='stone'?512:256);assert.equal(mesh.material.map.colorSpace,THREE.SRGBColorSpace);
      assert.equal(mesh.material.vertexColors,false);assert.equal(mesh.material.side,THREE.FrontSide);assert.equal(mesh.material.depthWrite,true);
      if(floor==='stone'){assert.equal(mesh.material.map.repeat.x,1/1.2);assert.equal(mesh.material.map.repeat.y,1/.6);}
      let disposed=0;mesh.material.map.addEventListener('dispose',()=>disposed++);objects.disposeTree(view.world);assert.ok(disposed>=1);adapter.dispose();
    }
    const fallback=new OwlnestScene({world:new THREE.Group(),renderer:{},cutaway:false,presentation:true},objects.disposeTree,{floorMaterialFactory(){throw Error('synthetic texture unavailable');}});
    const preparedFallback=fallback.prepare(layout);assert.ok(preparedFallback);assert.equal(fallback.status.engine,'owlnest');
    const fallbackGroup=new THREE.Group();fallback.view.world.add(fallbackGroup);preparedFallback.attach(new Map([[room.id,fallbackGroup]]));objects.disposeTree(fallback.view.world);fallback.dispose();
    assert.equal(JSON.stringify(layout),before);
  }finally{globalThis.document=previousDocument;globalThis.HomeLayout=previousLayout;}
});
