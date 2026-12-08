import {roundedBox,createChaiseFabric} from './chaise-sofa.mjs';

// The diagram measures the projected width and straight seat depth. Overall
// depth and height are estimates; the ordinary furniture size tools edit both.
export const ANGLED_SOFA=Object.freeze({width:4.25,depth:1.95,height:.82,mainDepth:1.02,firstModuleWidth:1.65,angle:45,color:'#cfc5b5',front:'-z',left:'+x',right:'-x'});

function polygonGeometry(THREE,points,height,radius=0) {
  const shape=new THREE.Shape();
  if(radius){
    const corners=points.map(([x,z],i)=>{
      const prev=points[(i+points.length-1)%points.length],next=points[(i+1)%points.length];
      const a=Math.hypot(prev[0]-x,prev[1]-z),b=Math.hypot(next[0]-x,next[1]-z);
      return {x,z,before:[x+(prev[0]-x)*radius/a,z+(prev[1]-z)*radius/a],after:[x+(next[0]-x)*radius/b,z+(next[1]-z)*radius/b]};
    });
    shape.moveTo(...corners[0].before);
    for(const corner of corners){shape.lineTo(...corner.before);shape.quadraticCurveTo(corner.x,corner.z,...corner.after)}
  }else{shape.moveTo(...points[0]);for(const point of points.slice(1))shape.lineTo(...point)}
  shape.closePath();
  const bevel=radius?Math.min(.02,height/3):0;
  const geometry=new THREE.ExtrudeGeometry(shape,{depth:height-2*bevel,bevelEnabled:bevel>0,bevelThickness:bevel,bevelSize:bevel*.9,bevelSegments:3,steps:1,curveSegments:5});
  geometry.rotateX(Math.PI/2);geometry.translate(0,height-bevel,0);geometry.computeBoundingBox();return geometry;
}

function woodMaterial(THREE) {
  const configure=material=>{
    material.onBeforeCompile=shader=>{
      shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vAngledWood;').replace('#include <begin_vertex>','#include <begin_vertex>\nvAngledWood=position;');
      shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 vAngledWood;').replace('#include <color_fragment>',`#include <color_fragment>
        vec2 wood=vAngledWood.xz;
        float fiber=sin(wood.y*170.0+sin(wood.x*3.0)*2.0+sin(wood.x*11.0)*0.4);
        float grain=smoothstep(0.4,1.0,fiber);
        diffuseColor.rgb*=0.88+grain*0.12;
      `);
    };
    material.customProgramCacheKey=()=> 'h3-angled-wood-v1';
  };
  class Wood extends THREE.MeshStandardMaterial {
    constructor(parameters){super(parameters);configure(this)}
    copy(source){super.copy(source);configure(this);return this}
  }
  return new Wood({color:'#3f302a',roughness:.5,metalness:0});
}

// A filled cushion has a continuous belly rather than a broad planar box face.
// The fine stitched margin uses neutral vertex shading, retaining exact tint.
function paddedCushion(THREE,w,h,d) {
  const geometry=new THREE.SphereGeometry(1,28,18),positions=geometry.attributes.position,normals=geometry.attributes.normal,colors=[],half=[w/2,h/2,d/2],exponent=.55,gradient=2/exponent-1,normal=new THREE.Vector3();
  for(let i=0;i<positions.count;i++){
    const source=[positions.getX(i),positions.getY(i),positions.getZ(i)],p=source.map(v=>Math.sign(v)*Math.pow(Math.abs(v),exponent));
    positions.setXYZ(i,p[0]*half[0],p[1]*half[1],p[2]*half[2]);
    normal.set(...p.map((v,axis)=>Math.sign(v)*Math.pow(Math.abs(v),gradient)/half[axis])).normalize();normals.setXYZ(i,normal.x,normal.y,normal.z);
    const seat=h<d,edge=Math.max(Math.abs(p[0]),Math.abs(p[seat?2:1])),seam=Math.exp(-Math.pow((edge-.89)/.045,2))*Math.abs(p[seat?1:2]),shade=1-seam*.11;
    colors.push(shade,shade,shade);
  }
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geometry.computeBoundingBox();geometry.computeBoundingSphere();return geometry;
}

export function createAngledSofa(THREE,{side='left',stoneMaterial,accentMaterial='marble'}={}) {
  const group=new THREE.Group(),cloth=createChaiseFabric(THREE),sign=side==='right'?-1:1;
  const cushionCloth=cloth.clone();cushionCloth.vertexColors=true;
  const brick=cloth.clone();brick.vertexColors=true;brick.color.set('#844337');brick.sheenColor.copy(brick.color);brick.userData.furnitureFinish=false;
  const accent=cloth.clone();accent.vertexColors=true;accent.color.set('#4d5146');accent.sheenColor.copy(accent.color);accent.userData.furnitureFinish=false;
  const metal=new THREE.MeshStandardMaterial({color:'#242627',roughness:.34,metalness:.7});metal.name='metal_angled_base';
  const wood=accentMaterial==='wood';
  const stone=wood?woodMaterial(THREE):stoneMaterial||new THREE.MeshPhysicalMaterial({color:'#e9e8e4',roughness:.23,clearcoat:.32,clearcoatRoughness:.16});
  stone.name=wood?'wood_angled_terminal':'stone_angled_terminal';stone.userData.furnitureFinish=false;stone.userData.angledAccent=wood?'wood':'marble';
  const add=(name,geometry,material,x=0,y=0,z=0,angle=0)=>{
    const mesh=new THREE.Mesh(geometry,material);mesh.name=name;mesh.userData.angledPart=name;
    mesh.position.set(x,y,z);mesh.rotation.y=angle;mesh.castShadow=true;mesh.receiveShadow=true;group.add(mesh);return mesh;
  };
  const box=(name,w,h,d,r,x,y,z,material=cloth,angle=0)=>add(name,roundedBox(THREE,w,h,d,r),material,x,y,z,angle);
  const cushion=(name,w,h,d,x,y,z,material=cushionCloth,angle=0)=>add(name,paddedCushion(THREE,w,h,d),material,x,y,z,angle);
  const poly=(name,points,height,y,material=cloth,r=.035)=>add(name,polygonGeometry(THREE,points,height,r),material,0,y,0);
  const softQuad=(name,points)=>{
    const geometry=paddedCushion(THREE,1,.205,1),p=geometry.attributes.position;
    for(let i=0;i<p.count;i++){
      const u=p.getX(i)+.5,v=.5-p.getZ(i),[a,b,c,d]=points;
      p.setXYZ(i,(1-v)*((1-u)*a[0]+u*b[0])+v*((1-u)*d[0]+u*c[0]),p.getY(i),(1-v)*((1-u)*a[1]+u*b[1])+v*((1-u)*d[1]+u*c[1]));
    }
    geometry.computeVertexNormals();geometry.computeBoundingBox();geometry.computeBoundingSphere();
    return add(name,geometry,cushionCloth,0,.3375,0);
  };
  const outline=[[0,0],[3,0],[4.25,-1.30],[3.6,-1.95],[2.57,-1.02],[0,-1.02]];
  // A single continuous low plinth follows the measured bent outline. The
  // wing is part of the sectional, rather than a rotated rectangular sofa.
  poly('angled_plinth',outline,.20,.035,cloth,0);
  if(wood)poly('wood_platform',[[3.0,-.24],[4.25,-1.30],[3.6,-1.95],[2.57,-1.02]],.025,.215,stone,0);
  box('main_arm',.22,.48,1.02,.065,.11,.44,-.51);
  cushion('main_seat',1.405,.205,.765,.9325,.3375,-.585);
  softQuad('middle_seat',[[1.66,-.22],[2.96,-.22],[2.55,-.995],[1.66,-.995]]);
  softQuad('angled_seat',[[2.97,-.225],[3.765,-1.025],[3.235,-1.56],[2.57,-.995]]);
  poly(wood?'wood_tail':'marble_tail',[[3.79,-1.04],[4.23,-1.30],[3.60,-1.925],[3.255,-1.58]],.055,.215,stone,.025);
  const diagonal=Math.PI/4;
  box('main_back',2.76,.34,.19,.055,1.60,.59,-.095);
  box('angled_back',1.19,.34,.19,.055,3.37,.59,-.49,cloth,diagonal);
  // Five loose, generous neutral backs follow the straight run into the bend.
  // Their soft bellies and inset sewn margins share the editable upholstery.
  cushion('back_cushion',.59,.45,.205,.57,.595,-.245);
  cushion('back_cushion',.60,.44,.215,1.22,.60,-.25);
  cushion('back_cushion',.63,.45,.215,1.89,.595,-.245);
  cushion('back_cushion',.60,.44,.215,2.56,.60,-.29,cushionCloth,.12);
  cushion('angled_back_cushion',.69,.45,.215,3.26,.595,-.59,cushionCloth,diagonal);
  const green=cushion('pillow',.36,.30,.15,1.61,.57,-.425,accent);green.rotation.z=-.055;green.rotation.x=-.12;
  const red=cushion('pillow',.37,.30,.15,2.27,.57,-.43,brick);red.rotation.z=.045;red.rotation.x=-.10;
  const feetGeometry=roundedBox(THREE,.045,.035,.045,.007);
  for(const [x,z] of [[.14,-.13],[.14,-.89],[1.58,-.15],[1.58,-.87],[2.73,-.20],[2.65,-.92],[3.68,-1.12],[3.60,-1.74],[4.06,-1.34]])add('foot',feetGeometry,metal,x,.0175,z);
  // Mirror vertex positions rather than applying a negative object scale, so
  // normals, front-face culling, axis stretching and future children stay sane.
  const geometries=new Map();
  group.traverse(mesh=>{
    if(!mesh.isMesh)return;
    if(sign<0){
      // Reflect local geometry and its placement without a negative scale.
      // Shared foot geometry remains shared after reflection, too.
      let geometry=geometries.get(mesh.geometry);
      if(!geometry){
      geometry=mesh.geometry.clone();
      const p=geometry.attributes.position,n=geometry.attributes.normal;
      for(let i=0;i<p.count;i++){p.setX(i,-p.getX(i));n.setX(i,-n.getX(i));}
      if(geometry.index){for(let i=0;i<geometry.index.count;i+=3){const a=geometry.index.getX(i);geometry.index.setX(i,geometry.index.getX(i+2));geometry.index.setX(i+2,a)}}
      else {for(const attribute of Object.values(geometry.attributes))for(let i=0;i<attribute.count;i+=3)for(let c=0;c<attribute.itemSize;c++){const a=attribute.array[i*attribute.itemSize+c];attribute.array[i*attribute.itemSize+c]=attribute.array[(i+2)*attribute.itemSize+c];attribute.array[(i+2)*attribute.itemSize+c]=a}}
      geometry.computeBoundingBox();geometry.computeBoundingSphere();
      geometries.set(mesh.geometry,geometry);
      }
      mesh.geometry=geometry;mesh.position.x*=-1;mesh.rotation.y*=-1;mesh.rotation.z*=-1;
    }
    mesh.position.x-=2.125*sign;mesh.position.z+=.975;
  });
  for(const geometry of geometries.keys())geometry.dispose();
  group.userData.angledSofa={side:sign===1?'left':'right',front:'-z',extension:sign===1?'+x':'-x',angle:45,mainDepth:1.02,firstModuleWidth:1.65,accentMaterial:wood?'wood':'marble',procedural:true};
  return group;
}
