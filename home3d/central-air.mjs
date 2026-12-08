import {applianceVisualState} from './device-visual-motion.mjs';

export const CENTRAL_AIR=Object.freeze({kind:'duct_ac',width:1.5,depth:.18,bottom:-.08,top:.08,front:'+z'});
const AIR_COLORS=Object.freeze({cool:0xa5e9ff,heat:0xffcf98,dry:0xa6c5c8,fan:0xb6cec3,unknown:0xaab9bf});

function grilleGeometry(THREE) {
  const positions=[],normals=[],cache=new Map();
  const bar=(w,h,d,x,y,z)=>{
    const key=[w,h,d].join('/');
    if(!cache.has(key)){const indexed=new THREE.BoxGeometry(w,h,d),geometry=indexed.toNonIndexed();indexed.dispose();cache.set(key,geometry)}
    const geometry=cache.get(key),p=geometry.attributes.position,n=geometry.attributes.normal;
    for(let i=0;i<p.count;i++){positions.push(p.getX(i)+x,p.getY(i)+y,p.getZ(i)+z);normals.push(n.getX(i),n.getY(i),n.getZ(i))}
  };
  for(const y of [-.045,-.015,.015,.045])bar(1.46,.006,.04,0,y,.058);
  for(let i=0;i<32;i++)bar(.003,.122,.012,-.70+i*1.4/31,0,.072);
  for(const geometry of cache.values())geometry.dispose();
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));return geometry;
}

// The frame is an installation anchor, not a complete AC unit or a real window.
export function createCentralAir(THREE,{entity,now=Date.now(),maxAgeMs=60000,color=0xe8e8e4}={}) {
  const root=new THREE.Group(),frame=new THREE.MeshStandardMaterial({color,roughness:.36,metalness:.04}),dark=new THREE.MeshStandardMaterial({color:0x20262a,roughness:.85,metalness:0}),fins=new THREE.MeshStandardMaterial({color:0x505451,roughness:.4,metalness:.32});
  frame.name='central_air_frame';dark.name='central_air_cavity';fins.name='central_air_grille';
  const shape=new THREE.Shape();shape.moveTo(-.75,-.08);shape.lineTo(.75,-.08);shape.lineTo(.75,.08);shape.lineTo(-.75,.08);shape.closePath();
  const hole=new THREE.Path();hole.moveTo(-.73,-.061);hole.lineTo(-.73,.061);hole.lineTo(.73,.061);hole.lineTo(.73,-.061);hole.closePath();shape.holes.push(hole);
  const border=new THREE.ExtrudeGeometry(shape,{depth:.18,bevelEnabled:false,steps:1});border.translate(0,0,-.09);
  const add=(name,geometry,material,z=0)=>{const mesh=new THREE.Mesh(geometry,material);mesh.name=name;mesh.position.z=z;mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);return mesh;};
  add('slim_white_frame',border,frame);add('deep_air_cavity',new THREE.BoxGeometry(1.46,.122,.01),dark,-.065);add('fine_merged_grille',grilleGeometry(THREE),fins);
  // Broad, tapered moving ribbons remain legible at whole-room scale. Their
  // travel is illustrative, not a measured velocity or physical airflow volume.
  const lanes=7,segments=12,positions=new Float32Array(lanes*segments*18);
  const flowGeometry=new THREE.BufferGeometry();flowGeometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
  const flowMaterial=new THREE.MeshBasicMaterial({color:AIR_COLORS.unknown,transparent:true,opacity:0,depthWrite:false,side:THREE.DoubleSide}),lines=new THREE.Mesh(flowGeometry,flowMaterial),effect=new THREE.Group();
  lines.name='central_airflow_illustration';lines.raycast=()=>{};lines.frustumCulled=false;effect.add(lines);effect.visible=false;effect.userData={nonPhysicalEffect:true,motionIllustration:true,label:'气流示意'};
  const display={kind:CENTRAL_AIR.kind,entity,root,effect,lines,flowMaterial,phase:0,createdAt:now,maxAgeMs,motionActive:false,state:null,flowPositions:positions,lanes,segments};
  root.userData.centralAir={...CENTRAL_AIR,procedural:true};syncCentralAir(display,entity,{now});
  return {root,effect,display};
}

// Reuse the existing climate evidence rule: mode-only never invents air flow.
export function syncCentralAir(display,entity=display?.entity,{now=Date.now(),delta=0,active=true,animate=true,reduced=false}={}) {
  if(!display)return false;
  display.entity=entity;
  const state=applianceVisualState(entity,'climate',{now,createdAt:display.createdAt,maxAgeMs:display.maxAgeMs});
  let visible=active;for(let parent=display.root;parent;parent=parent.parent)if(parent.visible===false)visible=false;
  const moving=Boolean(visible&&animate&&!reduced&&state.working),step=Number.isFinite(delta)?Math.max(0,Math.min(.1,delta)):0;
  if(moving)display.phase=(display.phase+step*1.7)%(Math.PI*2);
  display.flowMaterial.color.setHex(AIR_COLORS[state.mode]??AIR_COLORS.unknown);
  display.flowMaterial.opacity=moving?.48+.10*Math.sin(display.phase)**2:0;
  if(moving){
    const {flowPositions:p,lanes,segments}=display;let cursor=0;
    for(let lane=0;lane<lanes;lane++){
      const travel=(display.phase/(Math.PI*2)+lane*.137)%1;
      for(let part=0;part<segments;part++){
        // A finite packet travels away from the vent and fades at the end.
        for(let vertex=0;vertex<6;vertex++){
          const index=vertex===0?0:vertex===1?1:vertex===4?1:vertex===5?3:2;
          const t=(part+(index>=2?1:0))/segments,d=.10+travel*.95+t*.60;
          const x=(lane-(lanes-1)/2)*.185*(1+d*.18),y=-.07-d*.30-Math.sin(d*1.6)*.08;
          const half=.042*Math.sin(Math.PI*t)*Math.sin(Math.PI*travel);
          p[cursor++]=x+(index%2?half:-half);p[cursor++]=y;p[cursor++]=d;
        }
      }
    }
    display.lines.geometry.attributes.position.needsUpdate=true;
  }display.effect.visible=moving;display.motionActive=moving;display.state=state;
  return moving;
}
