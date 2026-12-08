import {readCaptureView,containCaptureFovY} from './capture-view.mjs';
// A static scanned mesh viewer. It never infers HA state or sends model requests.
export const MAX_SCAN_BYTES = 25 * 1024 * 1024;
const assetPath = /^\/api\/home3d\/scans\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.glb$/i;
function problem(message) { return Error(message); }
export function inspectScanBuffer(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 28 || buffer.byteLength > MAX_SCAN_BYTES)
    throw problem('扫描模型无效，或超过 25MB');
  const view = new DataView(buffer);
  if (view.getUint32(0,true)!==0x46546c67 || view.getUint32(4,true)!==2 || view.getUint32(8,true)!==buffer.byteLength)
    throw problem('请选择有效的 GLB 2.0 扫描模型');
  const length=view.getUint32(12,true);
  if (view.getUint32(16,true)!==0x4e4f534a || length%4 || length>2*1024*1024 || 20+length+8>buffer.byteLength)
    throw problem('扫描模型结构无效');
  let json;
  try { json=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(buffer,20,length))); }
  catch { throw problem('扫描模型资料无法读取'); }
  const bin=20+length;
  if (view.getUint32(bin+4,true)!==0x004e4942 || bin+8+view.getUint32(bin,true)!==buffer.byteLength)
    throw problem('扫描模型需自带全部材质与几何数据');
  const visit = value => {
    if (!value || typeof value!=='object') return;
    for (const [key,item] of Object.entries(value)) {
      if (key==='uri') throw problem('模型不能引用外部文件，请导出自包含 GLB');
      if (key==='extensions' && item && Object.keys(item).some(name=>name!=='KHR_materials_unlit'))
        throw problem('扫描模型包含暂不支持的扩展，请导出普通 GLB');
      visit(item);
    }
  };
  visit(json);
  if (json.asset?.version!=='2.0' || !Array.isArray(json.buffers) || json.buffers.length!==1 ||
      json.buffers[0].byteLength>view.getUint32(bin,true) || !json.meshes?.length ||
      json.extensionsRequired?.some(name=>name!=='KHR_materials_unlit') || json.skins?.length || json.animations?.length)
    throw problem('仅支持静态、自包含的 GLB 扫描模型');
  if ((json.accessors||[]).reduce((sum,item)=>sum+(Number.isSafeInteger(item.count)&&item.count>=0?item.count:MAX_SCAN_BYTES),0)>4000000)
    throw problem('扫描模型过于复杂，请先简化后导入');
  return json;
}
export async function fetchScanBytes(url, {signal,request=fetch}={}) {
  if (typeof url!=='string' || !assetPath.test(url)) throw problem('扫描模型地址无效');
  const response=await request(url,{signal,credentials:'same-origin',redirect:'error',cache:'no-store'});
  if (!response.ok) throw problem(response.status===401?'请重新登录后查看扫描模型':'扫描模型读取失败，请重试');
  const declared=Number(response.headers.get('content-length'));
  if (declared>MAX_SCAN_BYTES) throw problem('扫描模型超过 25MB');
  if (!response.body?.getReader) throw problem('当前浏览器不支持流式读取模型');
  const reader=response.body.getReader(),parts=[];let size=0;
  try {
    while (true) {
      const {value,done}=await reader.read();if(done)break;
      size+=value.byteLength;
      if(size>MAX_SCAN_BYTES)throw problem('扫描模型超过 25MB');
      parts.push(value);
    }
  } catch(error) { await reader.cancel().catch(()=>{});throw error; }
  finally { reader.releaseLock(); }
  const result=new Uint8Array(size);let offset=0;
  for(const part of parts){result.set(part,offset);offset+=part.byteLength;}
  inspectScanBuffer(result.buffer);return result.buffer;
}
function releaseScenes(scenes) {
  const geometries=new Set(),materials=new Set(),textures=new Set(),images=new Set();
  for(const scene of scenes||[])scene?.traverse(object=>{
    if(object.geometry)geometries.add(object.geometry);
    for(const material of Array.isArray(object.material)?object.material:object.material?[object.material]:[]) {
      materials.add(material);
      for(const value of Object.values(material))if(value?.isTexture){textures.add(value);if(value.image)images.add(value.image);}
    }
  });
  for(const geometry of geometries)geometry.dispose();
  for(const texture of textures)texture.dispose();
  for(const material of materials)material.dispose();
  for(const image of images)image.close?.();
}
export class ScanScene {
  constructor(host) {
    this.host=host;this.active=false;this.disposed=false;this.epoch=0;this.assetScenes=[];
    this.visibility=()=>{if(document.hidden)this.stopFrame();else this.invalidate();};
    document.addEventListener('visibilitychange',this.visibility);
    this.resize=new ResizeObserver(()=>this.resizeView());this.resize.observe(host);
  }
  async initialize() {
    if(this.renderer)return;
    const [THREE,{OrbitControls}]=await Promise.all([import('/vendor/three/three.module.min.js'),import('/vendor/three/OrbitControls.js')]);
    if(this.disposed)throw problem('扫描视图已关闭');
    if(this.renderer)return;
    this.THREE=THREE;this.scene=new THREE.Scene();this.scene.background=new THREE.Color(0x202426);
    this.scene.add(new THREE.HemisphereLight(0xffffff,0x6b6962,2));
    const light=new THREE.DirectionalLight(0xffffff,2);light.position.set(3,6,4);this.scene.add(light);
    this.camera=new THREE.PerspectiveCamera(45,1,.01,10000);
    try{this.renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'low-power'});}
    catch{throw problem('当前设备无法显示扫描模型，可继续使用空间 3D 和设备列表');}
    this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio||1,1.5));
    this.renderer.outputColorSpace=THREE.SRGBColorSpace;
    this.renderer.domElement.style.cssText='display:block;width:100%;height:100%;touch-action:none';
    this.renderer.domElement.tabIndex=0;this.renderer.domElement.setAttribute('aria-label','静态扫描模型，拖动旋转、双指缩放；设备通过旁边的设备列表操作');
    this.host.append(this.renderer.domElement);
    this.Controls=OrbitControls;
    this.controls=new OrbitControls(this.camera,this.renderer.domElement);
    // On-demand change events avoid an idle animation loop and hidden GPU work.
    this.controls.enableDamping=false;this.controls.addEventListener('change',()=>this.invalidate());
    this.resizeView();
  }
  async load(url) {
    if(this.disposed)throw problem('扫描视图已关闭');
    this.controller?.abort();const controller=new AbortController();this.controller=controller;const epoch=++this.epoch;
    let gltf;const timer=setTimeout(()=>controller.abort(),45000);
    const current=()=>!this.disposed&&!controller.signal.aborted&&epoch===this.epoch;
    try {
      const bytes=await fetchScanBytes(url,{signal:controller.signal});
      const [{GLTFLoader}]=await Promise.all([import('/vendor/three/GLTFLoader.js'),this.initialize()]);
      if(!current())throw new DOMException('扫描视图已切换','AbortError');
      const manager=new this.THREE.LoadingManager();
      manager.setURLModifier(resource=>{
        if(!resource.startsWith('blob:'))throw problem('扫描模型不能读取外部素材');
        return resource;
      });
      gltf=await new GLTFLoader(manager).parseAsync(bytes,'');
      const textures=await gltf.parser.getDependencies('texture');
      if(textures.some(texture=>!texture?.isTexture||!texture.image))throw problem('实景贴图未完整载入，请重试；原模型保持不变');
      if(!current())throw new DOMException('扫描视图已切换','AbortError');
      gltf.scene.updateMatrixWorld(true);
      const box=new this.THREE.Box3().setFromObject(gltf.scene),size=box.getSize(new this.THREE.Vector3());
      const values=[...box.min.toArray(),...box.max.toArray()];
      if(box.isEmpty()||values.some(value=>!Number.isFinite(value))||Math.max(...size.toArray())>10000||size.length()<.000001)
        throw problem('扫描模型的尺寸无效，请检查导出单位');
      let vertices=0,triangles=0;
      gltf.scene.traverse(object=>{if(object.isMesh){vertices+=object.geometry?.attributes?.position?.count||0;triangles+=(object.geometry?.index?.count||object.geometry?.attributes?.position?.count||0)/3;}});
      if(!vertices||vertices>1000000||triangles>1000000)throw problem('扫描模型过于复杂，请先简化后导入');
      const capture=readCaptureView(gltf);
      if(gltf.parser.json.extras?.homesenseCapture&&!capture)throw problem('照片重建的拍摄视角无效，请重新导出');
      if(capture){
        const position=new this.THREE.Vector3(...capture.position),radius=Math.max(size.length(),.001);
        const direction=new this.THREE.Vector3(0,0,-1).applyQuaternion(new this.THREE.Quaternion(...capture.quaternion));
        if(position.distanceTo(box.getCenter(new this.THREE.Vector3()))>radius*10 || !new this.THREE.Ray(position,direction).intersectsBox(box))throw problem('照片重建的拍摄视角与几何范围不匹配');
      }
      const old=this.assetScenes;
      for(const scene of old)this.scene.remove(scene);
      this.assetScenes=gltf.scenes?.length?gltf.scenes:[gltf.scene];this.model=gltf.scene;this.bounds=box;this.capture=capture;
      this.scene.add(this.model);gltf=null;releaseScenes(old);this.fit();
    } catch(error) {
      if(gltf)releaseScenes(gltf.scenes?.length?gltf.scenes:[gltf.scene]);
      throw error;
    } finally { clearTimeout(timer);if(this.controller===controller)this.controller=null; }
  }
  fit() {
    if(!this.model||!this.renderer)return;
    if(this.capture){this.fitCapture();return;}
    this.controls.enablePan=true;this.controls.enableZoom=true;this.controls.minAzimuthAngle=-Infinity;this.controls.maxAzimuthAngle=Infinity;this.controls.minPolarAngle=0;this.controls.maxPolarAngle=Math.PI;
    this.camera.fov=45;this.setCameraUp(new this.THREE.Vector3(0,1,0));
    this.renderer.domElement.setAttribute('aria-label','静态扫描模型，拖动旋转、双指缩放；设备通过旁边的设备列表操作');
    const THREE=this.THREE,size=this.bounds.getSize(new THREE.Vector3()),center=this.bounds.getCenter(new THREE.Vector3());
    const radius=Math.max(size.length()/2,.001),aspect=Math.max(this.camera.aspect,.2);
    const fov=this.camera.fov*Math.PI/180,distance=radius/Math.sin(Math.min(fov,2*Math.atan(Math.tan(fov/2)*aspect))/2)*1.15;
    this.camera.position.copy(center).add(new THREE.Vector3(1,.7,1).normalize().multiplyScalar(distance));
    this.camera.near=Math.max(radius/1000,.00001);this.camera.far=Math.max(distance+radius*20,1);this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);this.controls.minDistance=radius*.05;this.controls.maxDistance=radius*30;
    this.controls.update();this.invalidate();
  }
  setCameraUp(up) {
    if(this.camera.up.distanceToSquared(up)<1e-12)return;
    // OrbitControls derives its spherical basis at construction. Recreate it
    // when changing camera up; do not mutate its private quaternion caches.
    const enabled=this.controls.enabled;
    this.controls.dispose();this.camera.up.copy(up);
    const Controls=this.Controls || this.controls.constructor;
    this.controls=new Controls(this.camera,this.renderer.domElement);
    this.controls.enabled=enabled;this.controls.enableDamping=false;
    this.controls.addEventListener('change',()=>this.invalidate());
  }
  fitCapture() {
    const THREE=this.THREE,profile=this.capture;
    const position=new THREE.Vector3(...profile.position),orientation=new THREE.Quaternion(...profile.quaternion);
    const direction=new THREE.Vector3(0,0,-1).applyQuaternion(orientation);
    const center=this.bounds.getCenter(new THREE.Vector3()),radius=Math.max(this.bounds.getSize(new THREE.Vector3()).length(),.001);
    const depth=Math.max(radius*.05,center.clone().sub(position).dot(direction));
    this.camera.position.copy(position);this.camera.quaternion.copy(orientation);
    this.setCameraUp(new THREE.Vector3(0,1,0).applyQuaternion(orientation));
    this.renderer.domElement.setAttribute('aria-label','照片重建的可见表面，可拖动微调视角；不支持环绕与缩放');
    this.camera.fov=containCaptureFovY(profile.fovY,profile.aspect,this.camera.aspect)??profile.fovY;
    this.camera.near=Math.max(.00001,Math.min(profile.near,depth*.01));this.camera.far=Math.max(profile.far,depth+radius*2);this.camera.updateProjectionMatrix();
    this.controls.target.copy(position).addScaledVector(direction,depth);
    this.controls.enablePan=false;this.controls.enableZoom=false;
    const aligned=position.clone().sub(this.controls.target).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(this.camera.up,new THREE.Vector3(0,1,0)));
    const spherical=new THREE.Spherical().setFromVector3(aligned),range=profile.parallaxDegrees*Math.PI/180;
    this.controls.minDistance=depth;this.controls.maxDistance=depth;
    this.controls.minAzimuthAngle=spherical.theta-range;this.controls.maxAzimuthAngle=spherical.theta+range;
    this.controls.minPolarAngle=Math.max(.01,spherical.phi-range);this.controls.maxPolarAngle=Math.min(Math.PI-.01,spherical.phi+range);
    this.controls.update();this.invalidate();
  }
  resizeView() {
    if(!this.renderer||this.disposed)return;
    const width=Math.max(1,this.host.clientWidth),height=Math.max(1,this.host.clientHeight);
    this.renderer.setSize(width,height,false);this.camera.aspect=width/height;if(this.capture)this.camera.fov=containCaptureFovY(this.capture.fovY,this.capture.aspect,this.camera.aspect)??this.capture.fovY;this.camera.updateProjectionMatrix();this.invalidate();
  }
  invalidate() {
    if(!this.active||this.disposed||document.hidden||!this.renderer||this.frame)return;
    this.frame=requestAnimationFrame(()=>{this.frame=null;if(this.active&&!this.disposed&&!document.hidden)this.renderer.render(this.scene,this.camera);});
  }
  stopFrame(){if(this.frame){cancelAnimationFrame(this.frame);this.frame=null;}}
  setActive(active) {
    this.active=Boolean(active)&&!this.disposed;
    if(!this.active){this.stopFrame();this.epoch++;this.controller?.abort();}else this.resizeView();
    if(this.controls)this.controls.enabled=this.active;
  }
  dispose() {
    if(this.disposed)return;
    this.setActive(false);this.disposed=true;this.resize.disconnect();document.removeEventListener('visibilitychange',this.visibility);
    this.controls?.dispose();releaseScenes(this.assetScenes);this.assetScenes=[];this.model=null;
    this.renderer?.dispose();this.renderer?.forceContextLoss();this.renderer?.domElement.remove();this.renderer=null;
  }
}
