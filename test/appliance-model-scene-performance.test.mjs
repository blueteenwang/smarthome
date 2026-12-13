import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
function fixture(t){
 const previous=globalThis.document;globalThis.document={createElement:()=>({getContext:()=>new Proxy({},{get:(o,k)=>o[k]??(()=>{}),set:(o,k,v)=>(o[k]=v,true)})})};
 const scene=new ApplianceModelScene(),node=new THREE.Group(),body=new THREE.Group();node.userData.physicalDisplay='washer';node.add(body);
 for(const name of ['washer_control_display','washer_drum_back','washer_recessed_metal_drum','single_batch_drum_perforations']){const part=new THREE.Mesh(new THREE.BoxGeometry(.1,.1,.1),new THREE.MeshBasicMaterial());part.name=name;body.add(part);}
 const report=(id,state,name,extra={})=>({entity_id:id,deviceId:'synthetic-washer',state,attributes:{friendly_name:name,...extra},stateObservation:{status:'fresh',confirmedAt:1000}}),entity=report('switch.synthetic_washer','on','洗衣机电源'),phase=report('sensor.synthetic_phase','washing','洗衣机阶段'),remaining=report('sensor.synthetic_remaining','10','洗衣机剩余时间',{unit_of_measurement:'min'});
 const catalog={sourceReady:true,sourceRevision:'source-a',stateObservation:{status:'fresh'},devices:[entity,phase,remaining]},args={catalog,layout:{rooms:[]},deviceNodes:new Map([[entity.entity_id,node]]),furnitureNodes:new Map(),now:1000};
 scene.sync(args);t.after(()=>{scene.dispose();node.traverse(n=>{n.geometry?.dispose();n.material?.dispose()});globalThis.document=previous});return{scene,node,body,catalog,args,phase,remaining,row:()=>scene.rows.get('device:'+entity.entity_id)};
}
test('stable animated sync uses indexed registry lookup and retains screens without mount traversals or display updates',t=>{
 const f=fixture(t);for(let i=0;i<300;i++)f.catalog.devices.unshift({entity_id:'sensor.synthetic_aux_'+i,deviceId:'synthetic-other-'+i,state:'1',attributes:{friendly_name:'other'}});
 let finds=0,traversals=0,updates=0;const oldFind=f.catalog.devices.find,oldTraverse=f.node.traverse,display=f.row().display,oldUpdate=display.update;
 f.catalog.devices.find=function(predicate){return oldFind.call(this,d=>{finds++;return predicate(d)})};f.node.traverse=function(visitor){traversals++;return oldTraverse.call(this,visitor)};display.update=s=>{updates++;return oldUpdate(s)};
 for(let i=0;i<100;i++){f.scene.tick(.016,{now:1000+i});f.scene.sync({...f.args,now:1000+i});}
 assert.equal(finds,0);assert.equal(traversals,0);assert.equal(updates,0);assert.equal(f.row().display,display);assert.equal(display.disposed,false);assert.equal(f.row().state.phase,'wash');assert.notEqual(f.row().rotor.rotation.z,0);
});
test('in-place relevant registry fields invalidate only owning row while unrelated sensor changes do not',t=>{
 const f=fixture(t),display=f.row().display;let updates=0;const update=display.update;display.update=s=>{updates++;return update(s)};
 const unrelated={entity_id:'sensor.synthetic_other',deviceId:'other',state:'1'};f.catalog.devices.push(unrelated);f.scene.sync(f.args);unrelated.state='2';f.scene.sync(f.args);assert.equal(updates,0);
 f.phase.state='spinning';f.scene.sync(f.args);assert.equal(updates,1);assert.equal(f.row().state.phase,'spin');
 f.remaining.attributes.unit_of_measurement='s';f.scene.sync(f.args);assert.equal(f.row().state.remainingMinutes,1/6);assert.equal(updates,2);
 f.phase.stateObservation.confirmedAt=900;f.scene.sync(f.args);assert.equal(updates,3);
 f.phase.deviceId='other';f.scene.sync(f.args);assert.equal(f.row().state.phase,null);
 f.catalog.sourceReady=false;f.scene.sync(f.args);assert.equal(f.row().state.available,false);
 f.catalog.sourceReady=true;f.catalog.sourceRevision='source-b';f.scene.sync(f.args);assert.equal(f.row().state.remainingMinutes,1/6);
});
test('per-field freshness expiry and future observation activation recompute without catalog replacement',t=>{
 const f=fixture(t);f.remaining.stateObservation.confirmedAt=2000;f.scene.sync(f.args);assert.equal(f.row().state.remainingMinutes,null);
 f.scene.tick(0,{now:2000});assert.equal(f.row().state.remainingMinutes,10);
 f.scene.tick(0,{now:61001});assert.equal(f.row().state.phase,null);assert.equal(f.row().state.remainingMinutes,10);
 f.scene.tick(0,{now:62001});assert.equal(f.row().state.available,false);
 f.scene.tick(0,{now:2000});assert.equal(f.row().state.phase,'wash');assert.equal(f.row().state.remainingMinutes,10);
});
test('same-count late child replacement remounts actual screen and drum while model and binding survive',t=>{
 const f=fixture(t),old=f.row().display;let disposed=0;old.texture.addEventListener('dispose',()=>disposed++);
 const replacement=new THREE.Group();for(const child of [...f.body.children])if(child!==old.root)replacement.add(child);
 f.node.remove(f.body);f.node.add(replacement);f.scene.sync(f.args);assert.equal(disposed,1);assert.equal(f.row().display.root.parent,replacement);assert.equal(f.row().rotor.parent,replacement);assert.equal(f.row().state.phase,'wash');assert.equal(f.args.deviceNodes.get('switch.synthetic_washer'),f.node);
});

test('observation object presence changes freshness even when timestamp source is unchanged',t=>{const f=fixture(t);f.phase.observationAt=1000;delete f.phase.stateObservation;f.scene.sync(f.args);assert.equal(f.row().state.phase,'wash');f.phase.stateObservation={};f.scene.sync(f.args);assert.equal(f.row().state.phase,null);f.phase.stateObservation=null;f.scene.sync(f.args);assert.equal(f.row().state.phase,'wash');});
