import {lightBindingCandidate} from './light-circuit.mjs';
import {syncLightDiffuser} from './lighting.mjs';
import {FLUTED_WOOD_FINISH,flutedWoodMaterial} from './fluted-wood-finish.mjs';
// Generic metre-scale furnishing, independent of any television or household.
export const MEDIA_WALL=Object.freeze({width:3.8,depth:.42,height:2.5,front:'-z',backZ:.21,panelFrontZ:.065,screenBackZ:.045,screenCenterX:-.25,screenCenterY:1.45,consoleTop:.34});

export function createMediaWall(THREE,{stoneMaterial,fullStone=false,lightEntity,allowMappedSwitch=false,now=Date.now(),maxAgeMs=60000}={}) {
  const group=new THREE.Group(),geometries=new Map();
  const wood=new THREE.MeshStandardMaterial({color:'#685b4c',roughness:.74,metalness:0});wood.name='wood_media_wall';
  const cabinet=new THREE.MeshStandardMaterial({color:'#44474a',roughness:.56,metalness:0});cabinet.name='wood_media_cabinet';
  const flutedWood=flutedWoodMaterial(THREE);flutedWood.name='wood_media_flutes';
  const flutedBacking=flutedWoodMaterial(THREE,{recess:true});flutedBacking.name='wood_media_flute_recess';
  flutedWood.userData.mediaWallLightRole='flutes';flutedBacking.userData.mediaWallLightRole='recess';
  const strip=new THREE.MeshStandardMaterial({color:'#eadbc1',roughness:.7,metalness:0});strip.name='media_fixed_flute_led_strip';strip.userData.furnitureFinish=false;strip.userData.mediaWallLightRole='strip';
  const metal=new THREE.MeshStandardMaterial({color:'#343638',roughness:.4,metalness:.7});metal.name='metal_media_wall_trim';
  const brass=new THREE.MeshStandardMaterial({color:'#b7a177',roughness:.32,metalness:.65});brass.name='metal_media_wall_brass';
  const bronze=new THREE.MeshStandardMaterial({color:'#c2ad86',roughness:.32,metalness:.48});bronze.name='metal_media_niche_bronze';
  const stone=stoneMaterial||new THREE.MeshPhysicalMaterial({color:'#a1a3a4',roughness:.34,metalness:0,clearcoat:.2});
  stone.color.set('#a1a3a4');stone.userData.marbleBaseColor=stone.color.getHex();stone.roughness=.34;stone.name='stone_media_wall';stone.userData.furnitureFinish=false;stone.userData.mediaWallStone=true;
  const add=(name,geometry,material,x,y,z)=>{
    const mesh=new THREE.Mesh(geometry,material);mesh.name=name;mesh.userData.mediaWallPart=name;
    mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;group.add(mesh);return mesh;
  };
  const box=(name,w,h,d,material,x=0,y=h/2,z=0)=>{
    const key=[w,h,d].join('/');if(!geometries.has(key))geometries.set(key,new THREE.BoxGeometry(w,h,d));
    return add(name,geometries.get(key),material,x,y,z);
  };
  // Merge repeated ribs in one owned geometry; no textures or per-rib draw calls.
  const ribs=(name,count,w,h,d,startX,step,y,z,material)=>{
    const indexed=new THREE.BoxGeometry(w,h,d),bar=indexed.toNonIndexed();indexed.dispose();
    const p=bar.attributes.position,n=bar.attributes.normal,vertices=[],normals=[];
    for(let i=0;i<count;i++)for(let v=0;v<p.count;v++){
      vertices.push(p.getX(v)+startX+i*step,p.getY(v)+y,p.getZ(v)+z);
      normals.push(n.getX(v),n.getY(v),n.getZ(v));
    }
    bar.dispose();
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
    return add(name,geometry,material,0,0,0);
  };
  // Viewed from the -Z front, the image-left wood ribs sit at local +X.
  box('wall_backing',3.8,2.5,.045,fullStone?stone:wood,0,1.25,.1875);
  // Vertical slab orientation retains the supplied stone shader's local XZ veins.
  // The upper panel and the surrounding rails leave a genuinely open niche.
  const slab=(name,w,h,x,y)=>{
    const panel=box(name,w,.055,h,stone,x,y,.0925);panel.rotation.x=Math.PI/2;return panel;
  };
  const center=fullStone?0:-.25,nicheWidth=fullStone?3.1:2.6;
  slab('stone_panel',fullStone?3.8:3.3,1.51,center,1.745);
  slab('stone_frame_left',.35,.65,center+nicheWidth/2+.175,.665);
  slab('stone_frame_right',.35,.65,center-nicheWidth/2-.175,.665);
  slab('stone_niche_sill',nicheWidth,.032,center,.716);
  if(!fullStone){
    ribs('wood_slats',10,.038,2.16,.035,1.865,-.048,1.42,.13,wood);
    box('left_brass_divider',.014,2.16,.018,brass,1.407,1.42,.105);
  }else wood.dispose();
  // The bronze back is recessed 9 cm from the stone face; shelf returns
  // expose its depth without filling the opening with a second solid panel.
  box('niche_bronze_back',nicheWidth,.258,.012,bronze,center,.861,.162);
  box('niche_bronze_ceiling',nicheWidth,.012,.10,bronze,center,.984,.115);
  box('niche_bronze_shelf',nicheWidth,.012,.10,bronze,center,.738,.115);
  for(const x of [center+nicheWidth/2-.012,center-nicheWidth/2+.012])box('niche_bronze_return',.024,.24,.10,bronze,x,.861,.115);
  for(const x of [center+.45,center-.45])box('niche_brass_divider',.012,.24,.094,brass,x,.861,.118);
  box('lower_flute_backing',nicheWidth,.36,.035,flutedBacking,center,.52,.105);
  const count=Math.floor((nicheWidth-FLUTED_WOOD_FINISH.ribWidth)/FLUTED_WOOD_FINISH.pitch)+1;
  ribs('lower_vertical_flutes',count,FLUTED_WOOD_FINISH.ribWidth,.346,FLUTED_WOOD_FINISH.ribDepth,center+(count-1)*FLUTED_WOOD_FINISH.pitch/2,-FLUTED_WOOD_FINISH.pitch,.52,.105-.035/2-FLUTED_WOOD_FINISH.ribDepth/2,flutedWood);
  // One strip sits in the existing gap above the wood flutes. It is not a
  // display-niche light and adds no free-standing point or spot light.
  box('flute_top_light_strip',nicheWidth-.06,.004,.004,strip,center,.697,.0835);
  // A long, low floor console: recessed toe kick reaches the floor, with
  // handleless faces and visible seams below a 34 cm top; the television anchors stay independent.
  box('console_toe_kick',3.62,.05,.34,metal,0,.025,.025);
  box('floor_console',3.76,.258,.38,cabinet,0,.179,.012);
  for(const x of [-1.41,-.47,.47,1.41])box('console_door',.928,.236,.012,cabinet,x,.184,-.192);
  box('console_top',3.8,.024,.42,cabinet,0,.328,0);
  box('console_shadow_gap',3.76,.012,.008,metal,0,.31,-.192);
  group.userData.mediaWall={...MEDIA_WALL,screenCenterX:center,fullStone,procedural:true,televisionIncluded:false,independentFluteLight:true};
  syncMediaWallLight(group,lightEntity,{now,maxAgeMs,allowMappedSwitch});
  return group;
}


// A saved association adapts the native observation for this visual only.
// Never infer the circuit from television playback, room light or brass color.
export function syncMediaWallLight(root,lightEntity,{now=Date.now(),maxAgeMs=60000,allowMappedSwitch=false}={}){
  if(!root)return false;
  const entity=lightBindingCandidate(lightEntity)?lightEntity:undefined,materials=new Set();let changed=false;
  root.traverse(node=>{for(const material of Array.isArray(node.material)?node.material:node.material?[node.material]:[])if(['strip','flutes','recess'].includes(material.userData?.mediaWallLightRole))materials.add(material)});
  for(const material of materials){
    const before=material.emissiveIntensity,color=material.emissive.getHex();
    syncLightDiffuser(material,entity,{allowMappedSwitch});
    material.emissiveIntensity*=material.userData.mediaWallLightRole==='strip'?1:material.userData.mediaWallLightRole==='flutes'?.14:.06;
    if(material.emissiveIntensity===0)material.emissive.setHex(0);
    changed=changed||before!==material.emissiveIntensity||color!==material.emissive.getHex();
  }
  return changed;
}
