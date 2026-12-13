// Exact registry bindings feed screens on the physical appliance, never commands.
import * as THREE from '../vendor/three/three.module.min.js';
import {applianceModelState} from './appliance-model-state.mjs';
import {createApplianceModelDisplay} from './appliance-model-display.mjs';
import {fridgeFurniture} from './fridge-binding.mjs';
const find=(node,predicate)=>{let found=null;node.traverse(part=>{if(!found&&predicate(part))found=part;});return found;};
function localBounds(node){
 node.updateWorldMatrix(true,true);const inverse=node.matrixWorld.clone().invert(),bounds=new THREE.Box3();
 node.traverse(part=>{if(!part.geometry||part.userData?.nonPhysicalEffect||part.name==='reported_machine_screen_surface')return;part.geometry.computeBoundingBox();const matrix=new THREE.Matrix4().multiplyMatrices(inverse,part.matrixWorld);bounds.union(part.geometry.boundingBox.clone().applyMatrix4(matrix));});return bounds;
}
function mount(node,kind){
 if(node.userData.centralAirDisplay)return {fixed:true,parent:node.userData.centralAirDisplay.root,anchor:{x:.56,y:0,z:.092,width:.25,height:.085}};
 if(kind==='climate'||kind==='tower_ac')return {fixed:true,parent:node.userData.applianceDisplay?.root||node.userData.modelRoot||node};
 const fascia=find(node,part=>part.name==='washer_control_display');
 if(kind==='washer'&&fascia)return {fixed:true,parent:fascia.parent};
 const four=find(node,part=>part.name==='unlit_temperature_panel');
 if(four)return {fixed:true,parent:four.parent,anchor:{x:-.13,y:1.48,z:.362,width:.20,height:.30}};
 const parent=node.userData.modelRoot||node,b=localBounds(parent),size=b.getSize(new THREE.Vector3());
 return {parent,anchor:{x:(b.min.x+b.max.x)/2+size.x*.16,y:b.min.y+size.y*.7,z:b.max.z+.004,width:Math.min(.22,size.x*.32),height:Math.min(.30,size.y*.22)}};
}
function drum(node){
 const existing=find(node,part=>part.name==='reported_washer_drum_motion');if(existing)return existing;
 const back=find(node,part=>part.name==='washer_drum_back');if(!back)return null;
 const parent=back.parent,pivot=new THREE.Group();pivot.name='reported_washer_drum_motion';pivot.position.set(0,.39,0);parent.add(pivot);parent.updateWorldMatrix(true,true);
 for(const part of [...parent.children])if(['washer_drum_back','washer_recessed_metal_drum','single_batch_drum_perforations'].includes(part.name))pivot.attach(part);
 return pivot;
}
// Scalar inputs consumed by applianceModelState; preserve invalid values as well as
// observation clocks so same-array in-place changes invalidate the exact row.
const observationKey=d=>JSON.stringify([d?.entity_id,d?.deviceId,d?.state,d?.available,d?.name,d?.displayName,d?.entityCategory,d?.entity_category,d?.observationAt,Boolean(d?.stateObservation),d?.stateObservation?.status,d?.stateObservation?.confirmedAt,d?.attributes?.friendly_name,d?.attributes?.entity_category,d?.attributes?.device_class,d?.attributes?.unit_of_measurement,d?.attributes?.temperature_unit,d?.attributes?.temperature,d?.attributes?.current_temperature,d?.attributes?.hvac_action]);
const physicalParts=(node,transforms=true)=>{
 const parts=[],stack=[node];while(stack.length){const part=stack.pop();if(part.userData?.applianceModelDisplay||part.name==='reported_machine_screen_surface')continue;
  parts.push(part,part.parent,part.name,part.geometry);if(transforms)parts.push(part.position?.x,part.position?.y,part.position?.z,part.quaternion?.x,part.quaternion?.y,part.quaternion?.z,part.quaternion?.w,part.scale?.x,part.scale?.y,part.scale?.z);
  for(let i=part.children.length-1;i>=0;i--)stack.push(part.children[i]);
 }return parts;
};
const sameParts=(a,b)=>a?.length===b.length&&a.every((value,index)=>Object.is(value,b[index]));
export class ApplianceModelScene {
 constructor(){this.rows=new Map();this.motionActive=false;}
 sync({layout,catalog,deviceNodes,furnitureNodes,now=Date.now()}={}){
  const entities=new Map(),members=new Map(),signatures=new Map(),deviceEntries=[],furnitureEntries=[],wantedEntities=new Set(),wantedRegistries=new Set();
  for(const [id,node]of deviceNodes||[]){const kind=node.userData?.physicalDisplay||node.userData?.applianceDisplay?.kind;if(['fridge','washer','climate','tower_ac','duct_ac'].includes(kind)){deviceEntries.push([id,node,kind]);wantedEntities.add(id);}}
  const items=new Map();for(const room of layout?.rooms||[]){const byId=new Map();for(const item of room.decor?.items||[])byId.set(item.id,item);items.set(room.id,byId);}
  for(const [id,node]of furnitureNodes||[]){const item=items.get(node.userData.roomId)?.get(node.userData.key);if(item&&!item.hidden&&fridgeFurniture(item)&&item.haDeviceId){furnitureEntries.push([id,node,item.haDeviceId]);wantedRegistries.add(item.haDeviceId);}}
  if(!wantedEntities.size&&!wantedRegistries.size){this.dispose();this.catalog=catalog;this.motionActive=false;return;}
  for(const entity of catalog?.devices||[])if(wantedEntities.has(entity.entity_id)){entities.set(entity.entity_id,entity);if(entity.deviceId)wantedRegistries.add(entity.deviceId);}
  for(const entity of catalog?.devices||[])if(entity.deviceId&&wantedRegistries.has(entity.deviceId)){if(!members.has(entity.deviceId)){members.set(entity.deviceId,[]);signatures.set(entity.deviceId,[]);}members.get(entity.deviceId).push(entity);signatures.get(entity.deviceId).push(observationKey(entity));}
  const trust=JSON.stringify([catalog?.sourceRevision,catalog?.sourceReady,catalog?.stateObservation?.status]),next=new Map(),add=(key,node,kind,entity,deviceId)=>{
   if(kind==='duct_ac')kind='climate';
   if(!node||!['fridge','washer','climate','tower_ac'].includes(kind))return;
   let row=this.rows.get(key);const parts=physicalParts(node,row?.fixed!==true),roots=[node.userData.centralAirDisplay?.root,node.userData.applianceDisplay?.root,node.userData.modelRoot];
   const structureChanged=row?.node!==node||row?.kind!==kind||!sameParts(row?.parts,parts)||!sameParts(row?.roots,roots)||row?.display.root.parent!==row?.mountParent;
   if(structureChanged){const placement=mount(node,kind);if(row){row.display.dispose();delete row.node.userData.applianceModelScreen;}const display=createApplianceModelDisplay(THREE,{kind,...placement});row={node,kind,display,rotor:kind==='washer'?drum(node):null,phase:row?.phase||0,fixed:placement.fixed===true,mountParent:placement.parent};row.parts=physicalParts(node,!row.fixed);row.roots=roots;}
   const ownMembers=members.get(deviceId)||[],signature=trust+'|'+(kind==='climate'||kind==='tower_ac'?observationKey(entity):JSON.stringify(signatures.get(deviceId)||[]));
   row.dirty=structureChanged||row.signature!==signature;row.signature=signature;row.entity=entity;row.deviceId=deviceId;row.members=ownMembers;next.set(key,row);
   if(node.userData.applianceModelScreen!==row.display.screen)Object.defineProperty(node.userData,'applianceModelScreen',{value:row.display.screen,writable:true,configurable:true,enumerable:false});
  };
  for(const [id,node,kind]of deviceEntries){const entity=entities.get(id);add('device:'+id,node,kind,entity,entity?.deviceId);}
  for(const [id,node,deviceId]of furnitureEntries)add('furniture:'+id,node,'fridge',null,deviceId);
  for(const [key,row]of this.rows)if(!next.has(key)){row.display.dispose();delete row.node.userData.applianceModelScreen;}
  this.rows=next;this.catalog=catalog;this.tick(0,{now});
 }
 tick(delta,{now=Date.now(),reduced=false,active=true}={}){
  let changed=false;this.motionActive=false;
  const ready=this.catalog?.sourceReady===true&&this.catalog?.stateObservation?.status!=='stale';
  for(const row of this.rows.values()){
   if(row.dirty||now>=row.expiresAt||now<row.evaluatedAt){
    const state=applianceModelState(row.kind,{entity:row.entity,members:row.members,deviceId:row.deviceId,ready,now});row.state=state;row.dirty=false;row.evaluatedAt=now;
    const sources=row.entity&&['climate','tower_ac'].includes(row.kind)?[row.entity]:row.members;
    row.expiresAt=Math.min(Infinity,...sources.map(d=>{const at=d.stateObservation?.confirmedAt??d.observationAt;return Number.isFinite(at)?at>now?at:at+60001:NaN;}).filter(at=>Number.isFinite(at)&&at>now));
    changed=row.display.update(state)||changed;
   }
   const state=row.state;
   let visible=active;for(let p=row.node;p;p=p.parent)if(p.visible===false)visible=false;
   if(row.rotor&&visible&&!reduced&&state.working){const step=Number.isFinite(delta)?Math.max(0,Math.min(.1,delta)):0;row.phase=(row.phase+step*(state.phase==='spin'?5:1.5))%(Math.PI*2);row.rotor.rotation.z=state.phase==='spin'?row.phase:Math.sin(row.phase)*.75;this.motionActive=true;changed=true;}
  }
  return changed;
 }
 releaseNode(node){for(const [key,row]of this.rows)if(row.node===node){row.display.dispose();delete node.userData.applianceModelScreen;this.rows.delete(key);}}
 dispose(){for(const row of this.rows.values()){row.display.dispose();delete row.node.userData.applianceModelScreen;}this.rows.clear();}
}
