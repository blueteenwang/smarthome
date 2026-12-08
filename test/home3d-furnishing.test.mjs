import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import Model from "../home-layout-model.js";
// The browser uses a root-relative vendored Three.js URL; remap only that import for this CPU geometry test.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "furniture-geometry-"));
const source = fs
  .readFileSync(new URL("../home3d/objects.mjs", import.meta.url), "utf8").replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!([].includes(spec))?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replaceAll("'./chaise-sofa.mjs'",JSON.stringify(new URL('../home3d/chaise-sofa.mjs',import.meta.url).href)).replaceAll("'./angled-sofa.mjs'",JSON.stringify(new URL('../home3d/angled-sofa.mjs',import.meta.url).href)).replaceAll("'./media-wall.mjs'",JSON.stringify(new URL('../home3d/media-wall.mjs',import.meta.url).href)).replaceAll("'./soft-furnishings.mjs'",JSON.stringify(new URL('../home3d/soft-furnishings.mjs',import.meta.url).href)).replaceAll("'./decorative-lights.mjs'",JSON.stringify(new URL('../home3d/decorative-lights.mjs',import.meta.url).href)).replaceAll("'./lighting.mjs'",JSON.stringify(new URL('../home3d/lighting.mjs',import.meta.url).href)).replaceAll("'./bedroom-furnishings.mjs'",JSON.stringify(new URL('../home3d/bedroom-furnishings.mjs',import.meta.url).href)).replaceAll("'./utility-cabinet.mjs'",JSON.stringify(new URL('../home3d/utility-cabinet.mjs',import.meta.url).href)).replaceAll("'./central-air.mjs'",JSON.stringify(new URL('../home3d/central-air.mjs',import.meta.url).href)).replaceAll("'./display-cabinet.mjs'",JSON.stringify(new URL('../home3d/display-cabinet.mjs',import.meta.url).href)).replaceAll("'./laundry-furnishings.mjs'",JSON.stringify(new URL('../home3d/laundry-furnishings.mjs',import.meta.url).href)).replaceAll("'./drying-rack.mjs'",JSON.stringify(new URL('../home3d/drying-rack.mjs',import.meta.url).href)).replaceAll("'./television-screen.mjs'",JSON.stringify(new URL('../home3d/television-screen.mjs',import.meta.url).href)).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replaceAll("'./xiaoai-speaker-visual.mjs'",JSON.stringify(new URL('../home3d/xiaoai-speaker-visual.mjs',import.meta.url).href)).replaceAll("'./device-visual-motion.mjs'",JSON.stringify(new URL('../home3d/device-visual-motion.mjs',import.meta.url).href))
  .replace(
    '"/vendor/three/three.module.min.js"',
    JSON.stringify(
      pathToFileURL(path.resolve("vendor/three/three.module.min.js")).href,
    ),
  );
fs.writeFileSync(path.join(dir, "objects.mjs"), source.replaceAll("'./cover-state.mjs'",JSON.stringify(new URL('../home3d/cover-state.mjs',import.meta.url).href)).replace("'./device-presentation.mjs'",
  JSON.stringify(new URL("../home3d/device-presentation.mjs", import.meta.url).href)));
const { furnishingObject, deviceObject } = await import(
  pathToFileURL(path.join(dir, "objects.mjs")).href
);
const THREE = await import(
  pathToFileURL(path.resolve("vendor/three/three.module.min.js")).href
);
globalThis.HomeLayout = Model;
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const room = () => ({
  id: "synthetic",
  name: "虚构客厅",
  spaceId: null,
  x: 0,
  z: 0,
  rotation: 0,
  height: 2.7,
  color: "#456789",
  points: [
    { x: 0, z: 0 },
    { x: 6, z: 0 },
    { x: 6, z: 5 },
    { x: 0, z: 5 },
  ],
  openings: [],
});
test("furnishing geometry exposes independent semantic objects that remain inside the room", () => {
  for (const name of [
    "虚构客厅",
    "虚构卧室",
    "虚构书房",
    "虚构厨房",
    "虚构卫浴",
    "虚构阳台",
  ]) {
    const r = { ...room(), name, decor: {kind: Model.roomPurpose({name})} };
    const object = furnishingObject(r);
    assert.ok(object.children.length >= 2);
    const ids = new Set();
    let meshes = 0;
    object.updateMatrixWorld(true);
    for (const child of object.children) {
      assert.equal(child.userData.type, "furniture");
      assert.ok(child.userData.label);
      assert.ok(!ids.has(child.userData.id));
      ids.add(child.userData.id);
      const b = new THREE.Box3().setFromObject(child);
      for (const x of [b.min.x, b.max.x])
        for (const z of [b.min.z, b.max.z])
          assert.ok(
            Model.inside({ x, z }, r.points),
            JSON.stringify({ name, item: child.userData.key, x, z }),
          );
      assert.ok(b.max.y <= r.height + 0.02);
    }
    object.traverse((node) => {
      if (node.isMesh) meshes++;
    });
    assert.ok(meshes < 110, "bounded geometry complexity");
  }
});
test("individual object overrides and custom appliance models survive geometry regeneration", () => {
  const r = room();
  r.decor = {
    kind: "living",
    rotation: 0,
    scale: 1,
    x: 0,
    z: 0,
    items: [
      {
        id: "living_sofa",
        x: 3,
        z: 2,
        rotation: 45,
        scale: 0.8,
        hidden: true,
        name: "虚构沙发别名",
      },
      {
        id: "custom_fixture",
        model: "washer",
        x: 2,
        z: 2,
        rotation: 90,
        scale: 0.7,
        name: "虚构洗衣机",
      },
    ],
  };
  const object = furnishingObject(r),
    sofa = object.children.find((x) => x.userData.key === "living_sofa"),
    washer = object.children.find((x) => x.userData.key === "custom_fixture");
  assert.equal(sofa.visible, false);
  assert.equal(sofa.position.x, 3);
  assert.equal(sofa.position.z, 2);
  assert.equal(sofa.userData.label, "虚构沙发别名");
  assert.ok(Math.abs(sofa.rotation.y + Math.PI / 4) < 0.0001);
  assert.equal(washer.userData.model, "washer");
  assert.equal(washer.position.x, 2);
  assert.ok(Math.abs(washer.rotation.y + Math.PI / 2) < 0.0001);
});

test('device appearance changes only its mesh while retaining the real HA identity',async()=>{
  const {deviceObject,appearanceColor}=await import(pathToFileURL(path.join(dir,'objects.mjs')).href);
  const entity={entity_id:'switch.synthetic_socket',state:'on',attributes:{}};
  const object=deviceObject(entity,{x:1,z:1,y:0.35,rotation:0,appearance:{model:'fridge',color:'#aaccee'}});
  assert.equal(object.userData.id,entity.entity_id);
  assert.equal(entity.entity_id,'switch.synthetic_socket');
  assert.equal(object.userData.color,0xaaccee);assert.equal(object.userData.visualKind,'fridge');
  assert.equal(appearanceColor(entity.entity_id,{model:'fridge',color:'#aaccee'}),'#aaccee');
  let visibleBodyBoxes=0;
  object.traverseVisible(child=>{
    const materials=Array.isArray(child.material)?child.material:[child.material];
    if(child.isMesh&&child.geometry?.type==='BoxGeometry'&&materials.some(material=>material?.visible!==false))visibleBodyBoxes++;
  });
  assert.ok(visibleBodyBoxes>0,'a visible physical device body remains present below its transform group');
});

test('photo furnishings support bedrooms, study and appliances with finite bounded pickable geometry', () => {
 const samples={bed:[2,2.1,1],desk:[1.5,.7,.8],wardrobe:[1.8,.6,2.2],fridge:[.8,.7,1.9],washer:[.65,.65,.9]};
 assert.ok(Object.isFrozen(Model.reconstructionKinds));
 for(const [kind,[width,depth,height]] of Object.entries(samples)){
  assert.ok(Model.reconstructionKinds.includes(kind));
  const r=room();r.decor={kind:'none',floor:'oak',reconstruction:{items:[{kind,name:'虚构参考物品',color:'#aabbcc',x:3,z:2,y:0,width,depth,height,rotation:0}]}};
  const saved=Model.validate({...Model.empty(),rooms:[r]});
  assert.equal(saved.rooms[0].decor.reconstruction.items[0].kind,kind);
  const object=furnishingObject(saved.rooms[0]);object.updateMatrixWorld(true);
  assert.equal(object.children.length,1);const semantic=object.children[0];
  assert.equal(semantic.userData.type,'furniture');assert.equal(semantic.userData.key,'observed_0');assert.equal(semantic.userData.entityId,undefined);
  const bounds=new THREE.Box3().setFromObject(semantic);
  assert.ok([bounds.min.x,bounds.min.y,bounds.min.z,bounds.max.x,bounds.max.y,bounds.max.z].every(Number.isFinite),kind);
  assert.ok(bounds.min.x>=3-width/2-.001&&bounds.max.x<=3+width/2+.001,kind+' width');
  assert.ok(bounds.min.z>=2-depth/2-.001&&bounds.max.z<=2+depth/2+.001,kind+' depth');
  assert.ok(bounds.min.y>=.119&&bounds.max.y<=height+.121,kind+' height');
 }
});

test('photo proxy meshes honor declared metre bounds for every kind, including dining without invented chairs',()=>{
 for(const kind of Model.reconstructionKinds){
  const room={id:'synthetic-bounds',name:'示例空间',spaceId:null,x:0,z:0,height:2.7,rotation:0,color:'#40586b',points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],decor:{kind:'none',reconstruction:{items:[{kind,name:'示例物品',x:0,z:0,y:0,width:1.2,depth:.7,height:.8,rotation:0,color:'#c8c8c8'}]}}};
  const object=furnishingObject(room);object.updateMatrixWorld(true);const bounds=new THREE.Box3().setFromObject(object),size=bounds.getSize(new THREE.Vector3());
  for(const [actual,expected]of [[size.x,1.2],[size.z,.7],[size.y,.8]])assert.ok(Math.abs(actual-expected)<1e-5,kind+' must fit the declared metre box');
 }
});

test('user-added metre furniture keeps its rendered dimensions when room calibration changes',async()=>{
 const {calibrateLayout}=await import('../home3d/plan-calibration.mjs');
 const layout=Model.validate({...Model.empty(),plan:{imageId:'11111111-1111-4111-8111-111111111111',x:0,z:0,width:16,depth:12,rotation:0,opacity:.7},rooms:[{id:'synthetic-scale',name:'示例空间',spaceId:null,x:0,z:0,height:2.7,rotation:0,color:'#40586b',points:[{x:-1,z:-.8},{x:1,z:-.8},{x:1,z:.8},{x:-1,z:.8}],openings:[],decor:{kind:'none',items:[{id:'manual_table',model:'table',x:0,z:0,rotation:0,scale:1}]}}]});
 const next=calibrateLayout(layout,{start:{u:.25,v:.5},end:{u:.75,v:.5},lengthMeters:16},Model).layout;
 const sizes=[layout,next].map(l=>{const g=furnishingObject(l.rooms[0]);g.updateMatrixWorld(true);return new THREE.Box3().setFromObject(g).getSize(new THREE.Vector3());});
 assert.ok(sizes[0].distanceTo(sizes[1])<1e-8);
});


test('inferred-device rendering uses a compact marker without a giant floor ring or losing identity',()=>{
 const placement={entityId:'light.synthetic_marker',x:1,z:1,y:2.3,rotation:0};
 const group=deviceObject({entity_id:placement.entityId,state:'on',attributes:{}},placement,false,{markerOnly:true,markerRadius:.04});
 assert.equal(group.userData.id,placement.entityId);assert.equal(group.userData.markerOnly,true);assert.equal(group.position.y,2.3);
 assert.equal(group.children.length,3);assert.equal(group.userData.visualKind,'light');
 const visible=group.children.filter(child=>child.material.visible!==false);assert.equal(visible.length,2);
 assert.equal(visible[0].geometry.parameters.radiusTop,.04);
 assert.equal(visible[1].userData.deviceGlyph,'light');assert.ok(visible[1].geometry.attributes.position.count>0);
 assert.ok(group.children.every(child=>child.geometry.type!=='RingGeometry'));
});

test('device boundary decisions cover protruding camera lenses and appliance bodies in the real mesh',async()=>{
 const {devicePresentations}=await import('../home3d/device-presentation.mjs');
 for(const [domain,z,y]of [['washer',1.7,.35],['dryer',1.7,.35],['camera',1.77,1.8],['fridge',1.62,.35],['sensor',1.87,.35]]){
  const placement={entityId:domain+'.synthetic_edge',roomId:'edge-room',x:0,z,y,rotation:0},entity={entity_id:placement.entityId,state:'off',attributes:{}};
  const object=deviceObject(entity,placement);object.updateMatrixWorld(true);const bounds=new THREE.Box3();
  object.traverse(node=>{if(node.geometry&&node.geometry.type!=='RingGeometry'&&node.material?.visible!==false){node.geometry.computeBoundingBox();bounds.union(node.geometry.boundingBox.clone().applyMatrix4(node.matrixWorld));}});
  assert.ok(bounds.max.z>2,domain+' test must physically cross the room edge');
  const room={id:'edge-room',height:2.7,points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}]};
  assert.equal(devicePresentations({rooms:[room],devices:[placement]}).get(placement.entityId).reason,'room-boundary',domain);
 }
});
