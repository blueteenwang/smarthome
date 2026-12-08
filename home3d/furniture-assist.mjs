// Room-local, metre-based editing aids. No scene, API or persistence ownership.
import {footprintInRoom,footprintsOverlap} from './device-presentation.mjs';

const EPS=1e-7, GAP=.04;
const finite=Number.isFinite;
const rounded=n=>Math.round(n*1000)/1000;
const point=p=>({x:p.x,z:p.z});
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const anchor=shape=>shape.anchor||shape;
const solid=shape=>shape.model!=='rug'&&!(shape.model==null&&/_rug$/.test(shape.key||''))&&!shape.passThrough;

function check({room,shape,others=[],doors=[]}) {
  if(!room||!Array.isArray(room.points)||room.points.length<3||room.points.length>32||
      room.points.some(p=>!finite(p.x)||!finite(p.z))||!finite(room.height)||
      !shape||!['x','z','width','depth','rotation','bottom','top'].every(k=>finite(shape[k]))||
      shape.width<=0||shape.depth<=0||shape.bottom>shape.top||
      !finite(anchor(shape).x)||!finite(anchor(shape).z)||
      !Array.isArray(others)||others.length>101||!Array.isArray(doors)||doors.length>32)
    throw Error('家具或空间尺寸无效');
}

function corners(shape) {
  const angle=-shape.rotation*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
  return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,z])=>({
    x:shape.x+x*shape.width/2*c-z*shape.depth/2*s,
    z:shape.z+x*shape.width/2*s+z*shape.depth/2*c,
  }));
}
function bounds(shape) {
  const ps=corners(shape),xs=ps.map(p=>p.x),zs=ps.map(p=>p.z);
  return {minX:Math.min(...xs),maxX:Math.max(...xs),minZ:Math.min(...zs),maxZ:Math.max(...zs)};
}
function moved(shape,position) {
  const from=anchor(shape);
  const dx=position.x-from.x,dz=position.z-from.z;
  return {...shape,x:shape.x+dx,z:shape.z+dz,anchor:point(position),
    ...(Array.isArray(shape.parts)?{parts:shape.parts.map(part=>({...part,x:part.x+dx,z:part.z+dz}))}:{})};
}
const neighbors=(shape,others)=>others.filter(other=>other!==shape&&(!shape.id||other.id!==shape.id));

function solidOverlap(a,b) {
  if(!footprintsOverlap(a,b))return false;
  // Match the scene's broad/narrow phases. A compound cabinet's empty corner
  // is available only when both live shapes provide actual mesh bounds.
  if(!a.parts?.length||!b.parts?.length)return true;
  return a.parts.some(part=>b.parts.some(other=>footprintsOverlap(part,other)));
}

/** Final legality is independent of snapping: callers keep the existing scene check too. */
export function furnitureConflict({room,shape,others=[],doors=[]}) {
  check({room,shape,others,doors});
  if(shape.bottom<-.001||shape.top>room.height+.02||!footprintInRoom(shape,room))
    return {kind:'boundary',shape};
  const door=doors.find(other=>footprintsOverlap(shape,other));
  if(door)return {kind:'door',id:door.id,shape:door};
  if(solid(shape)) {
    const other=neighbors(shape,others).find(other=>solid(other)&&solidOverlap(shape,other));
    if(other)return {kind:'furniture',id:other.id,shape:other};
  }
  return null;
}

function walls(room,shape) {
  const area=room.points.reduce((sum,p,i)=>{const q=room.points[(i+1)%room.points.length];return sum+p.x*q.z-q.x*p.z;},0);
  const sign=area>0?1:-1,ps=corners(shape),result=[];
  for(let i=0;i<room.points.length;i++) {
    const a=room.points[i],b=room.points[(i+1)%room.points.length],dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);
    if(length<EPS)continue;
    const normal={x:-dz/length*sign,z:dx/length*sign};
    const values=ps.map(p=>(p.x-a.x)*normal.x+(p.z-a.z)*normal.z),gap=Math.min(...values);
    const edge=ps.filter((_,index)=>Math.abs(values[index]-gap)<1e-6);
    const from={x:edge.reduce((v,p)=>v+p.x,0)/edge.length,z:edge.reduce((v,p)=>v+p.z,0)/edge.length};
    const to={x:from.x-normal.x*gap,z:from.z-normal.z*gap};
    const t=((to.x-a.x)*dx+(to.z-a.z)*dz)/(length*length);
    if(t<0||t>1)continue;
    result.push({gap,normal,from,to,kind:'wall'});
  }
  return result;
}


function projectToSegment(p,a,b) {
  const dx=b.x-a.x,dz=b.z-a.z,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/(dx*dx+dz*dz)));
  return {x:a.x+dx*t,z:a.z+dz*t};
}
function furnitureSpacing(shape,others) {
  if(!solid(shape))return null;
  const own=corners(shape);let nearest=null;
  for(const other of neighbors(shape,others)) {
    if(!solid(other)||Math.min(shape.top,other.top)<=Math.max(shape.bottom,other.bottom)||footprintsOverlap(shape,other))continue;
    const ps=corners(other);
    for(let i=0;i<4;i++)for(let j=0;j<4;j++) {
      const a=own[i],b=own[(i+1)%4],c=ps[j],d=ps[(j+1)%4];
      for(const [from,to] of [[a,projectToSegment(a,c,d)],[b,projectToSegment(b,c,d)],
          [projectToSegment(c,a,b),c],[projectToSegment(d,a,b),d]]) {
        const gap=distance(from,to);
        if(!nearest||gap<nearest.distance)nearest={from,to,kind:'distance',targetId:other.id,distance:gap};
      }
    }
  }
  return nearest&&{...nearest,distance:rounded(nearest.distance)};
}

function alignments(shape,others,tolerance) {
  const result=[],own=bounds(shape),a=anchor(shape);
  for(const other of neighbors(shape,others)) {
    if(!solid(other))continue;
    const b=bounds(other);
    for(const axis of ['x','z']) {
      const key=axis.toUpperCase(),ownMid=(own['min'+key]+own['max'+key])/2,otherMid=(b['min'+key]+b['max'+key])/2;
      const pairs=[[otherMid,ownMid],[b['min'+key],own['min'+key]],[b['max'+key],own['max'+key]],
        [b['min'+key]-GAP,own['max'+key]],[b['max'+key]+GAP,own['min'+key]]];
      for(const [target,value] of pairs) {
        const delta=target-value;
        if(Math.abs(delta)>tolerance+EPS)continue;
        result.push({position:{...point(a),[axis]:a[axis]+delta},guide:{from:{...point(other),[axis]:target},to:{...point(shape),[axis]:target},kind:'align',axis},cost:Math.abs(delta)});
      }
    }
  }
  return result;
}

/** Snap a drag anchor without changing angle, scale or any neighboring object. */
export function snapFurniture({room,shape,others=[],doors=[],point:raw,enabled=true,tolerance=.18}) {
  check({room,shape,others,doors});
  if(!raw||!finite(raw.x)||!finite(raw.z)||!finite(tolerance)||tolerance<0||tolerance>1)throw Error('家具位置无效');
  const position=point(raw),candidate=moved(shape,position),attempts=[],stationary=[];
  if(enabled) {
    for(const wall of walls(room,candidate))if(Math.abs(wall.gap-GAP)<=tolerance+EPS) {
      const delta=GAP-wall.gap;
      attempts.push({position:{x:position.x+wall.normal.x*delta,z:position.z+wall.normal.z*delta},guide:wall,cost:Math.abs(delta)});
    }
    const aligned=alignments(candidate,others,tolerance);
    // Already aligned axes are guides, not movements which can swallow a wall snap.
    stationary.push(...aligned.filter(attempt=>attempt.cost<=EPS));
    attempts.push(...aligned.filter(attempt=>attempt.cost>EPS));
  }
  // A nearby wall defines the limiting position. Keep its orthogonal anchor
  // unchanged rather than letting a farther object's projected axis take over.
  attempts.sort((a,b)=>Number(a.guide.kind!=='wall')-Number(b.guide.kind!=='wall')||a.cost-b.cost);
  let chosen=null;
  for(const attempt of attempts) {
    const p={x:rounded(attempt.position.x),z:rounded(attempt.position.z)};
    if(!furnitureConflict({room,shape:moved(shape,p),others,doors})) {chosen={...attempt,position:p};break;}
  }
  const result=chosen?.position||position,placed=moved(shape,result);
  const conflict=furnitureConflict({room,shape:placed,others,doors});
  const nearest=walls(room,placed).filter(w=>w.gap>=0).sort((a,b)=>a.gap-b.gap)[0];
  const guides=[];
  if(chosen)guides.push({...chosen.guide,from:point(chosen.guide.from),to:point(chosen.guide.to)});
  for(const axis of ['x','z'])if(Math.abs(result[axis]-position[axis])<=EPS&&chosen?.guide.axis!==axis){
    const aligned=stationary.find(attempt=>attempt.guide.axis===axis);
    if(aligned)guides.push({...aligned.guide,from:point(aligned.guide.from),to:point(aligned.guide.to)});
  }
  if(nearest)guides.push({from:nearest.from,to:nearest.to,kind:'distance',distance:rounded(nearest.gap)});
  const spacing=furnitureSpacing(placed,others);if(spacing)guides.push(spacing);
  const reason=conflict?.kind==='door'?'此位置挡住门口':conflict?.kind==='furniture'?'此位置与家具重叠':conflict?'此位置超出空间':'';
  return {position:result,snapped:Boolean(chosen),kind:chosen?.guide.kind||'none',guides,valid:!conflict,conflict,
    message:reason||(chosen?.guide.kind==='wall'?'已贴近墙面':chosen?'已对齐':nearest?`距墙 ${rounded(nearest.gap)} 米`:'')};
}

/** Bounded duplicate search using the selected object's current live footprint.
 * The caller supplies doorClearances(room) and commits the actual cloned model
 * only after its existing scene legality check. No input layout is modified.
 */
export function findDuplicatePlacement({room,shape,others=[],doors=[],origin=anchor(shape)}) {
  check({room,shape,others,doors});
  if(!origin||!finite(origin.x)||!finite(origin.z))throw Error('复制位置无效');
  const b=bounds(shape),width=b.maxX-b.minX+GAP*2,depth=b.maxZ-b.minZ+GAP*2;
  const positions=[];
  for(const [x,z] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]])positions.push({x:origin.x+x*width,z:origin.z+z*depth});
  const xs=room.points.map(p=>p.x),zs=room.points.map(p=>p.z),minX=Math.min(...xs),maxX=Math.max(...xs),minZ=Math.min(...zs),maxZ=Math.max(...zs);
  const step=Math.max(.12,(maxX-minX)/32,(maxZ-minZ)/32);
  for(let x=minX;x<=maxX+EPS;x+=step)for(let z=minZ;z<=maxZ+EPS;z+=step)positions.push({x,z});
  positions.sort((a,b)=>distance(a,origin)-distance(b,origin));
  // The selected object remains an obstacle for its duplicate, even though a
  // normal drag omits itself from collision checks.
  const source={...shape,id:undefined},obstacles=[...neighbors(shape,others),source];
  const duplicate={...shape,id:'duplicate-candidate'};
  for(const p of positions) {
    const position={x:rounded(p.x),z:rounded(p.z)};
    if(distance(position,anchor(shape))<GAP)continue;
    if(!furnitureConflict({room,shape:moved(duplicate,position),others:obstacles,doors}))return {position};
  }
  return null;
}
