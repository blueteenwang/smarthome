// Local metre geometry. Left/right are viewed facing the sofa from its front.
export const CHAISE_SOFA = Object.freeze({width:3.1,depth:1.65,height:.82,color:'#cfc5b5',front:'-z',left:'+x',right:'-x'});

// The weave modulates roughness at grazing angles without changing the chosen
// upholstery color, allocating textures, or adding work to the animation loop.
function fabricFinish(material) {
  material.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vChaiseCloth;').replace('#include <begin_vertex>','#include <begin_vertex>\nvChaiseCloth=position;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 vChaiseCloth;').replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
      vec3 clothPhase=vChaiseCloth*900.0;
      float yarn=sin(vChaiseCloth.x*97.0+sin(vChaiseCloth.z*43.0)*0.6)*sin(vChaiseCloth.z*83.0);

      vec3 clothFilter=1.0-smoothstep(vec3(0.4),vec3(1.8),fwidth(clothPhase));
      float weave=dot(sin(clothPhase)*clothFilter,vec3(0.333));
      roughnessFactor=clamp(roughnessFactor+weave*0.025+yarn*0.012,0.0,1.0);
    `).replace('#include <color_fragment>',`#include <color_fragment>
      vec3 yarnPhase=vChaiseCloth*vec3(97.0,83.0,89.0);
      vec3 yarnFilter=1.0-smoothstep(vec3(0.35),vec3(1.5),fwidth(yarnPhase));
      float yarnTone=dot(sin(yarnPhase)*yarnFilter,vec3(0.333));
      diffuseColor.rgb*=0.982+yarnTone*0.018;
    `);
  };
  material.customProgramCacheKey=()=> 'h3-chaise-fabric-v2';
}

export function roundedBox(THREE,w,h,d,r) {
  const geometry=new THREE.BoxGeometry(w,h,d,8,8,8),positions=geometry.attributes.position,normals=geometry.attributes.normal;
  const half=[w/2,h/2,d/2],point=new THREE.Vector3(),core=new THREE.Vector3(),normal=new THREE.Vector3();
  // Concentrate the face grid around each rolled edge instead of tessellating
  // large flat seat centers. Analytic normals keep the six face seams smooth.
  const edge=[0,.25,.6,1];
  const coordinate=(value,limit)=>{
    const step=Math.round((value/limit+1)*4);
    return step===4?0:step<4?-limit+r*edge[step]:limit-r*edge[8-step];
  };
  for(let i=0;i<positions.count;i++){
    point.set(coordinate(positions.getX(i),half[0]),coordinate(positions.getY(i),half[1]),coordinate(positions.getZ(i),half[2]));
    core.set(...point.toArray().map((v,axis)=>Math.max(-half[axis]+r,Math.min(half[axis]-r,v))));
    normal.subVectors(point,core).normalize();
    point.copy(core).addScaledVector(normal,r);
    positions.setXYZ(i,point.x,point.y,point.z);normals.setXYZ(i,normal.x,normal.y,normal.z);
  }
  geometry.computeBoundingBox();geometry.computeBoundingSphere();return geometry;
}

export function createChaiseFabric(THREE) {
  class ChaiseFabric extends THREE.MeshPhysicalMaterial {
    constructor(parameters){super(parameters);fabricFinish(this);}
    copy(source){super.copy(source);fabricFinish(this);return this;}
  }
  const cloth=new ChaiseFabric({color:CHAISE_SOFA.color,roughness:.91,metalness:0,sheen:.32,sheenRoughness:.95,sheenColor:CHAISE_SOFA.color});
  cloth.name='fabric_chaise';
  return cloth;
}

export function createChaiseSofa(THREE,{side='left'}={}) {
  const group=new THREE.Group(),sign=side==='right'?-1:1;
  const cloth=createChaiseFabric(THREE);
  const pillow=cloth.clone();pillow.color.set('#e1d8c9');pillow.sheenColor.copy(pillow.color);pillow.name='fabric_chaise_pillow';
  const metal=new THREE.MeshStandardMaterial({color:'#292b2b',roughness:.48,metalness:.65});metal.name='metal_chaise_feet';
  const geometries=new Map();
  const cushion=(name,w,h,d,r,x,y,z,material=cloth)=>{
    const key=[w,h,d,r].join('/');
    if(!geometries.has(key))geometries.set(key,roundedBox(THREE,w,h,d,r));
    const mesh=new THREE.Mesh(geometries.get(key),material);mesh.name=name;mesh.position.set(x*sign,y,z);
    mesh.castShadow=true;mesh.receiveShadow=true;mesh.userData.chaisePart=name;group.add(mesh);return mesh;
  };
  // Separate shallow plinths leave a real open notch beside the long chaise.
  cushion('main_base',3.04,.19,.94,.045,0,.235,.345);
  cushion('chaise_base',1.02,.19,1.62,.045,1.01,.235,-.015);
  for(const x of [-1.39,0,1.39])for(const z of [-.035,.71])cushion('foot',.035,.145,.035,.006,x,.0725,z,metal);
  for(const x of [.59,1.42])cushion('chaise_foot',.035,.145,.035,.006,x,.0725,-.71,metal);
  cushion('back_frame',2.86,.38,.19,.055,0,.57,.73);
  for(const x of [-1.47,1.47])cushion('low_arm',.16,.235,.96,.065,x,.4475,.345);
  for(const x of [-.965,-.005])cushion('seat',.93,.18,.73,.07,x,.405,.29);
  cushion('chaise_seat',.99,.18,1.45,.07,.985,.405,-.03);
  for(const x of [-.965,-.005,.955])cushion('back_cushion',.92,.345,.23,.07,x,.6475,.595);
  const accent=cushion('pillow',.38,.32,.14,.065,-1.04,.592,.425,pillow);accent.rotation.z=-.17*sign;accent.rotation.x=-.15;
  const bolster=cushion('pillow',.4,.25,.145,.06,.95,.572,.405,pillow);bolster.rotation.z=.12*sign;bolster.rotation.x=-.15;
  group.userData.chaiseSofa={side:side==='right'?'right':'left',front:CHAISE_SOFA.front,extension:sign===1?'+x':'-x',procedural:true};
  return group;
}
