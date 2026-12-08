import {roundedBox} from './chaise-sofa.mjs';

export const UTILITY_CABINET=Object.freeze({width:1.4,depth:.45,height:.85,front:'+z'});

// A generic cabinet, without an invented sink, cooker or attached appliance.
export function createUtilityCabinet(THREE,{stoneMaterial}={}) {
  const root=new THREE.Group(),geometries=new Map();
  const cabinet=new THREE.MeshStandardMaterial({color:'#e8e6df',roughness:.34,metalness:0});cabinet.name='wood_utility_cabinet';
  const stone=stoneMaterial||new THREE.MeshPhysicalMaterial({color:'#e5e3dc',roughness:.29,metalness:0,clearcoat:.16});stone.name='stone_utility_countertop';stone.userData.furnitureFinish=false;
  const recess=new THREE.MeshStandardMaterial({color:'#57534c',roughness:.9,metalness:0});recess.name='utility_fixed_recess';recess.userData.furnitureFinish=false;
  const box=(name,w,h,d,r,material,x=0,y=h/2,z=0)=>{
    const key=[w,h,d,r].join('/');if(!geometries.has(key))geometries.set(key,roundedBox(THREE,w,h,d,r));
    const mesh=new THREE.Mesh(geometries.get(key),material);mesh.name=name;mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);return mesh;
  };
  box('recessed_toe_kick',1.25,.04,.345,.007,recess,0,.02,-.025);
  box('warm_white_cabinet',1.34,.78,.42,.012,cabinet,0,.43,-.006);
  const faceZ=.216;
  for(const y of [.1845,.4305,.6765])box('handleless_drawer',.65,.241,.016,.006,cabinet,-.327,y,faceZ);
  box('handleless_door',.65,.733,.016,.006,cabinet,.327,.4305,faceZ);
  for(const y of [.3075,.5535])box('fine_drawer_reveal',.65,.004,.002,.0005,recess,-.327,y,.211);
  box('fine_door_reveal',.004,.733,.002,.0005,recess,0,.4305,.211);
  box('light_stone_countertop',1.4,.03,.45,.01,stone,0,.835,0);
  root.userData.utilityCabinet={...UTILITY_CABINET,procedural:true,appliancesIncluded:false};return root;
}
