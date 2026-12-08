import {assertCanonicalFurnitureCatalog} from './helpers/furniture-catalog-contract.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import A from '../home-appearance-model.js';
import G from '../home-layout-model.js';
import {appearanceEditor,furnitureRows,furniturePalette} from '../home3d/furniture-library.mjs';
const variants=[['washer','stacked','stacked_washer'],['sideboard','laundry','laundry_cabinet']];
function fixture(){return G.validate({...G.empty(),rooms:[{id:'synthetic_balcony',name:'演示阳台',spaceId:null,x:0,z:0,rotation:0,height:3,points:[{x:0,z:0},{x:6,z:0},{x:6,z:4},{x:0,z:4}],openings:[],decor:{kind:'none',items:[]}}],devices:[{entityId:'cover.synthetic_airer',roomId:'synthetic_balcony',x:3,z:2,y:2.4,rotation:17}]});}
test('balcony furnishings remain variants of existing catalogue cards with validated aliases',()=>{
 const rows=A.catalog('furniture');assertCanonicalFurnitureCatalog(assert,rows);assert.ok(rows.some(row=>row.id==='dryer'));
 for(const [type,style,model] of variants){
  const appearance={type,style,material:'default'};
  assert.deepEqual(A.normalizeFurniture({model}),appearance);
  assert.equal(A.furnitureModel({appearance}),model);
  assert.deepEqual(A.normalizeFurniture({appearance,model}),appearance);
  assert.ok(!rows.some(row=>row.id===model));assert.ok(!G.furnitureCatalog.some(row=>row.id===model));
  assert.match(appearanceEditor('furniture',appearance),new RegExp(`value="${style}" selected`));
  assert.throws(()=>A.normalizeFurniture({model:type,appearance}),/冲突/);
  assert.throws(()=>A.normalizeFurniture({appearance:{...appearance,material:'marble'}}));
 }
 assert.equal(furnitureRows(rows,{query:'洗烘 叠放'})[0].id,'washer');
 assert.equal(furnitureRows(rows,{query:'洗衣柜'})[0].id,'sideboard');
 assert.deepEqual(furniturePalette('stacked_washer'),furniturePalette('washer'));
});
test('balcony furniture aliases round trip without changing colors, placement or dimensions',()=>{
 for(const [type,style,model] of variants){
  const source=fixture();source.rooms[0].decor.items=[{id:'synthetic_unit',model,x:1,z:2,rotation:-27,scale:1.2,axisScale:{x:1.1,y:.9,z:1.3},color:'#aabbcc'}];
  const before=JSON.stringify(source),validated=G.validate(source),item=validated.rooms[0].decor.items[0];
  assert.deepEqual(item.appearance,{type,style,material:'default'});
  assert.deepEqual({...item,model:undefined,appearance:undefined,hidden:undefined},{...source.rooms[0].decor.items[0],model:undefined,appearance:undefined,hidden:undefined});
  assert.deepEqual(G.validate(G.exportLegacyAppearance(validated)),validated);
  assert.deepEqual(G.validate(JSON.parse(JSON.stringify(validated))),validated);
  const standard=G.updateProperty(validated,{type:'furniture',id:'synthetic_balcony::synthetic_unit'},'appearance.style','standard');
  assert.deepEqual({...standard.rooms[0].decor.items[0],appearance:item.appearance},item);
  assert.deepEqual(standard.devices,validated.devices);assert.equal(JSON.stringify(source),before);
 }
});
test('airer has a dedicated visual type and preserves entity identity and all placement fields',()=>{
 const appearance={type:'airer',style:'standard',material:'default',color:'#ddeeff',axisScale:{x:1.2,y:.8,z:1.1}};
 assert.deepEqual(A.normalizeDevice({model:'drying_rack',color:appearance.color,axisScale:appearance.axisScale}),appearance);
 assert.equal(A.deviceModel(appearance),'drying_rack');
 assert.ok(!A.catalog('device').some(row=>row.id==='drying_rack'));
 assert.match(appearanceEditor('device',appearance),/value="airer" selected/);
 const source=fixture();source.devices[0].appearance=appearance;const validated=G.validate(source);
 assert.deepEqual(validated.devices[0],source.devices[0]);
 assert.deepEqual(G.validate(G.exportLegacyAppearance(validated)),validated);
 const changed=G.updateProperty(validated,{type:'device',id:'cover.synthetic_airer'},'appearance.style','standard');
 assert.deepEqual({...changed.devices[0],appearance},validated.devices[0]);
 assert.throws(()=>A.normalizeDevice({type:'washer',style:'airer'}));
});
test('fixed glazing retains window corner margins and overlaps while spanning wider balcony edges',()=>{
 for(const type of ['window','glazing']){
  const source=fixture();source.rooms[0].openings=[{type,wall:0,offset:.5,width:4},{type,wall:1,offset:.5,width:3.6}];
  const validated=G.validate(source);assert.deepEqual(validated.rooms[0].openings,source.rooms[0].openings);
  assert.deepEqual(G.validate(G.exportLegacyAppearance(validated)),validated);
  for(const opening of [{type,wall:0,offset:.5,width:type==='glazing'?5.9:4.1},{type,wall:0,offset:.05,width:.6},{type,wall:1,offset:.5,width:4}]){
   const invalid=fixture();invalid.rooms[0].openings=[opening];assert.throws(()=>G.validate(invalid));
  }
  if(type==='glazing'){const wide=fixture();wide.rooms[0].openings=[{type,wall:0,offset:.5,width:5.7}];assert.equal(G.validate(wide).rooms[0].openings[0].width,5.7);}
  const overlap=fixture();overlap.rooms[0].openings=[{type,wall:0,offset:.5,width:2},{type:'door',wall:0,offset:.6,width:1}];assert.throws(()=>G.validate(overlap),/重叠/);
 }
});
