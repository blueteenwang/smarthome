import {windowOpeningMetrics} from './window-opening-metrics.mjs';
import {updateWallSectionCaps} from './shared-wall-render.mjs';
import * as LayoutModule from '../home-layout-model.js';

// Architectural floor top shared by the fallback and plan renderers. The footprint
// changes neither the room boundary nor the physical window plane.
export const BAY_WINDOW_BASE=.11;
const G=()=>globalThis.HomeLayout||LayoutModule.default;
export function bayWindowMetrics(room,opening){
  if(!opening?.bay)return null;
  const footprint=G().openingBayFootprint(room,opening),a=footprint[0],b=footprint[1],d=footprint[3];
  const width=Math.hypot(b.x-a.x,b.z-a.z),depth=opening.bay.depth,top=opening.type==='window'?(opening.height!==undefined?windowOpeningMetrics(room,opening).top:Math.min(2.05,room.height-.1)):room.height-.1;
  return {footprint,width,depth,sill:opening.bay.sill,top,height:top-opening.bay.sill,
    center:{x:(a.x+b.x)/2,z:(a.z+b.z)/2},normal:{x:(d.x-a.x)/depth,z:(d.z-a.z)/depth},angle:Math.atan2(b.z-a.z,b.x-a.x)};
}
/** An owned architectural surface, not a cabinet or a second device. Leave the
 * existing lower wall's inner face intact and meet it without coplanar caps. */
export function createBayWindowPlatform(T,room,opening,{base=BAY_WINDOW_BASE,clippingPlane=null}={}){
  const spec=bayWindowMetrics(room,opening);if(!spec)return null;
  const root=new T.Group();root.name='bay_window_platform';root.userData={type:'room',id:room.id,wall:opening.wall,openingIndex:room.openings?.indexOf(opening),roomSurface:true,bayWindowPlatform:true};
  const wallHalf=.055,depth=Math.max(.001,spec.depth-wallHalf),cap=Math.min(.025,spec.sill/4);
  root.position.set(spec.center.x+spec.normal.x*(spec.depth+wallHalf)/2,base,spec.center.z+spec.normal.z*(spec.depth+wallHalf)/2);root.rotation.y=-spec.angle;
  const material=(color,roughness)=>new T.MeshStandardMaterial({color,roughness,metalness:0,...(clippingPlane?{clippingPlanes:[clippingPlane],clipShadows:true}:{})});
  for(const [name,height,y,finish] of [['bay_stone_base',spec.sill-cap,(spec.sill-cap)/2,material('#d4d0c7',.7)],['bay_stone_sill',cap,spec.sill-cap/2,material('#e9e5dd',.42)]]){
    const mesh=new T.Mesh(new T.BoxGeometry(spec.width,height,depth),finish);mesh.name=name;mesh.position.y=y;mesh.castShadow=true;mesh.receiveShadow=true;mesh.userData={...root.userData};root.add(mesh);
  }
  if(clippingPlane){
    const capMaterial=material('#e9e5dd',.42);capMaterial.clippingPlanes=[];capMaterial.clipShadows=false;
    const capMesh=new T.Mesh(new T.PlaneGeometry(spec.width,depth),capMaterial);capMesh.name='bay_cut_section';capMesh.rotation.x=-Math.PI/2;capMesh.receiveShadow=true;capMesh.userData={...root.userData,bayCutSection:true};root.add(capMesh);
    root.baySectionCap={cap:capMesh,plane:clippingPlane,bottom:base,top:base+spec.sill};updateWallSectionCaps([root.baySectionCap]);
  }
  root.userData.bayFootprint=spec.footprint.map(p=>({...p}));return root;
}

export function bayWindowPointBlocked(point,footprint,radius=.18){
  if(!footprint?.length)return false;
  if(G().inside(point,footprint))return true;
  return footprint.some((a,i)=>{const b=footprint[(i+1)%footprint.length],dx=b.x-a.x,dz=b.z-a.z,length=dx*dx+dz*dz,t=length?Math.max(0,Math.min(1,((point.x-a.x)*dx+(point.z-a.z)*dz)/length)):0;return Math.hypot(point.x-a.x-dx*t,point.z-a.z-dz*t)<radius;});
}

// Positive-area convex footprint intersection. Touching faces may meet; they
// do not justify inventing a collision or moving an existing object.
export function bayWindowOverlapsBox(footprint,box){
  return bayWindowOverlapsPolygon(footprint,[{x:box.min.x,z:box.min.z},{x:box.max.x,z:box.min.z},{x:box.max.x,z:box.max.z},{x:box.min.x,z:box.max.z}]);
}
export function bayWindowOverlapsPolygon(footprint,other){
  for(const polygon of [footprint,other])for(let i=0;i<polygon.length;i++){
    const a=polygon[i],b=polygon[(i+1)%polygon.length],axis={x:-(b.z-a.z),z:b.x-a.x};
    const project=points=>points.map(p=>p.x*axis.x+p.z*axis.z),x=project(footprint),y=project(other);
    if(Math.min(Math.max(...x),Math.max(...y))-Math.max(Math.min(...x),Math.min(...y))<=1e-7)return false;
  }
  return true;
}

// A wide open passage can retain a usable strip beside a corner bay. Restrict
// the intersection to its actual opening, not the door helper's jamb margin.
export function bayWindowPassageClearWidth(footprints,clearance,width){
  const angle=-(clearance.rotation||0)*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle),intervals=[];
  for(const footprint of Array.isArray(footprints[0])?footprints:[footprints]){
    let polygon=footprint.map(p=>({x:(p.x-clearance.x)*c+(p.z-clearance.z)*s,z:-(p.x-clearance.x)*s+(p.z-clearance.z)*c}));
    for(const [axis,bound,sign] of [['x',-width/2,1],['x',width/2,-1],['z',-clearance.depth/2,1],['z',clearance.depth/2,-1]]){
      const input=polygon;polygon=[];
      for(let i=0;i<input.length;i++){
        const a=input[i],b=input[(i+1)%input.length],u=sign*(a[axis]-bound),v=sign*(b[axis]-bound);
        if(u>=0)polygon.push(a);
        if(u*v<0){const t=u/(u-v);polygon.push({x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t});}
      }
    }
    if(polygon.length<3||Math.abs(polygon.reduce((sum,p,i)=>{const q=polygon[(i+1)%polygon.length];return sum+p.x*q.z-q.x*p.z;},0))<1e-9)continue;
    intervals.push([Math.min(...polygon.map(p=>p.x)),Math.max(...polygon.map(p=>p.x))]);
  }
  let cursor=-width/2,clear=0;
  for(const [start,end] of intervals.sort((a,b)=>a[0]-b[0])){clear=Math.max(clear,start-cursor);cursor=Math.max(cursor,end);}
  return Math.max(clear,width/2-cursor);
}
