import {roundedBox,createChaiseFabric} from './chaise-sofa.mjs';

// Preserve the existing manual double-bed footprint and head direction.
export const BEDROOM_BED=Object.freeze({width:1.7,depth:2.01,height:.9,head:'-z'});

function filledPillow(THREE,w,h,d) {
  const geometry=new THREE.SphereGeometry(1,24,16),p=geometry.attributes.position,n=geometry.attributes.normal,half=[w/2,h/2,d/2],normal=new THREE.Vector3(),power=.55,gradient=2/power-1;
  for(let i=0;i<p.count;i++){
    const point=[p.getX(i),p.getY(i),p.getZ(i)].map(v=>Math.sign(v)*Math.pow(Math.abs(v),power));
    p.setXYZ(i,point[0]*half[0],point[1]*half[1],point[2]*half[2]);
    normal.set(...point.map((v,axis)=>Math.sign(v)*Math.pow(Math.abs(v),gradient)/half[axis])).normalize();n.setXYZ(i,normal.x,normal.y,normal.z);
  }
  geometry.computeBoundingBox();geometry.computeBoundingSphere();return geometry;
}

export function createBedroomBed(THREE) {
  const root=new THREE.Group(),cloth=createChaiseFabric(THREE);cloth.name='fabric_upholstered_bed';cloth.color.set('#a49b90');cloth.sheenColor.copy(cloth.color);
  const linen=cloth.clone();linen.name='linen_bed_mattress';linen.color.set('#f1efe8');linen.sheenColor.copy(linen.color);linen.userData.furnitureFinish=false;
  const cover=linen.clone();cover.name='linen_bed_cover';cover.color.set('#e8e6df');cover.sheenColor.copy(cover.color);cover.userData.furnitureFinish=false;
  const feet=new THREE.MeshStandardMaterial({color:'#303133',roughness:.6,metalness:.6});feet.name='metal_bed_feet';
  const add=(name,geometry,material,x=0,y=0,z=0)=>{const mesh=new THREE.Mesh(geometry,material);mesh.name=name;mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);return mesh;};
  const box=(name,w,h,d,r,material,x,y,z)=>add(name,roundedBox(THREE,w,h,d,r),material,x,y,z);
  box('low_upholstered_frame',1.66,.26,1.94,.065,cloth,0,.19,.035);
  box('padded_headboard',1.7,.82,.12,.055,cloth,0,.49,-.945);
  const headGeometry=filledPillow(THREE,.82,.65,.095);
  for(const x of [-.425,.425])add('independent_head_cushion',headGeometry,cloth,x,.525,-.895);
  box('white_mattress',1.56,.18,1.88,.07,linen,0,.39,.025);
  box('thin_white_cover',1.54,.045,1.26,.02,cover,0,.505,.29);
  box('folded_cover_edge',1.54,.025,.15,.011,linen,0,.539,-.265);
  const pillowGeometry=filledPillow(THREE,.64,.115,.39);
  for(const x of [-.38,.38]){const pillow=add('separate_white_pillow',pillowGeometry,linen,x,.551,-.60);pillow.rotation.x=.08;}
  const legGeometry=new THREE.CylinderGeometry(.027,.025,.06,10);
  for(const x of [-.71,.71])for(const z of [-.78,.86])add('recessed_bed_foot',legGeometry,feet,x,.03,z);
  const points=[];
  const line=(x1,z1,x2,z2)=>points.push(x1,.528,z1,x2,.528,z2);
  for(const x of [-.51,0,.51])line(x,-.17,x,.83);
  for(const z of [-.12,.18,.48,.78])line(-.68,z,.68,z);
  const seamGeometry=new THREE.BufferGeometry();seamGeometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  const seamMaterial=new THREE.LineBasicMaterial({color:'#bdbbb3',transparent:true,opacity:.24,depthWrite:false});seamMaterial.name='linen_bed_stitching';seamMaterial.userData.furnitureFinish=false;
  const seams=new THREE.LineSegments(seamGeometry,seamMaterial);seams.name='fine_quilt_stitching';seams.raycast=()=>{};root.add(seams);
  root.userData.bedroomBed={...BEDROOM_BED,procedural:true};return root;
}
