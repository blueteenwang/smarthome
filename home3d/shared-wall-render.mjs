import * as LayoutModule from '../home-layout-model.js';
const G=()=>globalThis.HomeLayout||LayoutModule.default,EPS=1e-6;
const distance=(a,b,p)=>Math.abs((b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x))/Math.max(EPS,Math.hypot(b.x-a.x,b.z-a.z));
function line(room,index){const a=G().localToWorld(room,room.points[index]),b=G().localToWorld(room,room.points[(index+1)%room.points.length]),length=Math.hypot(b.x-a.x,b.z-a.z);return {a,b,length,u:{x:(b.x-a.x)/length,z:(b.z-a.z)/length}};}
function clipAlong(points,e,start,end){let out=points;for(const [bound,sign]of [[start,1],[end,-1]]){const input=out;out=[];const value=p=>sign*((p.x-e.a.x)*e.u.x+(p.z-e.a.z)*e.u.z-bound);for(let i=0;i<input.length;i++){const p=input[i],q=input[(i+1)%input.length],a=value(p),b=value(q);if(a>=-EPS)out.push(p);if((a>EPS&&b< -EPS)||(a< -EPS&&b>EPS)){const t=a/(a-b);out.push({x:p.x+(q.x-p.x)*t,z:p.z+(q.z-p.z)*t});}}}return out;}
// Conservative area check on the actual complete plan; no floor polygon is moved.
function addsFloorCoverage(T,plan,roomId,footprint,original){
 const rooms=new Map();for(const segment of plan?.segments||[]){if(segment.roomId===roomId)continue;if(!rooms.has(segment.roomId))rooms.set(segment.roomId,new Map());const walls=rooms.get(segment.roomId),old=walls.get(segment.wall);if(!old||segment.start<old.start)walls.set(segment.wall,segment);}
 const triangles=polygon=>T.ShapeUtils.triangulateShape(polygon.map(p=>new T.Vector2(p.x,p.z)),[]).map(ids=>ids.map(i=>polygon[i]));
 const area=ps=>Math.abs(ps.reduce((s,p,i)=>{const q=ps[(i+1)%ps.length];return s+p.x*q.z-q.x*p.z;},0))/2;
 const overlap=(a,b)=>{let out=a;const signed=b.reduce((s,p,i)=>{const q=b[(i+1)%b.length];return s+p.x*q.z-q.x*p.z;},0),sign=Math.sign(signed);for(let i=0;i<b.length;i++){const p=b[i],q=b[(i+1)%b.length],side=x=>sign*((q.x-p.x)*(x.z-p.z)-(q.z-p.z)*(x.x-p.x)),input=out;out=[];for(let j=0;j<input.length;j++){const x=input[j],y=input[(j+1)%input.length],sx=side(x),sy=side(y);if(sx>=-EPS)out.push(x);if((sx>EPS&&sy< -EPS)||(sx< -EPS&&sy>EPS)){const k=sx/(sx-sy);out.push({x:x.x+(y.x-x.x)*k,z:x.z+(y.z-x.z)*k});}}}return out.length>=3?area(out):0;};
 const next=triangles(footprint),prior=triangles(original);for(const walls of rooms.values()){const polygon=[...walls.entries()].sort((a,b)=>a[0]-b[0]).map(([,s])=>s.p0);if(polygon.length<3)continue;const floor=triangles(polygon),sum=parts=>parts.reduce((n,t)=>n+floor.reduce((v,f)=>v+overlap(t,f),0),0);if(sum(next)>sum(prior)+1e-6)return true;}return false;
}
function cloneMaterial(source,plane,color){const result=source.clone();result.clippingPlanes=plane?[plane]:source.clippingPlanes;result.clipShadows=source.clipShadows;if(color)result.color.set(color);return result;}
/** Keep a real horizontal cut face on a GPU-clipped prism. Shader clipping alone
 * removes the original top and exposes a hollow black strip between its faces.
 * Each cap belongs to one vertical wall section, so a doorway is never filled. */
export function updateWallSectionCaps(sections=[]){let changed=false;for(const section of sections){const {cap,plane,bottom,top}=section;if(!cap||!plane)continue;const height=plane.constant,visible=height>bottom+EPS&&height<top-EPS;if(cap.visible!==visible){cap.visible=visible;changed=true;}if(visible){const y=height-bottom-.0001;if(Math.abs(cap.position.y-y)>EPS){cap.position.y=y;changed=true;}}}return changed;}
/** Refinish only real vertical full-height passage reveals. Geometry and clear
 * aperture stay identical; this is not an additional post, plate or wall. */
export function applyCasingRevealMaterials(T,{geometry,materials,room,index}={}){
 const openings=(room?.openings||[]).filter(o=>o.wall===index&&o.type==='passage'&&o.casing?.style==='dark_steel');
 if(!openings.length||!geometry?.attributes?.position)return materials;
 const a=room.points[index],b=room.points[(index+1)%room.points.length],length=Math.hypot(b.x-a.x,b.z-a.z);if(length<EPS)return materials;
 const ux=(b.x-a.x)/length,uz=(b.z-a.z)/length,position=geometry.attributes.position,indices=geometry.index,count=indices?indices.count:position.count,groups=geometry.groups.map(g=>({...g})),wasArray=Array.isArray(materials),result=wasArray?[...materials]:[materials],newIds=new Map(),assigned=[];
 const vertex=i=>{const id=indices?indices.getX(i):i;return{x:position.getX(id),y:position.getY(id),z:position.getZ(id)};};
 for(let i=0;i<count;i+=3){const points=[vertex(i),vertex(i+1),vertex(i+2)],p=points[0],q=points[1],r=points[2],ab={x:q.x-p.x,y:q.y-p.y,z:q.z-p.z},ac={x:r.x-p.x,y:r.y-p.y,z:r.z-p.z},nx=ab.y*ac.z-ab.z*ac.y,ny=ab.z*ac.x-ab.x*ac.z,nz=ab.x*ac.y-ab.y*ac.x,norm=Math.hypot(nx,ny,nz),old=wasArray?(groups.find(g=>i>=g.start&&i<g.start+g.count)?.materialIndex??0):0;
  let id=old;
  if(norm>EPS&&Math.abs(ny)/norm<.0001&&Math.abs(nx*ux+nz*uz)/norm>.9999){
   const along=points.map(v=>(v.x-a.x)*ux+(v.z-a.z)*uz),opening=openings.find(o=>[o.offset*length-o.width/2,o.offset*length+o.width/2].some(t=>along.every(v=>Math.abs(v-t)<.00005)));
   if(opening){const color=opening.casing.color||'#424648';if(!newIds.has(color)){const source=result[old]||result[0],metal=new T.MeshStandardMaterial({color,metalness:.72,roughness:.3,clippingPlanes:source.clippingPlanes,clipShadows:source.clipShadows});metal.name='opening_casing_metal_reveal';metal.userData={openingCasing:true,casingReveal:true,furnitureFinish:false};newIds.set(color,result.length);result.push(metal);}id=newIds.get(color);}
  }
  assigned.push(id);
 }
 if(!newIds.size)return materials;
 geometry.clearGroups();let begin=0,last=assigned[0],size=0;for(let i=0;i<assigned.length;i++){const id=assigned[i];if(id!==last){geometry.addGroup(begin,size,last);begin=i*3;size=0;last=id;}size+=3;}if(size)geometry.addGroup(begin,size,last);return result;
}
/** One physical prism for each owned shared interval. Inputs stay immutable. */
export function wallSectionMeshes(T,{room,index,start,end,bottom,top,material,sharedPlan,roomColors,clippingPlaneForShared,base=.1}={}){
 if(end-start<.01||top-bottom<.01)return [];
 const e=line(room,index),sections=sharedPlan?.segments?.filter(s=>s.roomId===room.id&&s.wall===index)||[],pairs=new Map((sharedPlan?.pairs||[]).map(p=>[p.id,p])),result=[];
 const finish=(geometry,lo,hi,pair=null,footprint=null)=>{let materials=cloneMaterial(material,pair&&clippingPlaneForShared?.(pair));
  if(pair){const peer=[pair.a,pair.b].find(p=>p.roomId!==room.id||p.wall!==index),peerColor=roomColors?.get?.(peer.roomId);if(peerColor){const second=cloneMaterial(material,clippingPlaneForShared?.(pair),peerColor);materials=[materials,second];geometry.clearGroups();const positions=geometry.attributes.position,normals=geometry.attributes.normal;let last=-1,begin=0,count=0;for(let i=0;i<positions.count;i+=3){const world=G().localToWorld(room,{x:(positions.getX(i)+positions.getX(i+1)+positions.getX(i+2))/3,z:(positions.getZ(i)+positions.getZ(i+1)+positions.getZ(i+2))/3});const own=[pair.a,pair.b].find(p=>p.roomId===room.id&&p.wall===index);const id=Math.abs(normals.getY(i))<.5&&distance(peer.p0,peer.p1,world)<distance(own.p0,own.p1,world)-EPS?1:0;if(id!==last&&count){geometry.addGroup(begin,count,last);begin=i;count=0;}last=id;count+=3;}if(count)geometry.addGroup(begin,count,last);}}
  materials=applyCasingRevealMaterials(T,{geometry,materials,room,index});
  const mesh=new T.Mesh(geometry,materials);mesh.position.y=lo+base;mesh.castShadow=true;mesh.receiveShadow=true;mesh.userData={type:'room',id:room.id,wall:index,roomSurface:true,...(pair?{sharedWall:pair.id,sharedSources:[pair.a,pair.b].map(p=>({roomId:p.roomId,wall:p.wall}))}:{})};if(footprint?.length>=3){const plane=Array.isArray(materials)?materials[0].clippingPlanes?.[0]:materials.clippingPlanes?.[0];if(plane){const shape=new T.Shape();footprint.forEach((p,i)=>i?shape.lineTo(p.x,-p.z):shape.moveTo(p.x,-p.z));shape.closePath();const capMaterial=material.clone();capMaterial.clippingPlanes=[];capMaterial.clipShadows=false;const cap=new T.Mesh(new T.ShapeGeometry(shape),capMaterial);cap.name='wall_cut_section';cap.rotation.x=-Math.PI/2;cap.receiveShadow=true;cap.userData={type:'room',id:room.id,wall:index,roomSurface:true,wallCutSection:true};mesh.add(cap);mesh.wallSectionCap={cap,plane,bottom:lo+base,top:hi+base};updateWallSectionCaps([mesh.wallSectionCap]);}}result.push(mesh);
 };
 const solid=(s,t,lo,hi)=>{
  if(t-s<.01||hi-lo<.01)return;
  const n={x:-e.u.z,z:e.u.x},at=(v,w)=>({x:e.a.x+e.u.x*v+n.x*w,z:e.a.z+e.u.z*v+n.z*w});
  const profile=v=>{for(const pair of pairs.values()){
    if(hi>pair.height+EPS)continue;
    const side=[pair.a,pair.b].find(x=>x.roomId===room.id&&x.wall===index);if(!side||Math.min(Math.abs(v-side.start),Math.abs(v-side.end))>EPS)continue;
    const values=[];for(let i=0;i<pair.footprint.length;i++){const a=pair.footprint[i],b=pair.footprint[(i+1)%pair.footprint.length],ta=(a.x-e.a.x)*e.u.x+(a.z-e.a.z)*e.u.z,tb=(b.x-e.a.x)*e.u.x+(b.z-e.a.z)*e.u.z;
      if(Math.abs(ta-v)<EPS)values.push((a.x-e.a.x)*n.x+(a.z-e.a.z)*n.z);
      if((ta-v)*(tb-v)<0){const k=(v-ta)/(tb-ta),p={x:a.x+(b.x-a.x)*k,z:a.z+(b.z-a.z)*k};values.push((p.x-e.a.x)*n.x+(p.z-e.a.z)*n.z);}}
    if(values.length>=2)return [Math.max(-.055,Math.min(...values)),Math.min(.055,Math.max(...values)),Math.min(...values),Math.max(...values)];
  }return null;};
  // A shared-wall end already defines the physical outer width. Taper only the
  // adjoining solid segment; never extend an opening or the shared owner prism.
  const rows=[{v:s,width:[-.055,.055]}],ps=profile(s),pt=profile(t),taper=Math.min(.11,(t-s)/3);
  const bounded=p=>{const sign=Math.sign(room.points.reduce((sum,a,i)=>{const b=room.points[(i+1)%room.points.length];return sum+a.x*b.z-b.x*a.z;},0));return sign>0?[p[2],p[1]]:[p[0],p[3]];};
  if(ps){rows[0].width=bounded(ps);rows.push({v:s+taper,width:[-.055,.055]});}
  if(pt)rows.push({v:t-taper,width:[-.055,.055]});rows.push({v:t,width:pt?bounded(pt):[-.055,.055]});
  // When two measured shared prisms bound a short solid connector, their
  // room-facing edges define the same wall run. Returning that face to the
  // nominal half-thickness between the ends would create a vertical pilaster.
  // Only shrink the interior face; retain exterior tapers and the floor guard.
  if(ps&&pt){const sign=Math.sign(room.points.reduce((sum,a,i)=>{const b=room.points[(i+1)%room.points.length];return sum+a.x*b.z-b.x*a.z;},0)),inside=sign>0?1:0,a=bounded(ps)[inside],b=bounded(pt)[inside];for(const row of rows){const width=a+(b-a)*(row.v-s)/(t-s);row.width[inside]=sign>0?Math.min(row.width[inside],width):Math.max(row.width[inside],width);}}
  const original=[at(s,.055),at(t,.055),at(t,-.055),at(s,-.055)];
  let footprint=[...rows.map(r=>at(r.v,r.width[1])),...rows.slice().reverse().map(r=>at(r.v,r.width[0]))];
  const signed=room.points.reduce((sum,a,i)=>{const b=room.points[(i+1)%room.points.length];return sum+a.x*b.z-b.x*a.z;},0),sign=Math.sign(signed);
  const corner=(isStart)=>{
    // A nominal miter is a bilateral contract: its neighbouring end must also
    // be solid at this height. Shared prisms keep their original square end.
    const neighbor=isStart?(index+room.points.length-1)%room.points.length:(index+1)%room.points.length,neighborLine=line(room,neighbor),neighborAt=isStart?neighborLine.length:0;
    const neighborSection=sharedPlan?.segments?.find(section=>section.roomId===room.id&&section.wall===neighbor&&neighborAt>=section.start-EPS&&neighborAt<=section.end+EPS);
    const neighborPair=pairs.get(neighborSection?.sharedId);
    if(neighborPair&&lo<neighborPair.height-EPS)return;
    const vertex=isStart?index:(index+1)%room.points.length,prev=line(room,(vertex+room.points.length-1)%room.points.length),next=line(room,vertex),cross=prev.u.x*next.u.z-prev.u.z*next.u.x;
    if(cross*sign<=.05)return;const p=next.a,outer=u=>({x:u.z*sign*.055,z:-u.x*sign*.055}),a=outer(prev.u),b=outer(next.u),den=cross;
    const dx=b.x-a.x,dz=b.z-a.z,k=(dx*next.u.z-dz*next.u.x)/den,m={x:p.x+a.x+prev.u.x*k,z:p.z+a.z+prev.u.z*k};
    if(Math.hypot(m.x-p.x,m.z-p.z)>Math.min(.22,(t-s)/2))return;
    // Only the exterior vertex is changed. Existing interior wall coverage stays.
    const target=sign>0?(isStart?footprint.length-1:rows.length):(isStart?0:rows.length-1);footprint[target]=m;const innerTarget=sign>0?(isStart?0:rows.length-1):(isStart?footprint.length-1:rows.length);footprint[innerTarget]={x:2*p.x-m.x,z:2*p.z-m.z};
  };
  if(s<EPS&&!ps)corner(true);if(Math.abs(t-e.length)<EPS&&!pt)corner(false);
  if(addsFloorCoverage(T,sharedPlan,room.id,footprint,original))footprint=original;
  footprint=footprint.map(p=>G().worldToLocal(room,p));const shape=new T.Shape();footprint.forEach((p,i)=>i?shape.lineTo(p.x,-p.z):shape.moveTo(p.x,-p.z));shape.closePath();const geometry=new T.ExtrudeGeometry(shape,{depth:hi-lo,bevelEnabled:false,steps:1});geometry.rotateX(-Math.PI/2);finish(geometry,lo,hi,null,footprint);
 };
 for(const section of sections.length?sections:[{start:0,end:e.length,role:'solid'}]){const s=Math.max(start,section.start),t=Math.min(end,section.end);if(t-s<.01)continue;const pair=pairs.get(section.sharedId);if(!pair){solid(s,t,bottom,top);continue;}
  if(top>pair.height)solid(s,t,Math.max(bottom,pair.height),top);
  const hi=Math.min(top,pair.height);if(section.role!=='owner'||hi-bottom<.01)continue;
  const footprint=clipAlong(pair.footprint,e,s,t);if(footprint.length<3)continue;const shape=new T.Shape();footprint.map(p=>G().worldToLocal(room,p)).forEach((p,i)=>i?shape.lineTo(p.x,-p.z):shape.moveTo(p.x,-p.z));shape.closePath();const geometry=new T.ExtrudeGeometry(shape,{depth:hi-bottom,bevelEnabled:false,steps:1});geometry.rotateX(-Math.PI/2);finish(geometry,bottom,hi,pair,footprint.map(p=>G().worldToLocal(room,p)));
 }
 return result;
}
/** Move a unique visual leaf into the common wall's midplane, not into either room. */
export function sharedOpeningShift(room,index,offset,sharedPlan){const e=line(room,index),t=offset*e.length,pair=(sharedPlan?.pairs||[]).find(p=>[p.a,p.b].some(s=>s.roomId===room.id&&s.wall===index&&t>=s.start-EPS&&t<=s.end+EPS));if(!pair)return null;const peer=[pair.a,pair.b].find(s=>s.roomId!==room.id||s.wall!==index),p={x:e.a.x+e.u.x*t,z:e.a.z+e.u.z*t},dx=peer.p1.x-peer.p0.x,dz=peer.p1.z-peer.p0.z,u=((p.x-peer.p0.x)*dx+(p.z-peer.p0.z)*dz)/(dx*dx+dz*dz);return {x:(peer.p0.x+dx*u-p.x)/2,z:(peer.p0.z+dz*u-p.z)/2};}
