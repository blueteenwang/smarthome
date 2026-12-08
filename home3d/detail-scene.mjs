// Opt-in visual reference. This never infers furniture identity or writes a layout.
import * as THREE from '/vendor/three/three.module.min.js';
import { createSurfaceMaterial } from './surface-materials.mjs';
import { softenFurniture } from './soft-furniture.mjs';
const loadReferenceSofa = options => import('./reference-models.mjs').then(module => module.loadReferenceSofa(options));

export class DetailScene {
  constructor(view, disposeTree, {loadModel = loadReferenceSofa} = {}) {
    this.view = view;
    this.loadModel = loadModel;
    this.disposeTree = disposeTree;
    this.enabled = false;
    this.epoch = 0;
    this.pending = [];
  }
  setEnabled(enabled) {
    if (this.enabled === Boolean(enabled)) return;
    this.enabled = Boolean(enabled);
    this.epoch++;
    const view = this.view;
    if (this.enabled) {
      // A local studio environment supplies broad reflections, without HDR downloads.
      const studio = new THREE.Scene();
      studio.background = new THREE.Color('#babdb9');
      for (const [x,y,z,w,h,power] of [[-5,5,0,4,5,4],[2,7,-3,5,3,3],[4,3,4,3,4,2]]) {
        const panel = new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshBasicMaterial({color:new THREE.Color().setScalar(power),side:THREE.DoubleSide}));
        panel.position.set(x,y,z); panel.lookAt(0,0,0); studio.add(panel);
      }
      let pmrem;
      try { pmrem = new THREE.PMREMGenerator(view.renderer); this.environment = pmrem.fromScene(studio,.04,.1,30); }
      catch { this.environment?.dispose(); this.environment = null; this.enabled = false; return false; }
      finally { pmrem?.dispose(); this.disposeTree(studio); }
      this.previousEnvironment = view.scene.environment;
      this.previousIntensity = view.scene.environmentIntensity;
      view.scene.environment = this.environment.texture;
      view.scene.environmentIntensity = .55;
      this.lightSettings = view.scene.children.filter(n=>n.isLight).map(light=>({light,intensity:light.intensity}));
      for (const {light} of this.lightSettings) light.intensity *= light.isHemisphereLight ? .32 : .75;
    } else {
      view.scene.environment = this.previousEnvironment || null;
      view.scene.environmentIntensity = this.previousIntensity;
      this.environment?.dispose(); this.environment = null;
      for (const {light,intensity} of this.lightSettings || []) light.intensity = intensity;
    }
  }
  beginLayout(layout) {
    this.epoch++; this.pending = []; this.count = 0;
    this.roomId = layout?.rooms?.find(room=>room.decor?.reconstruction?.items?.some(item=>item.kind === 'sofa'))?.id || layout?.rooms?.[0]?.id;
  }
  floor(room, mesh) {
    if (!this.enabled || room.id !== this.roomId) return;
    // Architectural floors already own metre-scale grain and user color.
    if(mesh.material?.userData?.floorSurface?.procedural)return;
    const kind = globalThis.HomeLayout.roomKind(room);
    const finish = room.decor?.floor;
    const stone = ['stone','tile'].includes(finish) || ((!finish || finish === 'auto') && ['kitchen','bath','balcony'].includes(kind));
    mesh.material.map?.dispose(); mesh.material.dispose();
    const customColor=/^#[a-f0-9]{6}$/i.test(room.decor?.floorColor||'')?room.decor.floorColor:undefined;
    mesh.material = finish==='plain'
      ? new THREE.MeshStandardMaterial({color:customColor||'#c9c3b8',roughness:.9,metalness:0})
      : createSurfaceMaterial(THREE,{surface:stone?'stone':'wood',color:customColor||(stone?'#cac8bf':finish === 'walnut'?'#70513a':'#a68b6a')});
  }
  furniture(room, group) {
    if (!this.enabled || room.id !== this.roomId) return;
    const records = room.decor?.reconstruction?.items || [];
    for (const object of group.children) {
      const index = /^observed_(\d+)$/.exec(object.userData.key || '');
      const record = index && records[Number(index[1])];
      if (record) softenFurniture(object, record);
      if (!record || record.kind !== 'sofa' || object.userData.model && object.userData.model!=='sofa' || !object.visible || this.count++ >= 1) continue;
      const epoch = this.epoch;
      const request = this.loadModel({width:record.width,depth:record.depth,height:record.height}).then(model=>{
        if (!this.enabled || epoch !== this.epoch || !object.parent) { this.disposeTree(model); return false; }
        const color=object.userData.color;
        if(/^#[a-f\d]{6}$/i.test(color||''))model.traverse(node=>{
          for(const material of Array.isArray(node.material)?node.material:node.material?[node.material]:[])if(material.color){const b=(material.color.r+material.color.g+material.color.b)/3;if(b>.07)material.color.set(color).multiplyScalar(.65+Math.min(1,b)*.35);}
        });
        for (const child of [...object.children]) { object.remove(child); this.disposeTree(child); }
        object.add(model);
        object.userData.referenceModel = 'licensed-sofa-reference';
        return true;
      }).catch(()=>false); // Keep the existing geometry when the local asset fails.
      this.pending.push(request);
    }
  }
  settled() { return Promise.all(this.pending); }
  dispose() { this.setEnabled(false); this.epoch++; }
}
