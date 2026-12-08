import {createChaiseFabric,roundedBox} from './chaise-sofa.mjs';

export const SOFT_FURNITURE=Object.freeze({
  lounge_armchair:Object.freeze({width:.88,depth:.88,height:.86}),
  upholstered_chair:Object.freeze({width:.54,depth:.58,height:.84}),
  waterfall_marble_island:Object.freeze({width:1.5,depth:.75,height:.9}),
  waterfall_wood_island:Object.freeze({width:1.5,depth:.75,height:.9}),
  marble_island:Object.freeze({width:1.5,depth:.75,height:.9}),
  island:Object.freeze({width:1.5,depth:.75,height:.9}),
});

// An open U-shaped, fully upholstered shell with a softly rolled cross-section.
// Its back flows continuously into both arms instead of joining box panels.
function bucketShell(THREE,{rx,rz,z,bottom,top,armTop,thickness}) {
  const vertices=[],indices=[],angles=[],ends=[-2.28,-Math.PI/2,0,Math.PI/2,2.28],around=16;
  for(let section=0;section<4;section++)for(let i=0;i<8;i++)angles.push(ends[section]+(ends[section+1]-ends[section])*i/8);angles.push(ends[4]);
  for(const angle of angles){
    const upper=armTop+(top-armTop)*Math.pow(Math.max(0,Math.cos(angle/2.28*Math.PI/2)),1.25),middle=(bottom+upper)/2;
    for(let j=0;j<=around;j++){
      const phase=j/around*Math.PI*2,r=thickness*Math.cos(phase);
      vertices.push((rx+r)*Math.sin(angle),middle+(upper-bottom)/2*Math.sin(phase),(rz+r)*Math.cos(angle)+z);
    }
  }
  for(let i=0;i<angles.length-1;i++)for(let j=0;j<around;j++){
    const a=i*(around+1)+j,b=a+around+1;indices.push(a,b,a+1,b,b+1,a+1);
  }
  // Close the arm tips with padded oval ends, retaining the open seat entrance.
  for(const end of [0,angles.length-1]){
    const angle=angles[end],center=vertices.length/3;vertices.push(rx*Math.sin(angle),(bottom+armTop)/2,rz*Math.cos(angle)+z);
    for(let j=0;j<around;j++){const a=end*(around+1)+j;if(end===0)indices.push(center,a+1,a);else indices.push(center,a,a+1)}
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geometry.setIndex(indices);geometry.computeVertexNormals();
  const normals=geometry.attributes.normal,normal=new THREE.Vector3();
  for(let i=0;i<angles.length;i++){
    const first=i*(around+1),last=first+around;
    normal.set(normals.getX(first)+normals.getX(last),normals.getY(first)+normals.getY(last),normals.getZ(first)+normals.getZ(last)).normalize();
    normals.setXYZ(first,normal.x,normal.y,normal.z);normals.setXYZ(last,normal.x,normal.y,normal.z);
  }
  return geometry;
}

function chairLegs(THREE,{x,z,height}) {
  const positions=[],normals=[],yAxis=new THREE.Vector3(0,1,0);
  const append=(geometry,matrix)=>{
    const source=geometry.index?geometry.toNonIndexed():geometry;source.applyMatrix4(matrix);
    positions.push(...source.attributes.position.array);normals.push(...source.attributes.normal.array);
    if(source!==geometry)source.dispose();geometry.dispose();
  };
  for(const sx of [-1,1])for(const sz of [-1,1]){
    const lower=new THREE.Vector3(sx*x,.014,sz*z),upper=new THREE.Vector3(sx*x*.79,height,sz*z*.78),direction=upper.clone().sub(lower),center=lower.clone().add(upper).multiplyScalar(.5);
    const rotation=new THREE.Quaternion().setFromUnitVectors(yAxis,direction.clone().normalize());
    append(new THREE.CylinderGeometry(.012,.014,direction.length(),10),new THREE.Matrix4().compose(center,rotation,new THREE.Vector3(1,1,1)));
    append(new THREE.SphereGeometry(.012,8,6),new THREE.Matrix4().makeTranslation(lower.x,.012,lower.z));
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));return geometry;
}

// One bounded local texture for the stone surfaces; no photograph, download or live reflection.
function fineGrayMarble(THREE){
  const size=128,data=new Uint8Array(size*size*4),hash=(x,y)=>{const n=Math.sin(x*127.1+y*311.7)*43758.5453;return n-Math.floor(n);};
  const noise=(x,y)=>{const ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy,u=fx*fx*(3-2*fx),v=fy*fy*(3-2*fy);return (hash(ix,iy)*(1-u)+hash(ix+1,iy)*u)*(1-v)+(hash(ix,iy+1)*(1-u)+hash(ix+1,iy+1)*u)*v;};
  const fbm=(x,y)=>noise(x,y)*.57+noise(x*2.07+13.2,y*2.07+7.8)*.28+noise(x*4.31+5.6,y*4.31+19.1)*.15;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=x/size,v=y/size,qx=fbm(u*3.1+4.3,v*2.7+8.2),qy=fbm(u*2.9+17.6,v*3.3+2.4);
    const wx=u*4.7+(qx-.5)*3.1,wy=v*3.9+(qy-.5)*3.1,cloud=fbm(wx,wy);
    // Irregular contours in a warped mineral field, rather than crossing periodic stripes.
    const fold=fbm(wx*1.37+fbm(wx+9.1,wy+3.4)*1.2,wy*1.31+fbm(wx+2.7,wy+12.8)*1.2);
    const boundary=.48+(fbm(wx*.62+8,wy*.62+6)-.5)*.12,distance=Math.abs(fold-boundary);
    const thread=Math.pow(Math.max(0,1-distance*65),1.4),softVein=Math.pow(Math.max(0,1-distance*14),3);
    const shade=Math.round(81+cloud*29+thread*48+softVein*13),i=(y*size+x)*4;data[i]=shade;data[i+1]=shade+1;data[i+2]=shade+1;data[i+3]=255;
  }
  const map=new THREE.DataTexture(data,size,size,THREE.RGBAFormat);map.name='local_fine_gray_marble';map.colorSpace=THREE.SRGBColorSpace;map.magFilter=THREE.LinearFilter;map.minFilter=THREE.LinearMipmapLinearFilter;map.generateMipmaps=true;map.anisotropy=2;map.needsUpdate=true;return map;
}
function waterfallIsland(THREE,group,add,kind,metal){
  const marble=kind==='waterfall_marble_island',cabinet=new THREE.MeshStandardMaterial({color:'#f0efe9',roughness:.43});cabinet.name='wood_waterfall_island_cabinet';cabinet.userData.furnitureFinish=true;
  const surface=new THREE.MeshStandardMaterial({color:marble?'#ffffff':'#92704e',roughness:marble?.27:.58,metalness:0});surface.name=marble?'fixed_fine_gray_marble':'fixed_warm_wood_surface';surface.userData.furnitureFinish=false;if(marble)surface.map=fineGrayMarble(THREE);
  // A thin top and a full waterfall end form one silhouette; the lower dining table stays separate.
  add('waterfall_countertop',new THREE.BoxGeometry(1.5,.035,.75),surface,0,.8825,0);
  add('waterfall_table_connection_end',new THREE.BoxGeometry(.035,.865,.74),surface,-.7275,.4325,0);
  add('recessed_gray_plinth',new THREE.BoxGeometry(1.35,.065,.61),metal,.025,.0325,-.0125);
  add('white_island_carcass',new THREE.BoxGeometry(1.395,.79,.69),cabinet,.0175,.46,-.0125);
  const drawerGeometry=new THREE.BoxGeometry(1.385,.25,.018),drawers=new THREE.InstancedMesh(drawerGeometry,cabinet,3),matrix=new THREE.Matrix4();
  [.2075,.4725,.7375].forEach((y,i)=>{matrix.makeTranslation(.0175,y,.345);drawers.setMatrixAt(i,matrix)});drawers.name='three_handleless_white_drawers';drawers.castShadow=true;drawers.receiveShadow=true;drawers.instanceMatrix.needsUpdate=true;drawers.computeBoundingBox();drawers.computeBoundingSphere();group.add(drawers);
  // Countertop accessories are separate editable components.

}

export function createSoftFurniture(THREE,kind,{stoneMaterial}={}) {
  if(!Object.hasOwn(SOFT_FURNITURE,kind))throw Error('Unsupported soft furniture');
  const group=new THREE.Group(),metal=new THREE.MeshStandardMaterial({color:'#252729',roughness:.52,metalness:.65});metal.name='metal_soft_furniture';
  const add=(name,geometry,material,x=0,y=0,z=0)=>{
    const mesh=new THREE.Mesh(geometry,material);mesh.name=name;mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;group.add(mesh);return mesh;
  };
  if(kind==='lounge_armchair'||kind==='upholstered_chair'){
    const lounge=kind==='lounge_armchair',cloth=createChaiseFabric(THREE);cloth.color.set(lounge?'#d6d0c4':'#c5bca9');cloth.sheenColor.copy(cloth.color);cloth.name='fabric_soft_upholstery';
    add('curved_upholstered_shell',bucketShell(THREE,lounge?{rx:.385,rz:.355,z:.03,bottom:.34,top:.86,armTop:.65,thickness:.055}:{rx:.235,rz:.24,z:.015,bottom:.43,top:.84,armTop:.66,thickness:.035}),cloth);
    add('padded_seat',roundedBox(THREE,lounge?.76:.47,lounge?.15:.105,lounge?.80:.51,lounge?.07:.045),cloth,0,lounge?.395:.445,lounge?-.04:-.035);
    add('slim_splayed_legs',chairLegs(THREE,lounge?{x:.33,z:.31,height:.34}:{x:.225,z:.225,height:.40}),metal);
  }else if(kind==='waterfall_marble_island'||kind==='waterfall_wood_island'){
    waterfallIsland(THREE,group,add,kind,metal);
  }else{
    const cabinet=new THREE.MeshStandardMaterial({color:'#ece9e1',roughness:.6,metalness:0});cabinet.name='wood_island_cabinet';
    const top=kind==='marble_island'?(stoneMaterial||new THREE.MeshPhysicalMaterial({color:'#d4d2cc',roughness:.3,clearcoat:.2})):new THREE.MeshStandardMaterial({color:'#97714c',roughness:.62,metalness:0});
    top.name=kind==='marble_island'?'stone_island_top':'wood_island_top';top.userData.furnitureFinish=false;
    add('recessed_plinth',new THREE.BoxGeometry(1.34,.05,.59),metal,0,.025,0);
    add('island_cabinet',roundedBox(THREE,1.42,.79,.67,.018),cabinet,0,.445,0);
    const drawer=roundedBox(THREE,1.40,.245,.015,.006);
    for(const y of [.19,.455,.72])add('drawer_front',drawer,cabinet,0,y,-.3425);
    add('countertop_shadow_gap',new THREE.BoxGeometry(1.43,.015,.68),metal,0,.8475,0);
    add('countertop',roundedBox(THREE,1.5,.045,.75,.012),top,0,.8775,0);
  }
  group.userData.softFurniture={kind,...SOFT_FURNITURE[kind],front:kind.startsWith('waterfall_')?'+z':'-z',procedural:true};return group;
}
