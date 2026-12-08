import test from 'node:test';
import assert from 'node:assert/strict';
import Appearance from '../home-appearance-model.js';
import G from '../home-layout-model.js';
import DeviceModel from '../device-model.js';
import {lightEditorSettings,roomLighting} from '../home3d/lighting.mjs';
import {resolvedDeviceModel,deviceVisualKind,deviceModelDimensions} from '../home3d/device-presentation.mjs';

const variants=[
  ['wall','wall_light','wall'],['desk','desk_lamp','desk'],['desk_bar','desk_bar_lamp','desk'],['desk_1s','desk_1s_lamp','desk'],
  ['linear','linear_pendant','pendant'],['panel','panel_light','ceiling'],
  ['chandelier','chandelier','pendant'],['spot','spotlight','downlight'],
  ['ring','ring_pendant','pendant'],['oval','oval_pendant','pendant'],
  ['globe','globe_pendant','pendant'],['dome','dome_pendant','pendant'],['flush_disc','flush_disc_light','ceiling'],
  ['corner_strip','corner_strip_light','strip'],['paired_pendant','paired_pendant_light','pendant'],['paired_flat','paired_flat_pendant_light','pendant'],['twin_recessed','twin_recessed_light','downlight'],['recessed_row','recessed_light_row','downlight'],
];
const lamp=(domain='light',state='on')=>({entity_id:domain+'.synthetic_lamp',state,available:true,stateObservation:{status:'fresh'},attributes:{friendly_name:'Synthetic lamp'}});
function layout(domain='light',style='standard'){
  return G.validate({...G.empty(),rooms:[{id:'synthetic-room',name:'Synthetic room',spaceId:'synthetic-area',x:0,z:0,rotation:0,height:3,
    points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[]}}],
    devices:[{entityId:domain+'.synthetic_lamp',name:'Synthetic lamp',roomId:'synthetic-room',x:.2,z:-.4,y:1.1,rotation:37.5,featured:true,inferredPosition:true,
      appearance:{type:'light',style,material:'default',color:'#426b8a',axisScale:{x:1.2,y:.8,z:1.4}}}]});
}

test('additional lamp styles are unique, editable and survive canonical save/reload without altering calibrated placement',()=>{
  const styles=Appearance.catalog('device').find(row=>row.id==='light').styles;
  assert.equal(new Set(styles.map(row=>row.id)).size,styles.length);
  assert.equal(styles.length,23);
  const initial=layout(),before=JSON.stringify(initial);
  for(const [style,mesh] of variants){
    assert.ok(styles.some(row=>row.id===style&&row.label.length>0),style);
    const next=G.updateProperty(initial,{type:'device',id:'light.synthetic_lamp'},'appearance.style',style),placement=next.devices[0];
    assert.equal(G.deviceAppearanceModel(placement.appearance),mesh);
    assert.equal('model' in placement.appearance,false);
    for(const key of ['entityId','name','roomId','x','z','y','rotation','featured','inferredPosition'])assert.deepEqual(placement[key],initial.devices[0][key]);
    assert.deepEqual(placement.appearance.color,initial.devices[0].appearance.color);
    assert.deepEqual(placement.appearance.axisScale,initial.devices[0].appearance.axisScale);
    assert.deepEqual(G.validate(JSON.parse(JSON.stringify(next))),next);
    if(style==='ring'||style==='oval')assert.deepEqual(G.validate(G.exportLegacyAppearance(next)),next);
  }
  assert.equal(JSON.stringify(initial),before);
});

test('existing lamp styles keep their stored semantics, resolver and legacy roundtrip',()=>{
  for(const [mesh,style] of [['light','standard'],['ceiling_light','ceiling'],['downlight','downlight'],['strip_light','strip'],['floor_lamp','floor']]){
    const appearance=Appearance.normalizeDevice({model:mesh,color:'#426b8a',axisScale:{x:1.2,y:.8,z:1.4}});
    assert.equal(appearance.style,style);assert.equal(Appearance.deviceModel(appearance),mesh);
    const value=layout('light',style),before=JSON.stringify(value),old=G.exportLegacyAppearance(value);
    assert.equal(old.devices[0].appearance.model,mesh);
    assert.deepEqual(G.validate(old),value);assert.equal(JSON.stringify(value),before);
  }
});

test('lamp visuals use their matching light profile while preserving explicit range, direction and intensity overrides',()=>{
  const entity=lamp();
  for(const [style,mesh,profile] of variants){
    const placement=layout('light',style).devices[0],auto=lightEditorSettings(entity,placement);
    assert.equal(auto.resolvedType,profile,style);
    assert.equal(resolvedDeviceModel(entity,placement),mesh);
    assert.equal(deviceVisualKind(entity,placement).kind,'light');
    const dimensions=deviceModelDimensions(placement,{entity});
    for(const key of ['width','depth','height'])assert.ok(Number.isFinite(dimensions[key])&&dimensions[key]>0,style+':'+key);
    const explicit=lightEditorSettings(entity,{...placement,lighting:{type:'night',range:1.7,intensity:.4,direction:70,tilt:20}});
    assert.equal(explicit.resolvedType,'night');assert.equal(explicit.range,1.7);assert.equal(explicit.intensity,.4);assert.equal(explicit.direction,70);assert.equal(explicit.tilt,20);
  }
});

test('lamp appearances preserve native capabilities and only explicitly mapped lighting switches participate as binary circuits',()=>{
  for(const domain of ['sensor','switch','light']){
    const entity=lamp(domain),before=JSON.stringify(entity),controls=DeviceModel.panelControls(entity);
    for(const [style] of variants){
      const appearance=Appearance.normalizeDevice({type:'light',style});
      assert.deepEqual(DeviceModel.panelControls({...entity,appearance}),controls);
      const current=layout(domain,style);
      if(domain!=='light'){
        assert.throws(()=>G.updateProperty(current,{type:'device',id:entity.entity_id},'lighting.intensity',1));
        assert.equal(roomLighting(current,{devices:[entity]})[0].lights.length,domain==='switch'?1:0);
        if(domain==='switch'){
          assert.equal(DeviceModel.describe(entity).ranges.length,0);const command=DeviceModel.command(entity,'power');assert.equal(command.domain,'switch');assert.equal(command.service,'turn_off');assert.equal(command.body.entity_id,entity.entity_id);
          const automatic=G.validate({...current,devices:current.devices.map(p=>({...p,appearance:{type:'auto'}}))});assert.equal(roomLighting(automatic,{devices:[entity]})[0].lights.length,0);
          const auxiliary={...entity,attributes:{...entity.attributes,friendly_name:'Synthetic indicator light'}};assert.equal(roomLighting(current,{devices:[auxiliary]})[0].lights.length,0);
        }
      }
    }
    assert.equal(JSON.stringify(entity),before);
  }
});

test('new lamp styles retain reported on/off and stale-state lighting boundaries',()=>{
  for(const [style] of variants)for(const domain of ['light','switch']){
    const current=layout(domain,style),on=lamp(domain),off=lamp(domain,'off');
    assert.equal(roomLighting(current,{devices:[on]})[0].lights.length,1);
    assert.equal(roomLighting(current,{devices:[off]})[0].lights.length,0);
    assert.equal(roomLighting(current,{devices:[{...on,stateObservation:{status:'stale'}}]})[0].lights.length,0);
    assert.equal(roomLighting(current,{devices:[{...on,state:'unknown'}]})[0].lights.length,0);
    assert.equal(roomLighting(current,{devices:[{...on,available:false}]})[0].lights.length,0);
  }
});
