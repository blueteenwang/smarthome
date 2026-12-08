const {assertCanonicalFurnitureCatalog}=require('./helpers/furniture-catalog-contract');
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const A=require('../home-appearance-model');
const G=require('../home-layout-model');
const {createHomeLayoutStore}=require('../lib/services/home-layout-store');
const variants=[['chaise_left','左贵妃位','chaise_sofa_left'],['chaise_right','右贵妃位','chaise_sofa_right'],
  ['angled_left','左斜转角（带边几）','angled_sofa_left'],['angled_right','右斜转角（带边几）','angled_sofa_right']];
function fixture(){
  return G.validate({...G.empty(),rooms:[{id:'synthetic_room',name:'演示客厅',spaceId:null,x:0,z:0,rotation:0,height:3,
    points:[{x:-5,z:-5},{x:5,z:-5},{x:5,z:5},{x:-5,z:5}],openings:[],decor:{kind:'none',items:[]}}],
    devices:[{entityId:'sensor.synthetic_display',roomId:'synthetic_room',x:1,z:1,y:1,rotation:12}]});
}
test('chaise and angled choices belong to the existing sofa type and resolve to distinct renderers',()=>{
  const catalog=A.catalog('furniture'),sofa=catalog.find(row=>row.id==='sofa');
  assertCanonicalFurnitureCatalog(assert,catalog);assert.ok(catalog.some(row=>row.id==='dryer'));assert.ok(catalog.some(row=>row.id==='dryer'));
  assert.deepEqual(sofa.styles.map(row=>row.id),['standard','armchair','chaise_left','chaise_right','angled_left','angled_right','lounge']);
  assert.deepEqual(sofa.materials.map(row=>row.id),['fabric','fabric_wood','fabric_marble']);
  for(const [style,label,model] of variants){
    assert.equal(sofa.styles.find(row=>row.id===style).label,label);
    assert.equal(catalog.some(row=>row.id===model),false);
    assert.equal(G.furnitureCatalog.some(row=>row.id===model),false);
    const appearance={type:'sofa',style,material:'fabric'};
    assert.deepEqual(A.normalizeFurniture({model}),appearance);
    assert.equal(A.furnitureModel({appearance}),model);
    assert.deepEqual(A.normalizeFurniture({model,appearance}),appearance);
  }
  assert.throws(()=>A.normalizeFurniture({model:'sofa',appearance:{type:'sofa',style:'chaise_left'}}),/冲突/);
  assert.throws(()=>A.normalizeFurniture({model:'chaise_sofa_left',appearance:{type:'sofa',style:'angled_left'}}),/冲突/);
  assert.throws(()=>A.normalizeFurniture({appearance:{type:'sofa',style:'chaise_middle'}}));
});
test('generic style editor, search and upholstery palettes support chaise and angled choices',async()=>{
  const F=await import('../home3d/furniture-library.mjs');
  for(const [style,label,model] of variants){
    const appearance={type:'sofa',style,material:'fabric'},html=F.appearanceEditor('furniture',appearance);
    assert.ok(html.includes(`<option value="${style}" selected>${label}</option>`));
    assert.ok(F.furnitureRows(A.catalog('furniture'),{query:label}).some(row=>row.id==='sofa'));
    assert.equal(F.furnitureMesh(appearance),model);
    assert.deepEqual(F.furniturePalette(appearance),F.furniturePalette('sofa'));
    assert.deepEqual(F.furniturePalette(model),F.furniturePalette('sofa'));
  }
  assert.ok(F.furnitureRows(A.catalog('furniture'),{query:'L形 组合'}).some(row=>row.id==='sofa'));
  assert.ok(F.furnitureRows(A.catalog('furniture'),{query:'斜转角 边几'}).some(row=>row.id==='sofa'));
});
test('changing sofa style preserves all existing furniture and placement edits',()=>{
  const source=fixture();
  source.rooms[0].decor.items=G.furnitureCatalog.map((row,index)=>({id:'synthetic_'+index,model:row.id,
    x:.25,z:-.4,rotation:37.25,scale:.9,axisScale:{x:1.2,y:.85,z:1.1},color:'#aabbcc',name:'演示家具 '+index}));
  const before=JSON.stringify(source),initial=G.validate(source),selection={type:'furniture',id:'synthetic_room::synthetic_0'};
  for(const [style,,model] of variants){
    const edited=G.updateProperty(initial,selection,'appearance.style',style),item=edited.rooms[0].decor.items[0];
    assert.deepEqual({...item,appearance:initial.rooms[0].decor.items[0].appearance},initial.rooms[0].decor.items[0]);
    assert.deepEqual(edited.rooms[0].decor.items.slice(1),initial.rooms[0].decor.items.slice(1));
    assert.deepEqual(edited.devices,initial.devices);
    assert.equal(G.furnitureModel(item),model);
    assert.deepEqual(G.validate(JSON.parse(JSON.stringify(edited))),edited);
    assert.deepEqual(G.validate(G.exportLegacyAppearance(edited)),edited);
  }
  assert.equal(JSON.stringify(source),before);
  for(const [index,row] of G.furnitureCatalog.entries())assert.equal(G.furnitureModel(initial.rooms[0].decor.items[index]),row.id);
});
test('chaise and angled styles persist through layout storage and retain exact color and axis sizes',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-chaise-store-'));
  try{
    const store=createHomeLayoutStore({dataDir:dir});store.load();
    let layout={...fixture(),revision:store.get().revision};
    for(const [index,[style]] of variants.entries())layout=G.setFurniture(layout,'synthetic_room::synthetic_chaise_'+index,
      {appearance:{type:'sofa',style,material:'fabric'},x:index,z:-.5,rotation:37.25,scale:.9,color:'#e8dfd1',axisScale:{x:1.2,y:.9,z:.8}});
    const saved=store.save(layout,layout.revision),restarted=createHomeLayoutStore({dataDir:dir});
    restarted.load();assert.deepEqual(restarted.get(),saved);
    for(const [index,[style,,model]] of variants.entries()){
      const item=restarted.get().rooms[0].decor.items[index];
      assert.equal(item.appearance.style,style);assert.equal(G.furnitureModel(item),model);
      assert.equal(item.color,'#e8dfd1');assert.deepEqual(item.axisScale,{x:1.2,y:.9,z:.8});
      assert.equal(Object.hasOwn(item,'model'),false);
    }
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('chaise and angled styles do not extend the device appearance or control domain',()=>{
  assert.equal(A.catalog('device').some(row=>row.styles.some(style=>/^(chaise|angled)_/.test(style.id))),false);
  for(const [style] of variants)assert.throws(()=>A.normalizeDevice({type:'media_player',style}));
});
test('angled sofas offer wood and marble end tables without exposing unsupported finishes on other styles',async()=>{
  const F=await import('../home3d/furniture-library.mjs');
  for(const style of ['angled_left','angled_right'])for(const material of ['fabric','fabric_wood','fabric_marble']){
    const appearance={type:'sofa',style,material},html=F.appearanceEditor('furniture',appearance);
    assert.match(html,/边几材质/);assert.match(html,/>木质<\/option>/);assert.match(html,/>大理石<\/option>/);
    assert.ok(html.includes(`value="${material==='fabric'?'fabric_marble':material}" selected`));
    const finishSelect=html.match(/aria-label="边几材质">(.*?)<\/select>/)[1];
    assert.equal((finishSelect.match(/<option /g)||[]).length,2);
    assert.equal(appearance.material,material);
    assert.equal(A.furnitureModel({appearance}),`angled_sofa_${style.slice(7)}${material==='fabric_wood'?'_wood':''}`);
    assert.deepEqual(F.furniturePalette(appearance),F.furniturePalette('sofa'));
  }
  for(const style of ['standard','armchair','chaise_left','chaise_right']){
    const html=F.appearanceEditor('furniture',{type:'sofa',style,material:'fabric'});
    assert.doesNotMatch(html,/fabric_wood|fabric_marble|边几材质/);
    for(const material of ['fabric_wood','fabric_marble'])assert.throws(()=>A.normalizeFurniture({appearance:{type:'sofa',style,material}}));
  }
});
test('explicit sofa style changes reset incompatible finishes while retaining layout facts and sibling furniture',()=>{
  const id='synthetic_room::synthetic_sofa';
  let layout=G.setFurniture(fixture(),id,{appearance:{type:'sofa',style:'angled_left',material:'fabric_wood'},
    x:.5,z:-.5,rotation:37.25,scale:.9,color:'#e8dfd1',axisScale:{x:1.2,y:.9,z:.8}});
  layout=G.setFurniture(layout,'synthetic_room::synthetic_chair',{model:'chair',x:2,z:1,color:'#abcdef'});
  const initial=structuredClone(layout),selection={type:'furniture',id};
  layout=G.updateProperty(layout,selection,'appearance.style','angled_right');
  assert.equal(layout.rooms[0].decor.items[0].appearance.material,'fabric_wood');
  for(const style of ['standard','armchair','chaise_left','chaise_right']){
    const next=G.updateProperty(layout,selection,'appearance.style',style);
    assert.deepEqual(next.rooms[0].decor.items[0].appearance,{type:'sofa',style,material:'fabric'});
    assert.deepEqual({...next.rooms[0].decor.items[0],appearance:initial.rooms[0].decor.items[0].appearance},initial.rooms[0].decor.items[0]);
    assert.deepEqual(next.rooms[0].decor.items[1],initial.rooms[0].decor.items[1]);
    assert.deepEqual(next.devices,initial.devices);
  }
  assert.deepEqual(A.updateFurniture(initial.rooms[0].decor.items[0].appearance,'type','table'),{type:'table',style:'standard',material:'wood'});
  assert.deepEqual(G.validate(initial),initial);
});
test('wood, explicit marble and default finishes survive storage and reversible legacy export without altering old sofas',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-sofa-finishes-'));
  try{
    const store=createHomeLayoutStore({dataDir:dir});store.load();
    let layout={...fixture(),revision:store.get().revision},index=0;
    layout=G.setFurniture(layout,'synthetic_room::synthetic_old',{model:'sofa',x:-1,z:-1,color:'#abcdef',rotation:15.5,axisScale:{x:1.1,y:.8,z:1.3}});
    const original=structuredClone(layout.rooms[0].decor.items[0]);
    for(const style of ['angled_left','angled_right'])for(const material of ['fabric','fabric_wood','fabric_marble']){
      layout=G.setFurniture(layout,'synthetic_room::synthetic_finish_'+index++,{appearance:{type:'sofa',style,material},x:1,z:1,color:'#f2f2ee',rotation:12.25,axisScale:{x:1.2,y:.9,z:.8}});
    }
    const saved=store.save(layout,layout.revision),restarted=createHomeLayoutStore({dataDir:dir});restarted.load();
    assert.deepEqual(restarted.get(),saved);assert.deepEqual(saved.rooms[0].decor.items[0],original);
    assert.deepEqual(G.validate(G.exportLegacyAppearance(saved)),saved);
    for(const item of saved.rooms[0].decor.items.slice(1)){
      assert.equal(item.color,'#f2f2ee');assert.equal(item.rotation,12.25);assert.deepEqual(item.axisScale,{x:1.2,y:.9,z:.8});
    }
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
