import {windowOpeningMetrics} from './window-opening-metrics.mjs';
import {isSleepingMatSupportedByBed} from './bed-surface-support.mjs';
import {isInDecorativeLightFixture} from './decorative-light-fixtures.mjs';
// Initial furniture placement uses the renderer's metre geometry and the same
// footprint predicates as device presentation. It never writes the source layout.
import * as THREE from '../vendor/three/three.module.min.js';
import {furnishingObject,disposeTree} from './objects.mjs';
import {footprintInRoom,footprintsOverlap,deviceModelDimensions,resolvedDeviceModel} from './device-presentation.mjs';

// Mesh variants come from the validated appearance schema, not the short type
// catalogue shown to users. This keeps placement in step with new style/finish choices.
const modelAllowed=model=>{
  if(typeof model!=='string')return false;
  try{return Boolean(globalThis.HomeLayout?.Appearance?.furnitureModel({model}));}
  catch{return false;}
};
const GAP=.04;
const rounded=value=>Math.round(value*1000)/1000;

/** One-time, room-local alignment to an actual cabinet surface. This is a draft
 * placement, not a parent/child binding, measured position or device command.
 * Legacy console geometry supplied here must contain the cabinet alone.
 */
export function placementOnFurniture({placement,entity,room,support,obstacles=[]}={}) {
  const finite=Number.isFinite,validShape=shape=>shape&&
    ['x','z','width','depth','rotation','bottom','top'].every(key=>finite(shape[key]))&&
    shape.width>0&&shape.depth>0&&shape.bottom<=shape.top;
  if(!placement||typeof placement.entityId!=='string'||typeof room?.id!=='string'||placement.roomId!==room.id||
      entity?.entity_id&&entity.entity_id!==placement.entityId||resolvedDeviceModel(entity,placement)!=='media_player'||
      !Array.isArray(room?.points)||room.points.length<3||room.points.length>32||
      room.points.some(point=>!finite(point.x)||!finite(point.z))||!finite(room.height)||room.height<=0||
      !validShape(support)||support.bottom<-.001||support.top<0||
      support.roomId&&support.roomId!==room.id||
      typeof support.id==='string'&&support.id.includes('::')&&support.id.split('::')[0]!==room.id||
      !(support.model==='tvstand'||!support.model&&(support.key==='console'||/_console$/.test(support.key||'')))||
      !Array.isArray(obstacles))return null;
  const standing={...placement,appearance:{...placement.appearance,mount:'stand'}};
  const dimensions=deviceModelDimensions(standing,{entity});
  // Conservatively keep the entire screen/stand box over the cabinet. Sharing
  // its yaw makes this width/depth comparison exact in the support's frame.
  if(dimensions.width>support.width+1e-7||dimensions.depth>support.depth+1e-7||!footprintInRoom(support,room))return null;
  const candidate={...standing,x:support.x,z:support.z,rotation:support.rotation,
    y:rounded(support.top-dimensions.bottom+.005)};
  const box={x:candidate.x,z:candidate.z,width:dimensions.width,depth:dimensions.depth,rotation:candidate.rotation,
    bottom:candidate.y+dimensions.bottom,top:candidate.y+dimensions.top};
  if(box.bottom<support.top||box.top>room.height+.000001||!footprintInRoom(box,room))return null;
  for(const obstacle of obstacles){
    if(obstacle?.id===support.id&&support.id||obstacle?.id===placement.entityId||obstacle?.entityId===placement.entityId)continue;
    if(obstacle?.roomId&&obstacle.roomId!==room.id||obstacle?.hidden===true)continue;
    if(!validShape(obstacle)||footprintsOverlap(box,obstacle))return null;
  }
  return candidate;
}

// Re-read the live tree on each check: asynchronous GLB replacement must not
// reuse the schematic model's old bounds or count hidden placeholder meshes.
function visibleGeometry(node, object) {
  if (!node.isMesh || !node.geometry || node.userData?.applianceReportedScreen===true || isInDecorativeLightFixture(node,object)) return false;
  for (let current=node; current; current=current.parent) {
    if (!current.visible) return false;
    if (current===object) break;
  }
  const materials=Array.isArray(node.material) ? node.material : [node.material];
  return materials.some(material=>!material || material.visible!==false);
}

// InstancedMesh stores each visible repetition in instance matrices. The base
// geometry box alone can both miss real collisions and invent below-floor ones.
function nodeGeometryBounds(node) {
  if(node.isInstancedMesh){node.computeBoundingBox();return node.boundingBox;}
  node.geometry.computeBoundingBox();return node.geometry.boundingBox;
}

// Only the two real end rings of an unchanged, full cylinder are needed.
// Their affine projection remains conservative for tilted, stretched or sheared
// node transforms. Unknown/deformed geometry and instances retain box bounds.
function cylinderPolygon(node, matrix) {
  const geometry=node.geometry,p=geometry.parameters,position=geometry.attributes?.position;
  if(node.isInstancedMesh||node.isSkinnedMesh||geometry.type!=='CylinderGeometry'||
      geometry.morphAttributes?.position?.length||!p||!position||position.version!==0||
      p.heightSegments!==1||!Number.isInteger(p.radialSegments)||p.radialSegments<3||p.radialSegments>64||
      !Number.isFinite(p.thetaLength)||Math.abs(p.thetaLength-Math.PI*2)>1e-8)return null;
  const sides=p.radialSegments,points=[];
  if(position.count<(sides+1)*2)return null;
  for(let ring=0;ring<2;ring++)for(let i=0;i<sides;i++){
    const point=new THREE.Vector3().fromBufferAttribute(position,ring*(sides+1)+i).applyMatrix4(matrix);
    if(![point.x,point.y,point.z].every(Number.isFinite))return null;
    points.push({x:point.x,z:point.z});
  }
  points.sort((a,b)=>a.x-b.x||a.z-b.z);
  const cross=(a,b,c)=>(b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x);
  const half=rows=>{const result=[];for(const point of rows){while(result.length>1&&cross(result.at(-2),result.at(-1),point)<=0)result.pop();result.push(point);}return result;};
  const lower=half(points),upper=half([...points].reverse());lower.pop();upper.pop();
  const polygon=[...lower,...upper];
  return polygon.length>=3&&polygon.length<=128?polygon:null;
}

/** Mesh-part narrow phase. Boxes remain the fallback for unsupported shapes. */
export function partFootprintsOverlap(a,b) {
  if(!footprintsOverlap(a,b))return false;
  const valid=polygon=>Array.isArray(polygon)&&polygon.length>=3&&polygon.length<=128&&
    polygon.every(point=>Number.isFinite(point.x)&&Number.isFinite(point.z));
  if(!valid(a.polygon)&&!valid(b.polygon))return true;
  const outline=part=>{
    if(valid(part.polygon))return part.polygon;
    const angle=part.rotation*Math.PI/180,cos=Math.cos(angle),sin=Math.sin(angle);
    return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,z])=>({
      x:part.x+x*part.width/2*cos+z*part.depth/2*sin,
      z:part.z-x*part.width/2*sin+z*part.depth/2*cos,
    }));
  };
  const ap=outline(a),bp=outline(b);
  for(const polygon of[ap,bp])for(let i=0;i<polygon.length;i++){
    const p=polygon[i],q=polygon[(i+1)%polygon.length],dx=q.x-p.x,dz=q.z-p.z,length=Math.hypot(dx,dz);
    if(length<1e-12)continue;
    const axis={x:-dz/length,z:dx/length};
    const project=rows=>{let min=Infinity,max=-Infinity;for(const point of rows){const value=point.x*axis.x+point.z*axis.z;min=Math.min(min,value);max=Math.max(max,value);}return{min,max};};
    const aa=project(ap),bb=project(bp);
    if(Math.min(aa.max,bb.max)-Math.max(aa.min,bb.min)<=1e-7)return false;
  }
  return true;
}

/** Conservative mesh bounds in the same parent (room) coordinates as objectFootprint.
 * Transform all box corners rather than decompose child matrices: rotated children
 * below nonuniform scales may shear, and a decomposed OBB could miss a collision.
 */
export function objectPartFootprints(object) {
  object.updateWorldMatrix(true,true);
  const parentInverse=object.parent ? object.parent.matrixWorld.clone().invert() : new THREE.Matrix4();
  const parts=[];
  object.traverse(node=>{
    if (!visibleGeometry(node,object)) return;
    const local=nodeGeometryBounds(node);if(!local)return;
    const matrix=parentInverse.clone().multiply(node.matrixWorld),bounds=local.clone().applyMatrix4(matrix);
    if (bounds.isEmpty()) return;
    const size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
    const part={x:center.x,z:center.z,width:size.x,depth:size.z,rotation:0,bottom:bounds.min.y,top:bounds.max.y};
    if (Object.values(part).every(Number.isFinite) && part.width>0 && part.depth>0) {
      const polygon=cylinderPolygon(node,matrix);if(polygon)part.polygon=polygon;
      parts.push(part);
    }
  });
  return parts;
}

/** A conservative oriented footprint in the object's parent (room) coordinates. */
export function objectFootprint(object) {
  object.updateWorldMatrix(true,true);
  const bounds=new THREE.Box3(),inverse=object.matrixWorld.clone().invert();
  object.traverse(node=>{
    if(!visibleGeometry(node,object))return;
    const local=nodeGeometryBounds(node);if(!local)return;
    bounds.union(local.clone().applyMatrix4(inverse.clone().multiply(node.matrixWorld)));
  });
  if(bounds.isEmpty())return null;
  const frame=object.matrix.clone();
  const position=new THREE.Vector3(),rotation=new THREE.Quaternion(),scale=new THREE.Vector3();
  frame.decompose(position,rotation,scale);
  const size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3()).applyMatrix4(frame);
  const yaw=Math.atan2(2*(rotation.w*rotation.y+rotation.x*rotation.z),1-2*(rotation.y*rotation.y+rotation.z*rotation.z));
  const bottom=bounds.min.y*scale.y+position.y,top=bounds.max.y*scale.y+position.y;
  // Footprints use THREE yaw; furniture editor angles use its negative.
  const result={x:center.x,z:center.z,width:size.x*Math.abs(scale.x),depth:size.z*Math.abs(scale.z),rotation:yaw*180/Math.PI,bottom:Math.min(bottom,top),top:Math.max(bottom,top)};
  if(Object.values(result).some(value=>!Number.isFinite(value))||result.width<=0||result.depth<=0)return null;
  return result;
}

function footprints(room) {
  const group=furnishingObject(room);
  if(!group)return [];
  try{return group.children.filter(object=>object.visible && object.userData.model!=='rug' && !(!object.userData.model && /_rug$/.test(object.userData.key || ''))).map(objectFootprint).filter(Boolean);}
  finally{disposeTree(group);}
}

function candidate(room,model) {
  const group=furnishingObject({...room,decor:{kind:'none',rotation:0,x:0,z:0,scale:1,items:[{id:'placement-candidate',model,x:0,z:0,rotation:0,scale:1}]}});
  if(!group)return null;
  try{return objectFootprint(group.children[0]);}
  finally{disposeTree(group);}
}

function placed(shape,point,rotation) {
  const angle=-rotation*Math.PI/180,cos=Math.cos(angle),sin=Math.sin(angle);
  return {...shape,x:point.x+shape.x*cos-shape.z*sin,z:point.z+shape.x*sin+shape.z*cos,rotation};
}

/** Door approach rectangles in room-local metres. This reserves the doorway's
 * width with 0.06 m either side and 0.8 m inside the room; it does not infer a hinge, a swing
 * direction or a complete route through the room. Windows reserve no floor area.
 */
export function doorClearances(room) {
  const doors=(room.openings || []).filter(opening=>opening.type==='door'||opening.type==='passage'||opening.type==='sliding');
  if(!doors.length)return [];
  const points=room.points;
  const area=points.reduce((sum,p,i)=>{const q=points[(i+1)%points.length];return sum+p.x*q.z-q.x*p.z;},0);
  if(!Number.isFinite(area)||Math.abs(area)<1e-8)throw Error('门所在空间轮廓无效');
  const inward=area>0?1:-1;
  return doors.map(door=>{
    if(!Number.isInteger(door.wall)||door.wall<0||door.wall>=points.length||!Number.isFinite(door.offset)||door.offset<0||door.offset>1||!Number.isFinite(door.width)||door.width<=0)throw Error('门位置无效');
    const a=points[door.wall],b=points[(door.wall+1)%points.length],dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);
    if(length<1e-8||door.offset*length-door.width/2<-1e-7||door.offset*length+door.width/2>length+1e-7)throw Error('门位置无效');
    const depth=.8;
    // furnishingObject places floor geometry at y=.12; reserve passage above a 5 cm floor finish.
    return {x:a.x+dx*door.offset-inward*dz/length*depth/2,z:a.z+dz*door.offset+inward*dx/length*depth/2,
      width:door.width+.12,depth,rotation:-Math.atan2(dz,dx)*180/Math.PI,bottom:.12+.05,top:Math.min(2,room.height)};
  });
}

// Wall modules share the same validated style catalogue as the library. Their
// anchor is still an editable room-local placement, not a permanent wall binding.
function wallMounted(model) {
  const appearance=globalThis.HomeLayout?.Appearance?.normalizeFurniture({model});
  return appearance?.type==='wallpanel'||appearance?.type==='sideboard'&&appearance.style==='kitchen_upper';
}
function wallOpeningObstacles(room) {
  const points=room.points,area=points.reduce((sum,p,i)=>{const q=points[(i+1)%points.length];return sum+p.x*q.z-q.x*p.z;},0),sign=area>0?1:-1;
  return (room.openings||[]).filter(o=>o.type==='window'||o.type==='glazing').map(o=>{
    const a=points[o.wall],b=points[(o.wall+1)%points.length],dx=b.x-a.x,dz=b.z-a.z,L=Math.hypot(dx,dz),depth=.15;
    return {x:a.x+dx*o.offset-sign*dz/L*depth/2,z:a.z+dz*o.offset+sign*dx/L*depth/2,width:o.width,depth,rotation:-Math.atan2(dz,dx)*180/Math.PI,bottom:o.type==='window'?windowOpeningMetrics(room,o).bottom:0,top:o.type==='window'?windowOpeningMetrics(room,o).top:room.height-.1};
  });
}
function wallPlacement(room,model,shape,point=null) {
  const G=globalThis.HomeLayout,points=room.points,area=points.reduce((sum,p,i)=>{const q=points[(i+1)%points.length];return sum+p.x*q.z-q.x*p.z;},0),sign=area>0?1:-1;
  if(!Number.isFinite(area)||Math.abs(area)<1e-8)return null;
  const upper=G.Appearance.normalizeFurniture({model}).style==='kitchen_upper';
  const y=upper?Math.max(0,Math.min(1.5-shape.bottom,room.height-.1-shape.top)):0;
  if(shape.bottom+y<-.001||shape.top+y>room.height+.000001)return null;
  const candidateGroup=furnishingObject({...room,decor:{kind:'none',items:[{id:'wall_candidate',model,x:0,z:0,rotation:0,scale:1}]}}),object=candidateGroup?.children?.[0],existing=furnishingObject(room);
  if(!object){if(candidateGroup)disposeTree(candidateGroup);if(existing)disposeTree(existing);return null;}
  try {
    // Part boxes, rather than a cabinet/bed's whole envelope, keep usable gaps
    // behind thin fittings and above worktops while never intersecting a mesh.
    const obstacles=(existing?.children||[]).filter(node=>node.visible&&node.userData.model!=='rug').flatMap(objectPartFootprints),openings=[...doorClearances(room),...wallOpeningObstacles(room)];
    const walls=points.map((a,index)=>{
      const b=points[(index+1)%points.length],dx=b.x-a.x,dz=b.z-a.z,L=Math.hypot(dx,dz),along=point?Math.max(0,Math.min(L,((point.x-a.x)*dx+(point.z-a.z)*dz)/L)):L/2;
      const distance=point?Math.hypot(point.x-a.x-dx*along/L,point.z-a.z-dz*along/L):0;
      return {a,dx,dz,L,index,along,distance};
    }).sort((a,b)=>point?a.distance-b.distance:a.index-b.index);
    const selected=point?walls.slice(0,1):walls;
    for(const wall of selected){
      if(wall.L<shape.width+.01||point&&wall.distance>.7)continue;
      const margin=shape.width/2+.005,max=wall.L-margin,center=Math.max(margin,Math.min(max,wall.along));
      const offsets=point?[center]:[center,margin,max];
      if(!point)for(let t=margin;t<=max+1e-8;t+=.12)offsets.push(t);
      for(const offset of offsets){
        const rotation=Math.atan2(wall.dz,wall.dx)*180/Math.PI,inset=shape.depth/2+.005;
        const anchor={x:rounded(wall.a.x+wall.dx/wall.L*offset-sign*wall.dz/wall.L*inset),z:rounded(wall.a.z+wall.dz/wall.L*offset+sign*wall.dx/wall.L*inset),rotation:rounded(rotation),y:rounded(y)};
        object.position.set(anchor.x,.12+anchor.y,anchor.z);object.rotation.y=-anchor.rotation*Math.PI/180;
        const box=objectFootprint(object);if(!box||!footprintInRoom(box,room))continue;
        const parts=objectPartFootprints(object);
        if(parts.some(part=>openings.some(clearance=>footprintsOverlap(part,clearance))||obstacles.some(obstacle=>footprintsOverlap(part,obstacle))))continue;
        return anchor;
      }
    }
    return null;
  } finally {disposeTree(candidateGroup);if(existing)disposeTree(existing);}
}

// Bedding accessories use a real mattress surface, never an accidental floor gap.
function sleepingMatPlacement(room,point=null){
 const existing=furnishingObject(room),draft=furnishingObject({...room,decor:{kind:'none',items:[{id:'mat_candidate',model:'bamboo_sleeping_mat',x:0,z:0,rotation:0,scale:1}]}}),common=new THREE.Group(),mat=draft?.children?.[0];
 if(!existing||!mat){if(existing)disposeTree(existing);if(draft)disposeTree(draft);return null;}
 try{
  existing.updateMatrixWorld(true);draft.updateMatrixWorld(true);for(const node of[...existing.children,...draft.children])common.attach(node);
  common.updateMatrixWorld(true);const shape=objectFootprint(mat),beds=common.children.filter(node=>node!==mat&&node.visible&&globalThis.HomeLayout.Appearance.normalizeFurniture({model:node.userData.model,appearance:node.userData.appearance})?.type==='bed').map(bed=>{const mattress=bed.getObjectByName('white_mattress')||bed.getObjectByName('mattress');if(!mattress?.geometry)return null;mattress.geometry.computeBoundingBox();const bounds=mattress.geometry.boundingBox,center=bounds.getCenter(new THREE.Vector3());center.y=bounds.max.y;center.applyMatrix4(mattress.matrixWorld);return{bed,mattress,bounds,center};}).filter(Boolean);
  if(point)beds.sort((a,b)=>(a.center.x-point.x)**2+(a.center.z-point.z)**2-(b.center.x-point.x)**2-(b.center.z-point.z)**2);
  for(const {bed,mattress,bounds,center} of beds){
   const sx=new THREE.Vector3().setFromMatrixColumn(mattress.matrixWorld,0).length(),sz=new THREE.Vector3().setFromMatrixColumn(mattress.matrixWorld,2).length(),axisScale={x:Math.min(1,((bounds.max.x-bounds.min.x)*sx+.019)/shape.width),y:1,z:Math.min(1,((bounds.max.z-bounds.min.z)*sz+.019)/shape.depth)};
   if(axisScale.x<.1||axisScale.z<.1)continue;
   const q=new THREE.Quaternion();bed.getWorldQuaternion(q);const yaw=new THREE.Euler().setFromQuaternion(q,'YXZ').y,anchor={x:rounded(center.x),z:rounded(center.z),y:rounded(center.y-.12+.001),rotation:rounded(-yaw*180/Math.PI)||0,...(axisScale.x<1||axisScale.z<1?{axisScale}:{})};
   mat.position.set(anchor.x,.12+anchor.y,anchor.z);mat.rotation.set(0,-anchor.rotation*Math.PI/180,0);mat.scale.set(axisScale.x,1,axisScale.z);common.updateMatrixWorld(true);
   const box=objectFootprint(mat);if(!box||box.top>room.height+.000001||!footprintInRoom(box,room)||!isSleepingMatSupportedByBed(THREE,mat,bed))continue;
   const parts=objectPartFootprints(mat);if(parts.some(part=>doorClearances(room).some(clearance=>partFootprintsOverlap(part,clearance))))continue;
   const blocked=common.children.some(other=>other!==mat&&other!==bed&&other.visible&&other.userData.model!=='rug'&&parts.some(part=>objectPartFootprints(other).some(obstacle=>partFootprintsOverlap(part,obstacle))));if(blocked)continue;
   return anchor;
  }
  return null;
 }finally{disposeTree(common);disposeTree(existing);disposeTree(draft);}
}

/** Returns a valid initial anchor, or null when this bounded search finds none. */
export function placementForModel(layout,roomId,model) {
  const G=globalThis.HomeLayout;
  if(!G||!Array.isArray(layout?.rooms)||!modelAllowed(model))throw Error('家具类型或布局无效');
  const room=layout.rooms.find(item=>item.id===roomId);
  if(!room||!Array.isArray(room.points)||room.points.length<3||room.points.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.z)))throw Error('请选择有效空间');
  if(model==='bamboo_sleeping_mat')return sleepingMatPlacement(room);
  let shape=candidate(room,model);
  if(!shape)return null;
  const overhead=model==='ceiling_bulkhead',y=overhead?rounded(room.height-shape.top):0;
  if(overhead){shape={...shape,bottom:shape.bottom+y,top:shape.top+y};if(shape.bottom<2.2-1e-6)return null;}
  if(wallMounted(model)&&!overhead)return wallPlacement(room,model,shape);
  if(shape.bottom<-.001||(overhead?shape.top>room.height+1e-6:shape.top>room.height))return null;
  const obstacles=footprints(room),doorObstacles=doorClearances(room);
  const xs=room.points.map(p=>p.x),zs=room.points.map(p=>p.z),minX=Math.min(...xs),maxX=Math.max(...xs),minZ=Math.min(...zs),maxZ=Math.max(...zs);
  const center=G.interior(room.points),points=[center];
  // Add exact obstacle-adjacent anchors before the bounded grid. Tight gaps do
  // not have to happen to line up with a particular grid phase.
  for(const obstacle of [...obstacles,...doorObstacles]){
    const span=(Math.hypot(obstacle.width,obstacle.depth)+Math.hypot(shape.width,shape.depth))/2+GAP*2;
    for(const [x,z] of [[-1,0],[1,0],[0,-1],[0,1]])points.push({x:obstacle.x+x*span,z:obstacle.z+z*span});
  }
  const step=Math.max(.12,(maxX-minX)/40,(maxZ-minZ)/40);
  for(let x=minX;x<=maxX+1e-8;x+=step)for(let z=minZ;z<=maxZ+1e-8;z+=step)points.push({x:rounded(x),z:rounded(z)});
  points.sort((a,b)=>(a.x-center.x)**2+(a.z-center.z)**2-(b.x-center.x)**2-(b.z-center.z)**2);
  const seen=new Set();
  for(const point of points)for(const rotation of [0,90]){
    const key=rounded(point.x)+','+rounded(point.z)+','+rotation;if(seen.has(key))continue;seen.add(key);
    const anchor={x:rounded(point.x),z:rounded(point.z)};
    const box=placed(shape,anchor,rotation),padded={...box,width:box.width+GAP*2,depth:box.depth+GAP*2};
    if(!footprintInRoom(padded,room))continue;
    if(doorObstacles.some(clearance=>footprintsOverlap(padded,clearance)))continue;
    if(model!=='rug'&&obstacles.some(obstacle=>footprintsOverlap(padded,obstacle)))continue;
    return {...anchor,rotation,...(overhead?{y}:{})};
  }
  return null;
}

/** Floor models keep the exact drop anchor. Wall modules snap only to the nearest wall within 0.7 m. */
export function placementForModelAt(layout,roomId,model,point,rotation=0) {
  const G=globalThis.HomeLayout;
  if(!G||!Array.isArray(layout?.rooms)||!modelAllowed(model))throw Error('家具类型或布局无效');
  const room=layout.rooms.find(r=>r.id===roomId);
  if(!room||!Number.isFinite(point?.x)||!Number.isFinite(point?.z)||!Number.isFinite(rotation))return null;
  if(model==='bamboo_sleeping_mat')return sleepingMatPlacement(room,point);
  let shape=candidate(room,model);
  if(!shape)return null;
  const overhead=model==='ceiling_bulkhead',y=overhead?rounded(room.height-shape.top):0;
  if(overhead){shape={...shape,bottom:shape.bottom+y,top:shape.top+y};if(shape.bottom<2.2-1e-6)return null;}
  if(wallMounted(model)&&!overhead)return wallPlacement(room,model,shape,point);
  if(shape.bottom<-.001||(overhead?shape.top>room.height+1e-6:shape.top>room.height))return null;
  const anchor={x:rounded(point.x),z:rounded(point.z),rotation};
  const box=placed(shape,anchor,rotation),padded={...box,width:box.width+GAP*2,depth:box.depth+GAP*2};
  if(!footprintInRoom(padded,room))return null;
  if(doorClearances(room).some(clearance=>footprintsOverlap(padded,clearance)))return null;
  if(model!=='rug'&&footprints(room).some(obstacle=>footprintsOverlap(padded,obstacle)))return null;
  return {...anchor,...(overhead?{y}:{})};
}
