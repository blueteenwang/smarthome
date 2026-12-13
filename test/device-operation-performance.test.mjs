import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {lightCircuitObservation} from '../home3d/light-circuit.mjs';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
function fixture(){
 // This renderer fixture has no diffuser materials; scalar light ticks allocate nothing.
 const built=[],disposed=[],ctx=vm.createContext({ApplianceModelScene,HomeLayout:{},tickDeviceVisual:()=>false,lightCircuitObservation,resolveAirerLight:()=>null,deviceObject:(entity)=>{built.push(entity.entity_id);return {userData:{lampDisplay:{entity}},visible:true};},disposeTree:node=>disposed.push(node),console});
 vm.runInContext(source+'\nglobalThis.Scene=HomeScene;globalThis.signature=deviceVisualSignature;',ctx);
 const scene=Object.assign(Object.create(ctx.Scene.prototype),{layout:{devices:Array.from({length:12},(_,i)=>({entityId:'light.demo_'+i,roomId:'demo'}))},roomLighting:{sync(){}},roomNodes:new Map([['demo',{add(){}}]]),deviceNodes:new Map(),deviceFingerprints:new Map(),devicePresentation:new Map(),edit:false,presentation:true});
 const catalog=()=>({devices:scene.layout.devices.map(p=>({entity_id:p.entityId,state:'off',available:true,attributes:{brightness:180},observationAt:100,stateObservation:{status:'confirmed',confirmedAt:100},last_updated:'first'}))});
 return {scene,built,disposed,catalog,signature:ctx.signature};
}
test('single-device operation plus full observation refresh rebuilds only the changed model',()=>{
 const f=fixture(),initial=f.catalog();f.scene.updateDevices(initial);assert.equal(f.built.length,12);f.scene.shadowDirty=false;
 const nodes=new Map(f.scene.deviceNodes),next=f.catalog();
 for(const d of next.devices){d.observationAt=200;d.stateObservation.confirmedAt=200;d.last_updated='second';d.registryRevision=2;}
 next.devices[4].state='on';f.scene.updateDevices(next);
 assert.equal(f.built.length,13);assert.equal(f.disposed.length,1);
 for(let i=0;i<12;i++)if(i!==4){const id='light.demo_'+i;assert.equal(f.scene.deviceNodes.get(id),nodes.get(id));assert.equal(nodes.get(id).userData.lampDisplay.entity,next.devices[i]);}
 f.scene.shadowDirty=false;f.scene.updateDevices({...next,devices:next.devices.map(d=>({...d,observationAt:300,stateObservation:{...d.stateObservation,confirmedAt:300}}))});assert.equal(f.built.length,13);assert.equal(f.scene.shadowDirty,false);
});
test('visual state, availability, stale observations, reported brightness and numeric position still invalidate',()=>{
 const f=fixture(),catalog=f.catalog();f.scene.updateDevices(catalog);
 for(const change of [d=>d.attributes.brightness=20,d=>d.available=false,d=>d.stateObservation.status='stale',d=>d.attributes.current_position=35]){
  const next=structuredClone(catalog);change(next.devices[0]);const count=f.built.length;f.scene.updateDevices(next);assert.ok(f.built.length>count);f.scene.updateDevices(catalog);
 }
});
