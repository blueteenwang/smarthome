import {windowOpeningMetrics} from './window-opening-metrics.mjs';
import {doorOpeningHeight} from './opening-model.mjs';
import {FLUTED_WOOD_FINISH,flutedWoodMaterial} from './fluted-wood-finish.mjs';
// Rendering-only wood veneer. Existing wall edges and stored openings remain
// authoritative; this module never extends a wall or invents a door.
export function concealedWallFinishPlan({length,height,openings=[]}={}) {
  if(!Number.isFinite(length)||length<=0||length>80||!Number.isFinite(height)||height<=0||height>20)throw new RangeError('Invalid wall dimensions');
  if(!Array.isArray(openings)||openings.length>64)throw new RangeError('Invalid wall openings');
  if(!openings.some(o=>['door','sliding'].includes(o.type)&&o.finish==='concealed'))return [];
  const holes=openings.map((o,index)=>{
    if(!Number.isFinite(o.offset)||!Number.isFinite(o.width)||o.width<=0||o.height!==undefined&&(!Number.isFinite(o.height)||o.height<=0)||o.bottom!==undefined&&!Number.isFinite(o.bottom)||o.sill!==undefined&&(!Number.isFinite(o.sill)||o.sill<0))throw new RangeError('Invalid opening dimensions');
    const start=Math.max(0,o.offset*length-o.width/2),end=Math.min(length,o.offset*length+o.width/2);
    const windowMetrics=o.type==='window'?windowOpeningMetrics({height},o):null;
    const bottom=Math.max(0,Math.min(height,o.bottom??(windowMetrics?windowMetrics.bottom:0)));
    const top=Math.max(bottom,Math.min(height,windowMetrics&&o.bottom===undefined?windowMetrics.top:bottom+(o.height??(['passage','glazing'].includes(o.type)||o.finish==='concealed'?height:windowMetrics?windowMetrics.top-windowMetrics.bottom:2.15))));
    return {start,end,bottom,top,index,sliding:o.type==='sliding',panels:[2,4].includes(o.panels)?o.panels:2,concealed:['door','sliding'].includes(o.type)&&o.finish==='concealed'};
  }).filter(o=>o.end>o.start&&o.top>o.bottom);
  const xs=[...new Set([0,length,...holes.flatMap(o=>[o.start,o.end])])].sort((a,b)=>a-b),patches=[];
  for(let i=1;i<xs.length;i++){
    const start=xs[i-1],end=xs[i],mid=(start+end)/2;
    const covered=holes.filter(o=>o.start<mid&&o.end>mid).sort((a,b)=>a.bottom-b.bottom);
    let cursor=0;
    for(const hole of covered){
      if(hole.bottom>cursor)patches.push({kind:'wall',start,end,bottom:cursor,top:hole.bottom});
      cursor=Math.max(cursor,hole.top);
    }
    if(cursor<height)patches.push({kind:'wall',start,end,bottom:cursor,top:height});
  }
  for(const hole of holes)if(hole.concealed){
    const count=hole.sliding?hole.panels:1,width=(hole.end-hole.start)/count;
    for(let leaf=0;leaf<count;leaf++)patches.push({kind:'door',...hole,start:hole.start+leaf*width,end:hole.start+(leaf+1)*width,leafIndex:leaf,panelCount:count});
  }
  return patches;
}

// Local X runs from wall start to end, Y begins at the structural floor.
// Use one group per visible room face. Both engines must pass that face's SAME
// clipping plane to the existing wall, this veneer and the concealed leaf.
export function createConcealedWallFinish(THREE,{length,height,openings=[],face=1,wallThickness=.11,clippingPlane=null,doorClippingPlane=null,color=FLUTED_WOOD_FINISH.color,offset=0,span=null}={}) {
  const allPatches=concealedWallFinishPlan({length,height,openings});if(span&&(!Number.isFinite(span.start)||!Number.isFinite(span.end)||span.start<0||span.end>length||span.start>=span.end))throw new RangeError('Invalid finish span');
  if(span)for(const o of openings)if(['door','sliding'].includes(o.type)&&o.finish==='concealed'&&(span.start>o.offset*length-o.width/2+1e-7||span.end<o.offset*length+o.width/2-1e-7))throw new RangeError('Finish span must contain every concealed door');
  const patches=span?allPatches.map(p=>({...p,start:Math.max(p.start,span.start),end:Math.min(p.end,span.end)})).filter(p=>p.end>p.start):allPatches,group=new THREE.Group();
  group.name='concealed_wall_finish';group.userData.concealedWallFinish={length,height,face,openingCount:new Set(patches.filter(p=>p.kind==='door').map(p=>p.index)).size,slidingLeafCount:patches.filter(p=>p.kind==='door'&&p.sliding).length};
  if(!patches.length)return group;
  if(!Number.isFinite(offset)||offset<0||offset>.3)throw new RangeError('Invalid finish offset');
  if(![1,-1].includes(face)||!Number.isFinite(wallThickness)||wallThickness<0||wallThickness>1)throw new RangeError('Invalid wall face');
  const base=[],ribs=[],seams=[],doorBase=[],doorRibs=[],pitch=FLUTED_WOOD_FINISH.pitch,sign=face,z=sign*(wallThickness/2+.004+offset);
  const rect=(out,x0,x1,y0,y1,depth,offsetZ)=>{
    if(x1-x0>1e-6&&y1-y0>1e-6)out.push({x:(x0+x1)/2,y:(y0+y1)/2,z:offsetZ,w:x1-x0,h:y1-y0,d:depth});
  };
  for(const patch of patches){
    const gap=patch.kind==='door'?.004:0;
    if(gap)rect(seams,patch.start,patch.end,patch.bottom,patch.top,.006,z-sign*.001);
    const x0=patch.start+gap,x1=patch.end-gap,y0=patch.bottom+gap,y1=patch.top-gap;
    rect(patch.kind==='door'&&doorClippingPlane?doorBase:base,x0,x1,y0,y1,.008,z);
    // Global wall-origin phase keeps the grain continuous across stored doors.
    for(let i=Math.floor(x0/pitch);i*pitch<x1;i++){
      rect(patch.kind==='door'&&doorClippingPlane?doorRibs:ribs,Math.max(x0,i*pitch+.005),Math.min(x1,i*pitch+.005+FLUTED_WOOD_FINISH.ribWidth),y0,y1,FLUTED_WOOD_FINISH.ribDepth,z+sign*(.004+FLUTED_WOOD_FINISH.ribDepth/2));
    }
  }
  const unitIndexed=new THREE.BoxGeometry(1,1,1),unit=unitIndexed.toNonIndexed();unitIndexed.dispose();
  const position=unit.attributes.position,normal=unit.attributes.normal;
  const build=(name,boxes,material)=>{
    if(!boxes.length){material.dispose();return;}
    const vertices=[],normals=[];
    for(const box of boxes)for(let i=0;i<position.count;i++){
      // Each room owns its inward-facing skin. The opposite room's taller
      // cut must not show the back of its veneer through this room's cutaway.
      if(doorClippingPlane&&normal.getZ(i)!==sign)continue;
      vertices.push(position.getX(i)*box.w+box.x,position.getY(i)*box.h+box.y,position.getZ(i)*box.d+box.z);
      normals.push(normal.getX(i),normal.getY(i),normal.getZ(i));
    }
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
    const mesh=new THREE.Mesh(geometry,material);mesh.name=name;mesh.castShadow=true;mesh.receiveShadow=true;group.add(mesh);
  };
  const wood=flutedWoodMaterial(THREE,{color,recess:true});wood.name='wood_concealed_wall';
  const grain=flutedWoodMaterial(THREE,{color});grain.name='wood_concealed_wall_flutes';
  const seam=new THREE.MeshStandardMaterial({color:'#3b332c',roughness:.9});seam.name='concealed_door_reveal';
  for(const material of [wood,grain,seam]){material.clippingPlanes=clippingPlane?[clippingPlane]:[];material.clipShadows=true;}
  if(doorClippingPlane)seam.clippingPlanes=[doorClippingPlane];
  build('continuous_wood_veneer',base,wood);build('continuous_wood_flutes',ribs,grain);build('concealed_door_seams',seams,seam);
  if(doorClippingPlane){
    const leafWood=flutedWoodMaterial(THREE,{color,recess:true}),leafGrain=flutedWoodMaterial(THREE,{color});
    leafWood.name='wood_concealed_wall';leafGrain.name='wood_concealed_wall_flutes';
    for(const material of [leafWood,leafGrain]){material.clippingPlanes=[doorClippingPlane];material.clipShadows=true;}
    build('concealed_door_veneer',doorBase,leafWood);build('concealed_door_flutes',doorRibs,leafGrain);
  }
  unit.dispose();
  return group;
}

// Shared integration contract for both scene engines: one inward-facing veneer
// per room wall, using the room's own clipping plane and canonical opening heights.
export function createRoomConcealedWallFinish(THREE,room,wall,{clippingPlane,doorClippingPlane=null,base=.1,openingHeights=new Map()}={}) {
  const stored=(room.openings||[]).filter(o=>o.wall===wall);
  if(!stored.some(o=>['door','sliding'].includes(o.type)&&(o.finish==='concealed'||o.faceFinish?.style==='concealed')))return null;
  const a=room.points[wall],b=room.points[(wall+1)%room.points.length];
  const length=Math.hypot(b.x-a.x,b.z-a.z),area=room.points.reduce((sum,p,i)=>{const q=room.points[(i+1)%room.points.length];return sum+p.x*q.z-q.x*p.z;},0);
  const openings=stored.map(raw=>{const o=raw.faceFinish?.style==='concealed'?{...raw,height:doorOpeningHeight(room,raw),finish:'concealed'}:raw;return {...o,...(o.height!==undefined?{height:o.height}:o.finish==='concealed'?{height:openingHeights.get(room.id+'::'+room.openings.indexOf(o))??Math.max(.2,room.height-.1)}:o.type==='sliding'?{height:Math.max(.2,room.height-.12)}:o.type==='glazing'?{height:Math.max(.2,room.height-.1)}:{})};});
  const local=stored.find(o=>o.faceFinish)?.faceFinish;
  const group=createConcealedWallFinish(THREE,{length,height:room.height,openings,face:area>=0?1:-1,clippingPlane,doorClippingPlane,...(local?{color:local.color??FLUTED_WOOD_FINISH.color,offset:local.offset??0,span:local.span??null}:{})});
  group.position.set(a.x,base,a.z);group.rotation.y=-Math.atan2(b.z-a.z,b.x-a.x);
  group.traverse(node=>{if(node.isMesh)node.userData={type:'room',id:room.id,wall,roomSurface:true,concealedWallFinish:true};});
  return group;
}
