/** Static underside return-air cover. Dimensions are illustrative, not a device. */
export const CEILING_RETURN_GRILLE=Object.freeze({width:.9,height:.025,depth:.35,floorOrigin:0,visibleFace:'-Y'});
export function createCeilingReturnGrille(T,{color='#eeece5'}={}){
  if(typeof color!=='string'||!/^#[a-f0-9]{6}$/i.test(color))throw new TypeError('回风百叶颜色无效');
  const root=new T.Group(),finish=new T.MeshStandardMaterial({color,roughness:.6,metalness:.08}),cavity=new T.MeshStandardMaterial({color:'#252b2e',roughness:.95,metalness:0});
  finish.name='ceiling_return_editable_frame_and_blades';finish.userData.furnitureFinish=true;
  cavity.name='ceiling_return_fixed_dark_cavity';cavity.userData.furnitureFinish=false;
  const positions=[],normals=[];
  for(const[w,h,d,x,y,z]of [[.9,.025,.02,0,.0125,-.165],[.9,.025,.02,0,.0125,.165],[.02,.025,.31,-.44,.0125,0],[.02,.025,.31,.44,.0125,0]]){
    const indexed=new T.BoxGeometry(w,h,d),g=indexed.toNonIndexed();indexed.dispose();const p=g.attributes.position,n=g.attributes.normal;for(let i=0;i<p.count;i++){positions.push(p.getX(i)+x,p.getY(i)+y,p.getZ(i)+z);normals.push(n.getX(i),n.getY(i),n.getZ(i));}g.dispose();
  }
  const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));geometry.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
  const frame=new T.Mesh(geometry,finish);frame.name='ceiling_return_batched_four_sided_frame';root.add(frame);
  const back=new T.Mesh(new T.BoxGeometry(.86,.008,.31),cavity);back.name='ceiling_return_recessed_dark_back';back.position.y=.02;root.add(back);
  const blades=new T.InstancedMesh(new T.BoxGeometry(.86,.009,.008),finish,18),matrix=new T.Matrix4();blades.name='ceiling_return_parallel_louvers';for(let i=0;i<18;i++){matrix.makeTranslation(0,.009,-.145+i*.29/17);blades.setMatrixAt(i,matrix);}blades.instanceMatrix.needsUpdate=true;blades.computeBoundingBox();blades.computeBoundingSphere();root.add(blades);
  root.traverse(n=>{if(n.isMesh){n.castShadow=true;n.receiveShadow=true;}});
  root.userData.overheadStructure=true;root.userData.overheadHeight=CEILING_RETURN_GRILLE.height;
  root.userData.ceilingReturnGrille={...CEILING_RETURN_GRILLE,staticIllustration:true};return root;
}
