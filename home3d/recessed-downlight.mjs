/** Passive shared recessed fitting. Caller exclusively owns the observed COB material. */
export function createRecessedDownlights(T,{diameter=.18,bottom=-.047,top=.035,positions=[{x:0,z:0}],diffuserMaterial,frameColor='#f2f1eb',names={}}={}){
 if(!Number.isFinite(diameter)||diameter<=0||!Number.isFinite(bottom)||!Number.isFinite(top)||top<=bottom||!Array.isArray(positions)||positions.length<1||positions.length>12||positions.some(p=>!p||!Number.isFinite(p.x)||!Number.isFinite(p.z))||!diffuserMaterial?.isMaterial)throw new TypeError('筒灯尺寸、位置或灯芯材质无效');
 const root=new T.Group(),h=top-bottom,d=diameter;
 const fixed=(name,color,roughness)=>{const m=new T.MeshStandardMaterial({color,roughness,metalness:.02,emissive:0,emissiveIntensity:0});m.name=name;m.userData.furnitureFinish=false;return m;};
 const rim=fixed('recessed_fixed_white_rim',frameColor,.75),black=fixed('recessed_fixed_thin_black_ring','#222220',.8),cup=fixed('recessed_fixed_white_reflector','#e5e3d9',.55);
 const lathe=points=>new T.LatheGeometry(points.map(([r,y])=>new T.Vector2(r,y)),24);
 const rimGeometry=lathe([[d*.355,bottom],[d*.49,bottom],[d*.5,bottom+h*.06],[d*.49,bottom+h*.12],[d*.355,bottom+h*.12],[d*.355,top],[d*.345,top],[d*.345,bottom+h*.12],[d*.355,bottom]]);
 const ringGeometry=lathe([[d*.34,bottom+h*.065],[d*.355,bottom+h*.065],[d*.355,bottom+h*.13],[d*.34,bottom+h*.13],[d*.34,bottom+h*.065]]);
 // Reverse the open cup profile: its visible optical surface faces inward/down.
 const reflectorGeometry=lathe([[d*.18,bottom+h*.68],[d*.22,bottom+h*.55],[d*.31,bottom+h*.19],[d*.34,bottom+h*.13]]);
 const coreY=bottom+h*(2/3),coreHeight=Math.min(.002,h*.12),coreGeometry=new T.CylinderGeometry(d*.18,d*.18,coreHeight,24);
 const add=(name,geometry,material,dy=0)=>{const mesh=new T.InstancedMesh(geometry,material,positions.length),matrix=new T.Matrix4();mesh.name=name;for(let i=0;i<positions.length;i++){matrix.makeTranslation(positions[i].x,dy,positions[i].z);mesh.setMatrixAt(i,matrix);}mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingBox();mesh.computeBoundingSphere();mesh.castShadow=false;mesh.receiveShadow=true;root.add(mesh);return mesh;};
 add(names.rim||'recessed_white_trim_rings',rimGeometry,rim);
 add(names.ring||'recessed_thin_black_inner_rings',ringGeometry,black);
 add(names.reflector||'recessed_inset_white_reflectors',reflectorGeometry,cup);
 add(names.diffuser||'recessed_cob_downward_diffusers',coreGeometry,diffuserMaterial,coreY);
 root.userData.recessedDownlights={diameter,bottom,top,count:positions.length,coreY,front:'-Y'};return root;
}
