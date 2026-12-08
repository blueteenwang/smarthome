import test from 'node:test';
import assert from 'node:assert/strict';
import A from '../home-appearance-model.js';
import G from '../home-layout-model.js';
import {appearanceEditor} from '../home3d/furniture-library.mjs';
import {resolvedDeviceModel,deviceVisualKind,deviceModelDimensions,deviceHeightStep} from '../home3d/device-presentation.mjs';
const styles=['standard','bullet','dome','compact','c6wi'];
function layout(style){return G.validate({...G.empty(),rooms:[{id:'synthetic-room',name:'演示空间',spaceId:null,x:0,z:0,rotation:0,height:3,color:'#445566',points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none'}}],devices:[{entityId:'camera.synthetic_visual',roomId:'synthetic-room',x:.4,z:-.2,y:1.4,rotation:41.5,appearance:{type:'camera',style,color:'#dedbd5',axisScale:{x:1.2,y:.8,z:1}}}]});}
test('one camera type exposes five supported styles in the existing appearance editor',()=>{
 const row=A.catalog('device').find(r=>r.id==='camera');
 assert.deepEqual(row.styles.map(s=>s.id),styles);assert.match(row.styles[0].label,/C6/);
 const html=appearanceEditor('device',A.normalizeDevice({type:'camera'}));
 for(const style of styles)assert.ok(html.includes(`value="${style}"`));
 assert.match(html,/data-prop="appearance.style"/);assert.equal(A.catalog('device').filter(r=>r.id==='camera').length,1);
});
test('camera variants keep one rendering domain and never establish device capabilities',()=>{
 for(const style of styles){
  const source={type:'camera',style,color:'#dedbd5',axisScale:{x:1.2,y:.8,z:1}},before=JSON.stringify(source),normalized=A.normalizeDevice(source);
  assert.equal(A.deviceModel(normalized),'camera');assert.equal(JSON.stringify(source),before);
  assert.equal(resolvedDeviceModel({entity_id:'camera.synthetic'}, {appearance:normalized}),'camera');
  assert.equal(deviceVisualKind({entity_id:'sensor.synthetic'}, {appearance:normalized}).kind,'camera');
 }
 assert.deepEqual(A.normalizeDevice({model:'camera'}),{type:'camera',style:'standard',material:'default'});
 assert.throws(()=>A.normalizeDevice({type:'camera',style:'unknown'}));
 assert.throws(()=>A.normalizeDevice({type:'camera',style:'bullet',mount:'wall'}));
});
test('style changes and canonical or compatibility export preserve camera placement and visual selection',()=>{
 for(const style of styles){
  const initial=layout('standard'),before=JSON.stringify(initial),next=G.updateProperty(initial,{type:'device',id:'camera.synthetic_visual'},'appearance.style',style);
  assert.equal(JSON.stringify(initial),before);assert.equal(next.devices[0].appearance.style,style);
  for(const key of ['entityId','roomId','x','y','z','rotation'])assert.equal(next.devices[0][key],initial.devices[0][key]);
  assert.deepEqual(next.devices[0].appearance.axisScale,initial.devices[0].appearance.axisScale);
  assert.equal(next.devices[0].appearance.color,'#dedbd5');
  assert.deepEqual(G.validate(JSON.parse(JSON.stringify(next))),next);
  const legacy=G.exportLegacyAppearance(next);assert.equal(legacy.devices[0].appearance.model,'camera');
  assert.deepEqual(G.validate(legacy),next);assert.deepEqual(G.exportLegacyAppearance(G.validate(legacy)),legacy);
 }
});

test('camera style dimensions use measured metre bounds and preserve per-axis scaling and height guards',()=>{
 const expected={standard:[.1,.1,-.04825,.04825],bullet:[.072,.13183,-.08,.05],dome:[.116,.116,-.03014,.048],compact:[.069,.068,-.054,.0515],c6wi:[.09618,.09618,-.04585,.04585]};
 for(const [style,[width,depth,bottom,top]] of Object.entries(expected)){
  const p={entityId:'camera.synthetic',y:1.4,appearance:{type:'camera',style,axisScale:{x:2,y:.5,z:1.5}}},before=JSON.stringify(p),dims=deviceModelDimensions(p),base=deviceModelDimensions(p,{base:true});
  assert.equal(base.width,width);assert.equal(base.depth,depth);assert.equal(base.bottom,bottom);assert.equal(base.top,top);
  assert.equal(dims.width,width*2);assert.equal(dims.depth,depth*1.5);assert.equal(dims.height,(top-bottom)*.5);
  assert.equal(deviceHeightStep(p,{entity_id:p.entityId},{height:3},-5),-bottom*.5);
  assert.equal(deviceHeightStep(p,{entity_id:p.entityId},{height:3},5),3-top*.5);
  assert.equal(JSON.stringify(p),before);
 }
});
