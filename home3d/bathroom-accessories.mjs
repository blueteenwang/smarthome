// Static visual accessory only. Device domains and services stay with the source.
export const WALL_TOWEL_RACK=Object.freeze({width:.55,height:.9,depth:.12,bottom:-.45,top:.45,front:'+z',centerOrigin:true});
export function createWallTowelRack(T){
  const root=new T.Group(),silver=new T.MeshStandardMaterial({color:'#aeb9bd',roughness:.34,metalness:.65}),linen=new T.MeshStandardMaterial({color:'#e6e3d9',roughness:.95,metalness:0});
  silver.name='adjustable_silver_towel_rail';silver.userData.furnitureFinish=true;linen.name='fixed_folded_light_towel';linen.userData.furnitureFinish=false;
  const batch=(name,parts,material)=>{const mesh=new T.InstancedMesh(new T.BoxGeometry(1,1,1),material,parts.length),matrix=new T.Matrix4();for(let i=0;i<parts.length;i++){const p=parts[i],q=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),p.angle||0);matrix.compose(new T.Vector3(...p.position),q,new T.Vector3(...p.size));mesh.setMatrixAt(i,matrix);}mesh.name=name;mesh.castShadow=true;mesh.receiveShadow=true;mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingBox();mesh.computeBoundingSphere();root.add(mesh);return mesh;};
  const parts=[],angle=Math.atan(.03/.88);
  for(const sign of [-1,1])parts.push({size:[.022,.88,.022],position:[sign*.24,0,-.018],angle:-sign*angle});
  for(const y of [-.33,-.20,-.07,.06,.19,.32])parts.push({size:[.46+(y+.33)/.65*.05,.018,.022],position:[0,y,-.018]});
  parts.push({size:[.47,.018,.022],position:[0,-.441,-.018]});
  for(const z of [-.05,-.025,0,.025,.05])parts.push({size:[.55,.018,.02],position:[0,.441,z]});
  for(const x of [-.265,.265])parts.push({size:[.02,.018,.12],position:[x,.414,0]});
  for(const x of [-.235,.235])for(const y of [-.32,.32])parts.push({size:[.036,.036,.031],position:[x,y,-.0445]});
  batch('static_ladder_and_top_shelf',parts,silver);
  batch('one_folded_towel',[
    {size:[.21,.27,.009],position:[.045,-.05,.0155]},
    {size:[.20,.20,.007],position:[.045,-.015,-.0125]},
    {size:[.21,.018,.032],position:[.045,.083,.003]}],linen);
  root.userData.towelRack={...WALL_TOWEL_RACK,procedural:true,static:true,temperatureIndicated:false,lightIncluded:false};return root;
}
