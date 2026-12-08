// One visual finish for architectural leaves and matching furniture inserts.
// Metre-scale dimensions are nominal; object resizing still scales the pattern.
export const FLUTED_WOOD_FINISH=Object.freeze({color:'#685b4c',roughness:.74,metalness:0,pitch:.048,ribWidth:.034,ribDepth:.002});
export function flutedWoodMaterial(THREE,{color=FLUTED_WOOD_FINISH.color,recess=false}={}){
  const material=new THREE.MeshStandardMaterial({color,roughness:FLUTED_WOOD_FINISH.roughness,metalness:FLUTED_WOOD_FINISH.metalness});
  material.name='wood_fluted_finish';
  material.userData.flutedWoodFinish={...FLUTED_WOOD_FINISH,color};
  // A restrained valley shade keeps fine grooves readable without extra lights.
  if(recess)material.color.multiplyScalar(.58);
  return material;
}

// One static batch per finish; local transforms preserve individual ray hits.
export function instancedWoodBars(THREE,{name,width,height,depth,positions,material}) {
  const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(width,height,depth),material,positions.length);
  mesh.name=name;mesh.userData.lightingInstances=true;
  const matrix=new THREE.Matrix4(),white=new THREE.Color(0xffffff);
  positions.forEach(([x,y,z],i)=>{mesh.setMatrixAt(i,matrix.makeTranslation(x,y,z));mesh.setColorAt(i,white);});
  mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor.needsUpdate=true;
  mesh.castShadow=true;mesh.receiveShadow=true;
  mesh.computeBoundingBox();mesh.computeBoundingSphere();
  return mesh;
}
