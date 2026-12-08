import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import Layout from '../home-layout-model.js';
import * as FurnitureLibrary from '../home3d/furniture-library.mjs';
const source=fs.readFileSync(new URL('../home3d/object-dialog.mjs',import.meta.url),'utf8');
function fixture() {
  const nodes=new Map(),swatches=[];let allocations=0,disposals=0;
  const section={hidden:true,innerHTML:'',querySelector(selector){if(!nodes.has(selector))nodes.set(selector,{});return nodes.get(selector);},querySelectorAll:()=>swatches};
  const panel={querySelector:()=>section};
  const Library=vm.runInNewContext(source.slice(source.indexOf('class ObjectLibrary {'))+'\nObjectLibrary',{
    G:Layout,FurnitureLibrary,libraryEsc:String,
    furnishingObject:()=>{allocations++;return {children:[{userData:{key:'preview',defaultColor:'#14324f'}}]};},
    disposeTree:()=>{disposals++;},
  });
  const library=new Library({});library.opened=true;library.panel=panel;library.armed={kind:'model',id:'sofa'};
  return {library,section,nodes,swatches,get allocations(){return allocations;},get disposals(){return disposals;}};
}
test('all validated furniture remain discoverable by category and useful Chinese aliases',()=>{
  const catalog=Layout.Appearance.catalog('furniture');
  assert.equal(FurnitureLibrary.furnitureGroups(catalog).reduce((sum,row)=>sum+row.count,0),catalog.length);
  for(const item of catalog)assert.ok(FurnitureLibrary.furnitureRows(catalog,{category:item.category,query:item.label}).includes(item));
  for(const [query,id] of [['餐椅','chair'],['床边','nightstand'],['餐边柜','sideboard'],['圆形','table'],['办公','desk'],['屏幕','tv']])assert.ok(FurnitureLibrary.furnitureRows(catalog,{query}).some(row=>row.id===id));
  assert.deepEqual(FurnitureLibrary.furnitureRows(catalog,{category:'卧室',query:'电视'}),[]);
  assert.deepEqual(FurnitureLibrary.furnitureRows(catalog,{query:'<img>'}),[]);
});
test('material palettes are bounded, named, valid and appropriate without inventing furniture models',()=>{
  for(const item of Layout.furnitureCatalog){const rows=FurnitureLibrary.furniturePalette(item.id);assert.equal(rows.length,6);assert.equal(new Set(rows.map(row=>row.color)).size,6);for(const row of rows){assert.match(row.color,/^#[0-9a-f]{6}$/);assert.ok(row.name);}}
  assert.notDeepEqual(FurnitureLibrary.furniturePalette('sofa'),FurnitureLibrary.furniturePalette('tv'));
  assert.notDeepEqual(FurnitureLibrary.furniturePalette('plant'),FurnitureLibrary.furniturePalette('tvstand'));
  assert.match(FurnitureLibrary.furnitureIconPath('round_table'),/ellipse/);
  assert.notEqual(FurnitureLibrary.furnitureIconPath('tvstand'),FurnitureLibrary.furnitureIconPath('coffee_table'));
  assert.equal(FurnitureLibrary.furnitureIconPath('unregistered-model'),null);
});
test('new furniture starts with renderer default without writing a color and preview materials are disposed once',()=>{
  const f=fixture();f.library.renderColors();f.library.renderColors();
  assert.equal(f.allocations,1);assert.equal(f.disposals,1);assert.equal(f.library.armed.color,undefined);
  assert.match(f.section.innerHTML,/value="#14324f"/);assert.match(f.section.innerHTML,/模型原色/);
});
test('palette and custom picker affect only the pending furniture; reset deletes override',()=>{
  const f=fixture(),swatch={dataset:{libraryColor:'#e8dfd1'}};f.swatches.push(swatch);f.library.renderColors();
  swatch.onclick();assert.equal(f.library.armed.color,'#e8dfd1');
  f.nodes.get('[data-library-custom-color]').onchange({target:{value:'#ABCDEF'}});assert.equal(f.library.armed.color,'#abcdef');
  f.nodes.get('[data-library-custom-color]').onchange({target:{value:'invalid'}});assert.equal(f.library.armed.color,'#abcdef');
  f.nodes.get('[data-library-original]').onclick();assert.equal(Object.hasOwn(f.library.armed,'color'),false);
  assert.equal(f.allocations,1);assert.equal(f.disposals,1);
});
test('late color events cannot resurrect cancelled selection or tint another selected object',()=>{
  const f=fixture();f.library.renderColors();const late=f.nodes.get('[data-library-custom-color]').onchange;
  f.library.armed={kind:'model',id:'bed'};late({target:{value:'#aabbcc'}});assert.equal(f.library.armed.color,undefined);
  f.library.armed=null;assert.doesNotThrow(()=>late({target:{value:'#aabbcc'}}));
  f.library.renderColors();assert.equal(f.section.hidden,true);
});

 test('real model defaults resolve for every supported type without a fabricated universal swatch',async()=>{
  const filename=path.resolve('home3d/objects.mjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-library-colors-'));
  const objectSource=fs.readFileSync(filename,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,before,spec,after)=>before+(spec.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+spec)).href:spec.startsWith('.')?pathToFileURL(path.resolve(path.dirname(filename),spec)).href:spec)+after);
  fs.writeFileSync(path.join(dir,'objects.mjs'),objectSource);
  const previous=globalThis.HomeLayout;globalThis.HomeLayout=Layout;
  try {
    const {furnishingObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
    const Library=vm.runInNewContext(source.slice(source.indexOf('class ObjectLibrary {'))+'\nObjectLibrary',{G:Layout,FurnitureLibrary,furnishingObject:room=>furnishingObject(JSON.parse(JSON.stringify(room))),disposeTree});
    const library=new Library({}),defaults=[];
    for(const item of Layout.furnitureCatalog){const color=library.defaultColor(item.id);assert.match(color,/^#[0-9a-f]{6}$/i,item.id);assert.equal(library.defaultColor(item.id),color);defaults.push(color);}
    assert.ok(new Set(defaults).size>5);
  }finally{globalThis.HomeLayout=previous;fs.rmSync(dir,{recursive:true,force:true});}
 });

test('two stone dining styles extend the existing catalogue without changing legacy model identities',()=>{
  const legacy=['sofa','armchair','coffee_table','tvstand','bed','single_bed','nightstand','wardrobe','table','round_table','chair','stool','bench','desk','bookcase','sideboard','shoe_cabinet','plant','rug','floor_lamp','fridge','tv','washer','ac'];
  assert.deepEqual(Layout.furnitureCatalog.map(item=>item.id).sort(),[...legacy,'ottoman','console','air_purifier','coffee_machine','marble_table','marble_round_table','stone_media_wall','stacked_washer_overhead','dryer','laundry_tower_cabinet','display_track_socket','hydroponic_vase_plant','marble_panel_base_table','wood_panel_base_table','bamboo_sleeping_mat'].sort());
  for(const id of legacy)assert.ok(Layout.furnitureCatalog.some(item=>item.id===id),id);
  const room={id:'synthetic-stone-room',name:'示例餐厅',spaceId:null,x:0,z:0,rotation:0,height:3,color:'#445566',points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],decor:{kind:'none',items:[]}};
  const layout=Layout.validate({...Layout.empty(),rooms:[room]}),before=JSON.stringify(layout);
  for(const model of ['marble_table','marble_round_table']){
    const next=Layout.setFurniture(layout,room.id+'::synthetic_table',{model,x:.4,z:-.3,rotation:37.5,scale:1,axisScale:{x:1.2,y:1,z:.8},color:'#eeece6'});
    const item=next.rooms[0].decor.items[0];assert.equal(Layout.furnitureModel(item),model);assert.equal(item.rotation,37.5);assert.deepEqual(item.axisScale,{x:1.2,y:1,z:.8});assert.equal(item.color,'#eeece6');
    assert.equal(Layout.furnitureModel(Layout.validate(JSON.parse(JSON.stringify(next))).rooms[0].decor.items[0]),model);
    const restored=Layout.setFurniture(next,room.id+'::synthetic_table',{color:null});assert.equal(Object.hasOwn(restored.rooms[0].decor.items[0],'color'),false);
  }
  assert.equal(JSON.stringify(layout),before);
});
test('stone dining choices share the proper table shapes and a dedicated six-color stone palette',()=>{
  for(const [model,shape] of [['marble_table','table'],['marble_round_table','round_table']]){
    assert.equal(FurnitureLibrary.furnitureIconPath(model),FurnitureLibrary.furnitureIconPath(shape));
    const palette=FurnitureLibrary.furniturePalette(model);assert.equal(palette.length,6);assert.equal(new Set(palette.map(item=>item.color)).size,6);assert.ok(palette.every(item=>/^#[0-9a-f]{6}$/.test(item.color)));
    assert.notDeepEqual(palette,FurnitureLibrary.furniturePalette(shape));
    assert.ok(FurnitureLibrary.furnitureRows(Layout.furnitureCatalog,{category:'餐厅',query:'石材'}).some(item=>item.id===model));
  }
  assert.deepEqual(FurnitureLibrary.furnitureRows(Layout.furnitureCatalog,{query:'石纹 圆形'}).map(item=>item.id),['marble_round_table']);
});
