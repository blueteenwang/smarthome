// Furniture-owned visual emitters. Native HA entities and lighting budgets live elsewhere.
export const DECORATIVE_LIGHT_STYLES=Object.freeze(['strip','panel','spot']);
export function isDecorativeLightFixture(node){
  return node?.userData?.decorativeLight===true||typeof node?.userData?.decorativeLightId==='string';
}
export function isInDecorativeLightFixture(node,stop=null){
  for(let current=node;current;current=current.parent){if(isDecorativeLightFixture(current))return true;if(current===stop)break;}return false;
}
function checked(spec,ids){
  if(!spec||typeof spec!=='object'||typeof spec.id!=='string'||!spec.id||ids.has(spec.id)||!DECORATIVE_LIGHT_STYLES.includes(spec.style))throw Error('装饰灯配置无效');
  for(const key of ['x','y','z','rotation','tilt','width','height','depth'])if(!Number.isFinite(spec[key]))throw Error('装饰灯位置或尺寸无效');
  if(['width','height','depth'].some(key=>spec[key]<=0)||!/^#[a-f0-9]{6}$/i.test(spec.color||''))throw Error('装饰灯尺寸或颜色无效');
  if(spec.lightEntityId!==undefined&&spec.lightEntityId!==''&&!/^(light|switch)\.[a-z0-9_]+$/.test(spec.lightEntityId))throw Error('装饰灯关联设备无效');
  ids.add(spec.id);return spec;
}
export function createDecorativeLightFixtures(T,specs=[]){
  if(!Array.isArray(specs)||specs.length>16)throw Error('每件家具最多添加16个装饰灯');
  const ids=new Set();specs.forEach(spec=>checked(spec,ids));
  const root=new T.Group(),geometries=new Map();root.name='furniture_decorative_lights';root.userData={decorativeLight:true,decorativeLightFixtures:true};
  for(const spec of specs){
    const key=spec.style==='spot'?'spot':'box';if(!geometries.has(key)){const geometry=key==='spot'?new T.CylinderGeometry(.5,.5,1,24):new T.BoxGeometry(1,1,1);if(key==='spot')geometry.rotateX(Math.PI/2);geometries.set(key,geometry);}
    const material=new T.MeshStandardMaterial({color:'#e8e6e0',emissive:spec.color,emissiveIntensity:0,roughness:.65,metalness:0});
    material.name='furniture_decorative_light_diffuser';material.userData={furnitureFinish:false,furnitureLightRole:'decorative',decorativeLightId:spec.id,decorativeLightColor:spec.color};
    const light=new T.Group();light.name='furniture_decorative_light';light.position.set(spec.x,spec.y,spec.z);light.rotation.order='YXZ';light.rotation.y=-spec.rotation*Math.PI/180;light.rotation.x=spec.tilt*Math.PI/180;
    light.userData={decorativeLightId:spec.id,decorativeLight:{...spec},lightEntityId:spec.lightEntityId||''};
    const mesh=new T.Mesh(geometries.get(key),material);mesh.name='decorative_light_'+spec.style;mesh.scale.set(spec.width,spec.height,spec.depth);mesh.castShadow=false;mesh.receiveShadow=false;mesh.userData={decorativeLight:true,decorativeLightId:spec.id};light.add(mesh);root.add(light);
  }
  return root;
}
/** Bounds in the physical host's original local metres, before its saved scale.
 * Ignore new emitters and hidden placeholder children, but allow a hidden host. */
export function decorativeLightHostBounds(T,host){
  host.updateWorldMatrix(true,true);const bounds=new T.Box3(),inverse=host.matrixWorld.clone().invert(),matrix=new T.Matrix4();
  host.traverse(node=>{
    if(!node.isMesh||!node.geometry||isInDecorativeLightFixture(node,host))return;
    for(let current=node;current&&current!==host;current=current.parent)if(current.visible===false)return;
    const materials=Array.isArray(node.material)?node.material:[node.material];if(!materials.some(material=>!material||material.visible!==false))return;
    if(node.isInstancedMesh)node.computeBoundingBox();else node.geometry.computeBoundingBox();const local=node.isInstancedMesh?node.boundingBox:node.geometry.boundingBox;if(!local||local.isEmpty())return;
    matrix.multiplyMatrices(inverse,node.matrixWorld);bounds.union(local.clone().applyMatrix4(matrix));
  });
  return bounds;
}
function disposeFixtures(root){const geometries=new Set(),materials=new Set();root.traverse(node=>{if(node.geometry)geometries.add(node.geometry);for(const material of Array.isArray(node.material)?node.material:node.material?[node.material]:[])materials.add(material)});for(const geometry of geometries)geometry.dispose();for(const material of materials)material.dispose();}
/** Called after host placement, scale and tint. The host transform subsequently
 * carries attachment positions and dimensions; no inverse scale or HA write. */
export function attachDecorativeLightFixtures(T,host,configuration={}){
  if(configuration.builtInLightsEnabled!==undefined&&typeof configuration.builtInLightsEnabled!=='boolean')throw Error('默认装饰灯开关无效');
  const specs=configuration.decorativeLights===undefined?[]:configuration.decorativeLights;if(!Array.isArray(specs)||specs.length>16)throw Error('每件家具最多添加16个装饰灯');
  const replacement=specs.length?createDecorativeLightFixtures(T,specs):null;
  let origin=null;if(replacement){const bounds=decorativeLightHostBounds(T,host);if(bounds.isEmpty()){disposeFixtures(replacement);throw Error('无法确定家具的装饰灯位置基准');}origin=bounds.getCenter(new T.Vector3());origin.y=bounds.min.y;replacement.position.copy(origin);}
  for(const child of [...host.children])if(child.userData?.decorativeLightFixtures===true){host.remove(child);disposeFixtures(child);}
  host.userData.builtInLightsEnabled=configuration.builtInLightsEnabled!==false;
  if(replacement){host.add(replacement);host.userData.decorativeLightOrigin={x:origin.x,y:origin.y,z:origin.z};}else delete host.userData.decorativeLightOrigin;
  return replacement;
}
