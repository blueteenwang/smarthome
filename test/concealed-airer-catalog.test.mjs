import test from 'node:test';
import assert from 'node:assert/strict';
import A from '../home-appearance-model.js';
import G from '../home-layout-model.js';
import DeviceModel from '../device-model.js';
import {appearanceEditor} from '../home3d/furniture-library.mjs';

test('surface and concealed airers share a dedicated airer catalogue and preserve legacy aliases',()=>{
 const airer=A.catalog('device').find(row=>row.id==='airer'),cover=A.catalog('device').find(row=>row.id==='cover');
 assert.equal(airer.label,'晾衣架');
 assert.equal(airer.styles.find(row=>row.id==='standard').label,'明装');
 assert.equal(airer.styles.find(row=>row.id==='concealed').label,'隐形');
 assert.ok(cover.styles.every(row=>!row.id.startsWith('airer')));
 for(const [style,model] of [['standard','drying_rack'],['concealed','concealed_drying_rack']]){
  const appearance={type:'airer',style,material:'default'};
  assert.deepEqual(A.normalizeDevice({model}),appearance);assert.equal(A.deviceModel(appearance),model);
  assert.ok(!A.catalog('device').some(row=>row.id===model));
  assert.match(appearanceEditor('device',appearance),new RegExp(`value="${style}" selected`));
 }
 assert.throws(()=>A.normalizeDevice({model:'drying_rack',type:'cover',style:'airer_concealed'}),/冲突/);
 assert.throws(()=>A.normalizeDevice({type:'washer',style:'airer_concealed'}));
});

test('changing the airer installation style preserves placements, colors, axis dimensions and actual HA controls',()=>{
 const original={type:'airer',style:'standard',material:'default',color:'#acbdce',axisScale:{x:1.2,y:.9,z:1.1}},appearance=A.updateDevice(original,'style','concealed');
 assert.deepEqual(appearance,{...original,style:'concealed'});
 const source=G.validate({...G.empty(),rooms:[{id:'synthetic_balcony',name:'演示阳台',spaceId:null,x:0,z:0,rotation:0,height:3,points:[{x:0,z:0},{x:6,z:0},{x:6,z:4},{x:0,z:4}],openings:[]}],devices:[{entityId:'cover.synthetic_concealed',roomId:'synthetic_balcony',x:3,z:2,y:2.6,rotation:17,appearance:original}]});
 const changed=G.updateProperty(source,{type:'device',id:'cover.synthetic_concealed'},'appearance.style','concealed');
 assert.deepEqual(changed.devices[0],{...source.devices[0],appearance});
 assert.deepEqual(G.validate(G.exportLegacyAppearance(changed)),changed);
 assert.deepEqual(G.validate(JSON.parse(JSON.stringify(changed))),changed);
 for(const entity of [{entity_id:'cover.synthetic_concealed',state:'open',attributes:{supported_features:15}},{entity_id:'switch.synthetic_concealed',state:'off',attributes:{}}])assert.deepEqual(DeviceModel.panelControls({...entity,appearance}),DeviceModel.panelControls(entity));
});


test('previous cover airer schemas migrate without losing finishes, axis sizes, identity or placement',()=>{
 for(const [previousStyle,style,model] of [['airer','standard','drying_rack'],['airer_concealed','concealed','concealed_drying_rack']]){
  const old={type:'cover',style:previousStyle,material:'default',color:'#bbccee',axisScale:{x:1.1,y:.8,z:1.3}},before=JSON.stringify(old),expected={...old,type:'airer',style};
  assert.deepEqual(A.normalizeDevice(old),expected);assert.deepEqual(A.normalizeDevice({...old,model}),expected);assert.equal(A.deviceModel(old),model);
  assert.deepEqual(A.updateDevice(old,'color','#ddeeff'),{...expected,color:'#ddeeff'});assert.deepEqual(A.updateDevice(old,'style',previousStyle),expected);assert.deepEqual(A.updateDevice(expected,'style',previousStyle),expected);assert.equal(JSON.stringify(old),before);
  const layout={...G.empty(),rooms:[{id:'synthetic_balcony',name:'演示阳台',spaceId:null,x:0,z:0,rotation:0,height:3,points:[{x:0,z:0},{x:6,z:0},{x:6,z:4},{x:0,z:4}]}],devices:[{entityId:'switch.synthetic_migrated',roomId:'synthetic_balcony',x:3,z:2,y:2.6,rotation:17,appearance:old}]};
  const normalized=G.validate(layout);assert.deepEqual(normalized.devices[0],{...layout.devices[0],appearance:expected});assert.deepEqual(G.validate(G.exportLegacyAppearance(normalized)),normalized);
 }
});
