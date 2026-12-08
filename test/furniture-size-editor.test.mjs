import test from 'node:test';
import assert from 'node:assert/strict';
import {bindFurnitureSize,furnitureSizeMarkup} from '../home3d/furniture-size-editor.mjs';
const state=()=>({shape:{width:1.8,depth:.8,height:.9},scale:1});
function fixture(){
 const width={dataset:{furnitureDimension:'width'},value:'1.80'},status={textContent:'',dataset:{}},slider={value:'1.2'},minus={dataset:{furnitureSizeStep:'-.1'}},plus={dataset:{furnitureSizeStep:'.1'}},applied=[];
 const body={querySelector:s=>s.includes('status')?status:slider,querySelectorAll:s=>s.includes('dimension')?[width]:[minus,plus]};
 const deps={body,getState:state,prepare:()=>true,apply:scale=>(applied.push(scale),true)};
 bindFurnitureSize(deps);return{width,status,slider,minus,plus,applied,deps};
}
test('visible dimensions and uniform slider offer explicit metre-based size editing',()=>{
 const html=furnitureSizeMarkup(state());for(const word of ['模型尺寸','宽（米）','深（米）','高（米）','家具整体大小','缩小 10 厘米','放大 10 厘米'])assert.ok(html.includes(word),word);
 assert.match(html,/value="1.80"/);assert.match(html,/data-furniture-dimension="height"/);
});
test('changing a metre dimension or ten-centimetre step applies one proportional scale',()=>{
 const f=fixture();f.width.value='2.4';f.width.onchange();assert.ok(Math.abs(f.applied[0]-4/3)<1e-10);
 f.plus.onclick();assert.ok(Math.abs(f.applied[1]-1.9/1.8)<1e-10);
 f.slider.value='1.2';f.slider.onchange();assert.equal(f.applied[2],1.2);
});
test('invalid sizes and rejected geometry preserve input and show local feedback without applying',()=>{
 const f=fixture();f.width.value='100';f.width.onchange();assert.equal(f.applied.length,0);assert.equal(f.width.value,'100');assert.equal(f.status.dataset.error,'true');
 f.width.value='2.4';f.deps.apply=()=>false;bindFurnitureSize(f.deps);f.width.value='2.5';f.width.onchange();assert.equal(f.width.value,'2.5');assert.match(f.status.textContent,/边界/);
 f.deps.prepare=()=>false;f.deps.getState=()=>assert.fail('invalid pending properties must stay protected');bindFurnitureSize(f.deps);f.plus.onclick();
});

test('Enter and blur apply edited dimensions once; composing and unchanged focus do not resize',()=>{
 const f=fixture();f.width.onblur();assert.equal(f.applied.length,0);
 f.width.value='2.2';let prevented=0;f.width.onkeydown({key:'Enter',isComposing:true,preventDefault(){prevented++},stopPropagation(){}});assert.equal(f.applied.length,0);
 f.width.onkeydown({key:'Enter',preventDefault(){prevented++},stopPropagation(){}});assert.equal(f.applied.length,1);assert.equal(prevented,1);f.width.onblur();assert.equal(f.applied.length,1);
 f.width.value='2.3';f.width.onblur();assert.equal(f.applied.length,2);
});

test('independent size editing changes only requested factor; lock restores proportional furniture changes',()=>{
 const f=fixture(),axes=[],lock={checked:false};const original=f.deps.body.querySelector;
 f.deps.body.querySelector=s=>s==='[data-size-lock]'?lock:original(s);
 f.deps.getState=()=>({...state(),axisScale:{x:1.5,y:.7,z:.8}});
 f.deps.applyAxes=value=>(axes.push(value),true);bindFurnitureSize(f.deps);
 f.width.value='2.4';f.width.onchange();assert.ok(Math.abs(axes[0].x-2)<1e-12);assert.equal(axes[0].y,.7);assert.equal(axes[0].z,.8);assert.equal(f.applied.length,0);
 lock.checked=true;f.width.value='2.7';f.width.onchange();assert.equal(f.applied.length,1);assert.equal(f.applied[0],1.5);
});
test('devices expose three independent dimensions without a furniture uniform scale; locked device keeps ratio',()=>{
 assert.ok(!furnitureSizeMarkup({...state(),device:true}).includes('data-furniture-scale'));
 const f=fixture(),axes=[],lock={checked:true};const original=f.deps.body.querySelector;
 f.deps.body.querySelector=s=>s==='[data-size-lock]'?lock:original(s);
 f.deps.getState=()=>({...state(),device:true});f.deps.applyAxes=value=>(axes.push(value),true);bindFurnitureSize(f.deps);
 f.width.value='3.6';f.width.onchange();assert.deepEqual(axes,[{x:2,y:2,z:2}]);assert.equal(f.applied.length,0);
});


test('continuous width/depth/height edits synchronize existing controls without replacing focus targets',()=>{
 const inputs=['width','depth','height'].map((dimension,index)=>({dataset:{furnitureDimension:dimension},value:[1.8,.8,.9][index].toFixed(2)}));
 const status={dataset:{}},slider={value:'1'},lock={checked:false};
 const body={querySelector:selector=>selector==='[data-size-lock]'?lock:selector.includes('status')?status:slider,
   querySelectorAll:selector=>selector==='[data-furniture-dimension]'?inputs:[]};
 let current={shape:{width:1.8,depth:.8,height:.9},scale:1,axisScale:{x:1,y:1,z:1}},commits=0;
 const identities=[...inputs];
 bindFurnitureSize({body,getState:()=>current,prepare:()=>true,apply:()=>assert.fail('unlocked edits must use independent axes'),applyAxes:axes=>{
   const old=current.axisScale;
   current={...current,shape:{width:current.shape.width*axes.x/old.x,depth:current.shape.depth*axes.z/old.z,height:current.shape.height*axes.y/old.y},axisScale:axes};commits++;return true;
 }});
 inputs[0].value='2.4';inputs[0].onchange();inputs[0].onblur();
 assert.equal(commits,1);assert.deepEqual(inputs.map(input=>input.value),['2.40','0.80','0.90']);
 inputs[1].value='1.1';inputs[1].onblur();
 inputs[2].value='1.25';inputs[2].onkeydown({key:'Enter',preventDefault(){},stopPropagation(){}});inputs[2].onblur();
 assert.equal(commits,3);assert.deepEqual(inputs.map(input=>input.value),['2.40','1.10','1.25']);
 inputs.forEach((input,index)=>assert.equal(input,identities[index],'success updates the original field instead of requesting a property rerender'));
 assert.equal(slider.value,'1');assert.equal(status.dataset.error,'false');
 assert.ok(Math.abs(Number(inputs[0].max)-18)<1e-8,'limits are based on the original geometry rather than compounding each edit');
});
