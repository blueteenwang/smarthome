import {lightBindingCandidate} from './light-circuit.mjs';
import {createSmokeGreyGlass} from './quiet-bedroom-details.mjs';
import {syncLightDiffuser} from './lighting.mjs';

export const DISPLAY_CABINET=Object.freeze({width:.85,depth:.38,height:2.5,front:'+z'});

// Local geometry only: bronze framing around two full-height smoked glass doors.
export function createDisplayCabinet(THREE,{lightEntity,allowMappedSwitch=false,now=Date.now(),maxAgeMs=60000}={}) {
  const root=new THREE.Group(),geometries=new Map();
  const material=(name,color,roughness,metalness,finish=false)=>{
    const m=new THREE.MeshStandardMaterial({color,roughness,metalness});
    m.name=name;m.userData.furnitureFinish=finish;return m;
  };
  const bronze=material('display_bronze_frame','#51463b',.28,.46,true);
  const interior=material('display_fixed_interior','#464441',.72,.08);
  const shelf=material('display_fixed_shelves','#77746b',.34,.48);
  const ceramic=material('display_fixed_ceramic','#aaa397',.84,0);
  const books=material('display_fixed_books','#777f79',.9,0);
  const glass=createSmokeGreyGlass(THREE,'display_fixed_smoked_glass');
  const box=(name,w,h,d,m,x=0,y=h/2,z=0)=>{
    const key=[w,h,d].join('/');if(!geometries.has(key))geometries.set(key,new THREE.BoxGeometry(w,h,d));
    const mesh=new THREE.Mesh(geometries.get(key),m);mesh.name=name;mesh.position.set(x,y,z);
    mesh.castShadow=m!==glass;mesh.receiveShadow=true;root.add(mesh);return mesh;
  };
  box('cabinet_back',.814,2.44,.018,interior,0,1.25,-.181);
  for(const x of [-.416,.416])box('cabinet_side',.018,2.5,.38,bronze,x,1.25);
  for(const y of [.016,2.484])box('cabinet_cap',.814,.032,.38,bronze,0,y);
  box('recessed_plinth',.78,.055,.32,interior,0,.059,-.014);
  const levels=[.12,.69,1.26,1.83,2.4];
  for(const y of levels)box('interior_shelf',.808,.018,.318,shelf,0,y,-.004);
  const strip=material('display_fixed_led_strip','#e9e3d6',.65,0);
  for(const x of [-.39,.39])box('vertical_interior_light_strip',.008,2.25,.008,strip,x,1.25,.139);
  for(const y of [.69,1.26,1.83,2.4])box('shelf_underside_light_strip',.72,.006,.008,strip,0,y-.012,.128);
  for(const x of [-.2055,.2055]){
    box('smoked_glass_door',.385,2.382,.006,glass,x,1.25,.177);
    for(const edge of [-1,1])box('narrow_door_stile',.012,2.406,.018,bronze,x+edge*.1985,1.25,.181);
    for(const y of [.053,2.447])box('narrow_door_rail',.385,.012,.018,bronze,x,y,.181);
  }
  // Discreet decor sits fully behind the front glazing and within each shelf bay.
  for(const [i,x] of [[0,-.17],[1,-.11],[2,-.05]])box('muted_book',.047,.24+i*.018,.13,books,x,.819+i*.009,-.03);
  box('horizontal_book',.25,.035,.16,ceramic,.13,1.286,-.015);
  const vase=new THREE.Mesh(new THREE.CylinderGeometry(.045,.065,.23,12),ceramic);
  vase.name='small_ceramic_vase';vase.position.set(.12,1.954,-.005);vase.castShadow=true;vase.receiveShadow=true;root.add(vase);
  box('small_display_object',.12,.16,.10,ceramic,-.16,.209,-.02);
  // Only opaque static framing is batched. Glass keeps its independent sorting,
  // and shelves/strips keep their existing independent light-material path.
  for(const name of ['cabinet_side','cabinet_cap','narrow_door_stile','narrow_door_rail']){
    const parts=root.children.filter(node=>node.name===name),first=parts[0];
    const batch=new THREE.InstancedMesh(first.geometry,first.material,parts.length);
    batch.name=name;batch.castShadow=first.castShadow;batch.receiveShadow=first.receiveShadow;
    batch.userData.lightingInstances=true;
    parts.forEach((part,index)=>{part.updateMatrix();batch.setMatrixAt(index,part.matrix);root.remove(part)});
    batch.instanceMatrix.needsUpdate=true;batch.computeBoundingBox();batch.computeBoundingSphere();root.add(batch);
  }
  root.userData.displayCabinet={...DISPLAY_CABINET,procedural:true,doors:2,glass:'smoked',independentLight:true};
  syncDisplayCabinetLight(root,lightEntity,{now,maxAgeMs,allowMappedSwitch});
  return root;
}

// Resolve by fixed material identity after tint/cutaway clones; never infer a lamp
// from furniture selection, door position, television or the cabinet's body color.
export function syncDisplayCabinetLight(root,lightEntity,{now=Date.now(),maxAgeMs=60000,allowMappedSwitch=false}={}){
  if(!root)return false;
  const entity=lightBindingCandidate(lightEntity)?lightEntity:undefined,materials=new Set();let changed=false;
  root.traverse(node=>{for(const m of Array.isArray(node.material)?node.material:node.material?[node.material]:[])if(['display_fixed_led_strip','display_fixed_shelves','display_fixed_interior','display_fixed_ceramic'].includes(m.name))materials.add(m)});
  for(const material of materials){
    const before=material.emissiveIntensity,color=material.emissive.getHex();
    syncLightDiffuser(material,entity,{allowMappedSwitch});
    const factor=material.name==='display_fixed_led_strip'?1:material.name==='display_fixed_shelves'?.16:material.name==='display_fixed_interior'?.08:.10;
    material.emissiveIntensity*=factor;
    changed=changed||before!==material.emissiveIntensity||color!==material.emissive.getHex();
  }
  return changed;
}
