import test from 'node:test';
import assert from 'node:assert/strict';
import {surfacePixels} from '../home3d/surface-materials.mjs';

function stats(data) {
  let min=255,max=0,sum=0,count=0;
  for(let i=0;i<data.length;i+=4){min=Math.min(min,data[i]);max=Math.max(max,data[i]);sum+=data[i];count++;assert.equal(data[i+3],255);}
  return {min,max,mean:sum/count};
}
test('finish modulation remains quiet while roughness and relief carry distinct detail',()=>{
  for(const surface of ['wood','stone','fabric']){
    const p=surfacePixels(surface),color=stats(p.color),rough=stats(p.roughness),height=stats(p.bump);
    assert.ok(color.min>=220,`${surface} should not introduce black painted grain`);
    assert.ok(color.max-color.min<=32,`${surface} albedo contrast`);
    assert.ok(color.mean>=239,`${surface} preserves the chosen material tint`);
    assert.ok(rough.max-rough.min>=12,`${surface} varied reflection`);
    assert.ok(height.max-height.min>=9,`${surface} relief`);
    assert.notDeepEqual(p.color,p.roughness);
  }
});
test('returned CPU pixels cannot contaminate future materials',()=>{
  const first=surfacePixels('wood'),expected=first.color[0];first.color.fill(0);
  const next=surfacePixels('wood');assert.equal(next.color[0],expected);assert.notEqual(first.color,next.color);
});

test('missing canvas support retains editable user color without partial textures',async()=>{
  const THREE=await import('../vendor/three/three.module.min.js');
  const {createSurfaceMaterial}=await import('../home3d/surface-materials.mjs');
  const previous=globalThis.document;globalThis.document={createElement:()=>({getContext:()=>null})};
  try{const m=createSurfaceMaterial(THREE,{surface:'stone',color:'#abc123'});assert.equal(m.color.getHexString(),'abc123');assert.equal(m.map,null);assert.equal(m.roughnessMap,null);assert.equal(m.bumpMap,null);m.dispose();}
  finally{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}
});
