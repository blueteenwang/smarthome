import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
import {LabelPlanCache} from '../home3d/label-plan-cache.mjs';
import {resolveAirerLight} from '../home3d/airer-link.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
import G from '../home-layout-model.js';
import DeviceModel from '../device-model.js';
import * as policy from '../home3d/display-policy.mjs';
import {devicePresentations,deviceModelDimensions,resolvedDeviceModel,deviceVisualKind} from '../home3d/device-presentation.mjs';
import {DeviceChangeFeedback} from '../home3d/device-change-feedback.mjs';
import {roomPresence} from '../home3d/spatial-presence.mjs';

// Load shipped geometry and Three directly, without a renderer or real household.
const root=process.cwd(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-tv-review-'));
const threeUrl=pathToFileURL(path.join(root,'vendor/three/three.module.min.js'));
const THREE=await import(threeUrl);
for(const name of ['objects.mjs','cover-state.mjs','device-presentation.mjs']){
 const source=fs.readFileSync(path.join(root,'home3d',name),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(["./objects.mjs", "./cover-state.mjs", "./device-presentation.mjs"].includes(spec))?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replaceAll("'./chaise-sofa.mjs'",JSON.stringify(new URL('../home3d/chaise-sofa.mjs',import.meta.url).href)).replaceAll("'./angled-sofa.mjs'",JSON.stringify(new URL('../home3d/angled-sofa.mjs',import.meta.url).href)).replaceAll("'./media-wall.mjs'",JSON.stringify(new URL('../home3d/media-wall.mjs',import.meta.url).href)).replaceAll("'./soft-furnishings.mjs'",JSON.stringify(new URL('../home3d/soft-furnishings.mjs',import.meta.url).href)).replaceAll("'./decorative-lights.mjs'",JSON.stringify(new URL('../home3d/decorative-lights.mjs',import.meta.url).href)).replaceAll("'./lighting.mjs'",JSON.stringify(new URL('../home3d/lighting.mjs',import.meta.url).href)).replaceAll("'./bedroom-furnishings.mjs'",JSON.stringify(new URL('../home3d/bedroom-furnishings.mjs',import.meta.url).href)).replaceAll("'./utility-cabinet.mjs'",JSON.stringify(new URL('../home3d/utility-cabinet.mjs',import.meta.url).href)).replaceAll("'./central-air.mjs'",JSON.stringify(new URL('../home3d/central-air.mjs',import.meta.url).href)).replaceAll("'./display-cabinet.mjs'",JSON.stringify(new URL('../home3d/display-cabinet.mjs',import.meta.url).href)).replaceAll("'./laundry-furnishings.mjs'",JSON.stringify(new URL('../home3d/laundry-furnishings.mjs',import.meta.url).href)).replaceAll("'./drying-rack.mjs'",JSON.stringify(new URL('../home3d/drying-rack.mjs',import.meta.url).href)).replaceAll("'./television-screen.mjs'",JSON.stringify(new URL('../home3d/television-screen.mjs',import.meta.url).href)).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replaceAll("'./xiaoai-speaker-visual.mjs'",JSON.stringify(new URL('../home3d/xiaoai-speaker-visual.mjs',import.meta.url).href)).replaceAll("'./device-visual-motion.mjs'",JSON.stringify(new URL('../home3d/device-visual-motion.mjs',import.meta.url).href)).replace('"/vendor/three/three.module.min.js"',JSON.stringify(threeUrl.href));
 fs.writeFileSync(path.join(dir,name),source);
}
const {deviceObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const room=(extra={})=>({id:'synthetic-room',name:'Synthetic room',height:2.7,points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}],...extra});
const entity=(extra={})=>({entity_id:'media_player.synthetic_television',state:'off',attributes:{device_class:'tv',friendly_name:'Synthetic television'},...extra});
const placement=(extra={})=>({entityId:'media_player.synthetic_television',roomId:'synthetic-room',x:0,z:0,y:.75,rotation:0,inferredPosition:true,appearance:{model:'auto'},...extra});
const decide=(p=placement(),r=room(),e=entity())=>devicePresentations({rooms:[r],devices:[p]},{devices:[e]}).get(p.entityId);
const close=(actual,expected,description)=>assert.ok(Math.abs(actual-expected)<1e-5,description+': '+actual+' versus '+expected);

test('structured speaker and receiver classes take precedence over a television-looking name or manufacturer',()=>{
 for(const device_class of ['speaker','receiver']){
  const e=entity({attributes:{device_class,manufacturer:'Sony',friendly_name:'Synthetic television name'}}),p=placement();
  assert.equal(resolvedDeviceModel(e,p),'speaker');assert.equal(decide(p,room(),e).reason,null);
  assert.equal(decide(p,room(),e).physicalKind,'speaker');
  const node=deviceObject(e,p);try{assert.equal(node.userData.physicalDisplay,'speaker');}finally{disposeTree(node);}
 }
 for(const domain of ['sensor','switch','camera'])assert.equal(resolvedDeviceModel(entity({entity_id:domain+'.synthetic',attributes:{manufacturer:'Sony',model:'TV'}}),{}),domain);
 assert.equal(resolvedDeviceModel(entity(),placement({appearance:{model:'speaker'}})),'speaker','explicit display style remains authoritative');
});

test('a fitting television can be physical at an inferred location without changing the saved layout or claiming measured coordinates',()=>{
 const p=placement(),layout={rooms:[room()],devices:[p]},before=structuredClone(layout),catalog={devices:[entity()]},catalogBefore=structuredClone(catalog);
 const decision=devicePresentations(layout,catalog).get(p.entityId);
 assert.equal(decision.markerOnly,false);assert.equal(decision.physicalKind,'television');assert.equal(decision.positionInferred,true);
 assert.deepEqual(layout,before);assert.deepEqual(catalog,catalogBefore);
});

test('television geometry still falls back at room edges, above room height and inside furniture',()=>{
 for(const p of [placement({x:1.5}),placement({y:.1}),placement({y:2.5})])assert.equal(decide(p).reason,'room-boundary');
 const furniture=room({decor:{reconstruction:{items:[{kind:'cabinet',x:0,z:0,y:0,width:1.3,depth:.6,height:1.4,rotation:0}]}}});
 assert.equal(decide(placement(),furniture).reason,'furniture-overlap');
 assert.equal(decide(placement({rotation:90,x:1.7})).markerOnly,false,'rotated shallow depth can fit near a wall');
 const scaled=placement({appearance:{model:'auto',axisScale:{x:4,y:1,z:1}}});assert.equal(decide(scaled).reason,'room-boundary');
});

test('overlapping televisions retain independent identities and downgrade conservatively; the existing render budget remains effective',()=>{
 const a=placement(),b=placement({entityId:'media_player.synthetic_second',x:.2});
 const layout={rooms:[room()],devices:[a,b]},before=structuredClone(layout),catalog={devices:[entity(),entity({entity_id:b.entityId})]};
 const decisions=devicePresentations(layout,catalog);assert.equal(decisions.size,2);
 for(const p of [a,b]){assert.equal(decisions.get(p.entityId).markerOnly,true);assert.equal(decisions.get(p.entityId).reason,'device-overlap');}
 assert.deepEqual(layout,before);
 const devices=Array.from({length:181},(_,i)=>placement({entityId:'media_player.synthetic_budget_'+i,x:(i-90)*2}));
 const large=room({points:[{x:-200,z:-3},{x:200,z:-3},{x:200,z:3},{x:-200,z:3}]});
 const budget=devicePresentations({rooms:[large],devices},{devices:devices.map(p=>entity({entity_id:p.entityId}))});
 assert.ok([...budget.values()].every(value=>value.markerOnly&&value.reason==='render-budget'));
});

test('real television mesh has a recognizable screen and stand within its conservative metre bounds',()=>{
 for(const axisScale of [{x:1,y:1,z:1},{x:1.5,y:.7,z:2}]){
  const p=placement({appearance:{model:'auto',axisScale}}),before=structuredClone(p),node=deviceObject(entity(),p);
  try{
   node.updateWorldMatrix(true,true);const bounds=new THREE.Box3().setFromObject(node.userData.modelRoot),size=bounds.getSize(new THREE.Vector3()),dimensions=deviceModelDimensions(p,{entity:entity()});
   assert.equal(node.userData.physicalDisplay,'television');assert.equal(node.userData.id,p.entityId);
   close(size.x,1.2*axisScale.x,'screen width');assert.ok(size.z>=.21*axisScale.z&&size.z<=dimensions.depth+1e-5);
   assert.ok(size.y>=.78*axisScale.y&&size.y<=dimensions.height+1e-5);
   assert.ok(bounds.min.y-p.y>=dimensions.bottom-1e-5);assert.ok(bounds.max.y-p.y<=dimensions.top+1e-5);
   close(dimensions.width,1.2*axisScale.x,'declared width');close(dimensions.depth,.24*axisScale.z,'declared depth');
   assert.deepEqual(p,before);
  }finally{disposeTree(node);}
 }
 const p=placement({rotation:37.5}),node=deviceObject(entity(),p);try{close(node.rotation.y,37.5*Math.PI/180,'custom rotation');}finally{disposeTree(node);}
});

test('marker-only and simple television fallbacks never advertise a full physical body',()=>{
 for(const [simple,options] of [[false,{markerOnly:true}],[true,{}]]){
  const p=placement(),node=deviceObject(entity(),p,simple,options);
  try{assert.equal(node.userData.physicalDisplay,undefined);assert.equal(node.userData.id,p.entityId);assert.equal(node.userData.modelRoot,undefined);}finally{disposeTree(node);}
 }
});

function sceneClass(){
 const source=fs.readFileSync('home3d/scene.mjs','utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
 const realm=vm.createContext({ApplianceModelScene,LabelPlanCache,resolveAirerLight,HomeLayout:G,Map,JSON,deviceObject,disposeTree});vm.runInContext(source+'\nglobalThis.Scene=HomeScene;',realm);return realm.Scene;
}
test('daily overview and editing expose a safe physical television while respecting marker downgrade and other device types',()=>{
 const Scene=sceneClass(),scene=Object.assign(Object.create(Scene.prototype),{edit:false,presentation:true});
 const full=decide();assert.equal(scene.deviceVisible(entity(),full),true);
 assert.equal(scene.deviceVisible(entity(),{...full,markerOnly:true}),false);
 assert.equal(scene.deviceVisible(entity({entity_id:'light.synthetic'}),{markerOnly:false}),false);
 assert.equal(scene.deviceVisible(entity({attributes:{device_class:'speaker'}}),{markerOnly:false}),false);
 scene.edit=true;assert.equal(scene.deviceVisible(entity(),{...full,markerOnly:true}),true);
 scene.edit=false;scene.presentation=false;assert.equal(scene.deviceVisible(entity(),{...full,markerOnly:true}),true,'roaming retains existing scene behaviour');
});

function uiFixture({physical=true,visible=true,edit=false}={}){
 const source=fs.readFileSync('home3d/app.mjs','utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
 const realm=vm.createContext({ApplianceModelScene,LabelPlanCache,resolveAirerLight,HomeLayout:G,DeviceModel,DeviceChangeFeedback,roomPresence,document:{hidden:false},...policy,deviceVisualKind,matchMedia:()=>({matches:true}),visibleWorkspaceRects:()=>[],selectedAnchorGeometry:()=>null});
 vm.runInContext(source+'\nglobalThis.App=Home3DApp;',realm);
 const p=placement(),r=room(),caption={textContent:''},pin={dataset:{},attrs:{},style:{},classList:{toggle(){}},offsetWidth:176,querySelector:()=>caption,setAttribute(k,v){this.attrs[k]=v}};
 const app=Object.assign(Object.create(realm.App.prototype),{edit,labels:true,active:true,selected:{type:'device',id:p.entityId},layout:{rooms:[r],devices:[p]},catalog:{devices:[entity()],spaces:[]},controlBusy:new Set(),root:{querySelector:()=>null},scene:{project:()=>({x:150,y:250,visible:true}),deviceNodes:new Map([[p.entityId,{visible,userData:physical?{physicalDisplay:'television'}:{markerOnly:true}}]])},pinNodes:[{placement:p,room:r,node:pin}],labelNodes:[],el:()=>({clientWidth:390,clientHeight:600})});
 return {app,pin};
}
test('actual television UI uses the 44px physical entry only for a visible model, preserving name and fallback controls',()=>{
 const f=uiFixture();f.app.updatePinStates();f.app.projectLabels();assert.equal(f.pin.dataset.physical,'true');
 assert.equal(f.app.pinScreenPositions[0].width,44);assert.equal(f.app.pinScreenPositions[0].height,44);assert.equal(f.pin.hidden,false);
 assert.match(f.pin.attrs['aria-label'],/Synthetic television/);
 for(const options of [{physical:false},{visible:false}]){const fallback=uiFixture(options);fallback.app.updatePinStates();assert.equal(fallback.pin.dataset.physical,'false');}
 const css=fs.readFileSync('home3d/workspace.css','utf8');assert.match(css,/\.h3-device-badge\[data-physical="true"\]\{display:none!important\}/,'editing reveals the physical model without a redundant passive badge');
 const edit=uiFixture({edit:true});edit.app.updatePinStates();assert.equal(edit.pin.dataset.physical,'true');
});

test('an external HA television state refresh updates the real body without changing inferred placement or duplicating nodes',()=>{
 const Scene=sceneClass(),p=placement(),layout={rooms:[room()],devices:[p]},before=structuredClone(layout),initial=entity(),old=deviceObject(initial,p),group=new THREE.Group();group.add(old);
 const resources=new Map();old.traverse(node=>{for(const resource of [node.geometry,...(Array.isArray(node.material)?node.material:node.material?[node.material]:[])])if(resource&&!resources.has(resource)){resources.set(resource,0);resource.addEventListener('dispose',()=>resources.set(resource,resources.get(resource)+1));}});
 const scene=Object.assign(Object.create(Scene.prototype),{layout,edit:false,presentation:true,roomLighting:{sync(){}},roomNodes:new Map([[p.roomId,group]]),deviceNodes:new Map([[p.entityId,old]]),deviceFingerprints:new Map([[p.entityId,JSON.stringify(initial)]]),devicePresentation:devicePresentations(layout,{devices:[initial]})});
 const updated=entity({state:'playing'});scene.updateDevices({devices:[updated]});const current=scene.deviceNodes.get(p.entityId);
 try{
  assert.notEqual(current,old);assert.equal(current.userData.physicalDisplay,'television');assert.equal(current.userData.on,true);assert.equal(current.visible,true);assert.equal(current.userData.groundLocator.visible,false);
  assert.ok([...resources.values()].every(count=>count===1));assert.deepEqual(layout,before);assert.equal(group.children.length,1);
  scene.updateDevices({devices:[updated]});assert.equal(scene.deviceNodes.get(p.entityId),current,'identical HA state must not rebuild the body');
 }finally{disposeTree(current);}
});

test('wall mounting removes only stand meshes while retaining the screen panel position, size, playback data and installation axes',()=>{
 const axisScale={x:1.4,y:.8,z:1.2},p=placement({x:.3,z:-.7,y:1.4,rotation:37,appearance:{model:'auto',axisScale}}),e=entity({state:'playing',attributes:{device_class:'tv',media_title:'Synthetic program',media_duration:500,media_position:40}});
 const stand=deviceObject(e,p),wall=deviceObject(e,{...p,appearance:{...p.appearance,mount:'wall'}},false,{previousTelevisionDisplay:stand.userData.televisionDisplay}),explicit=deviceObject(e,{...p,appearance:{...p.appearance,mount:'stand'}});
 try{
  const parts=node=>node.userData.modelRoot.children.map(n=>n.name);
  assert.equal(stand.userData.televisionMount,'stand');assert.equal(wall.userData.televisionMount,'wall');assert.ok(parts(stand).includes('television_stem'));assert.ok(parts(stand).includes('television_base'));assert.ok(!parts(wall).includes('television_stem'));assert.ok(!parts(wall).includes('television_base'));assert.deepEqual(parts(explicit),parts(stand));
  const a=stand.userData.televisionDisplay,b=wall.userData.televisionDisplay;
  assert.deepEqual(a.mesh.position.toArray(),b.mesh.position.toArray());assert.deepEqual(a.mesh.geometry.parameters,b.mesh.geometry.parameters);assert.equal(b.mesh.userData.televisionScreen,true);for(const key of ['title','duration','position','seed'])assert.equal(a[key],b[key]);
  assert.deepEqual(stand.position.toArray(),wall.position.toArray());assert.deepEqual(stand.rotation.toArray(),wall.rotation.toArray());assert.deepEqual(stand.userData.modelRoot.scale.toArray(),wall.userData.modelRoot.scale.toArray());
  const bounds=new THREE.Box3().setFromObject(wall.userData.modelRoot);assert.ok(bounds.max.y-bounds.min.y<deviceModelDimensions(p,{entity:e}).height);const d=deviceModelDimensions({...p,appearance:{...p.appearance,mount:'wall'}},{entity:e});close(d.bottom,-.22*axisScale.y);close(d.top,.46*axisScale.y);close(d.depth,.104*axisScale.z);
  assert.equal(wall.userData.modelRoot.children.length,2,'wall mounting contains only the body and existing screen, without a fake wall');
 }finally{disposeTree(stand);disposeTree(wall);disposeTree(explicit)}
});

test('a mount-only scene refresh rebuilds physical legs even when HA state is unchanged',()=>{
 const Scene=sceneClass(),p=placement(),e=entity(),old=deviceObject(e,p),group=new THREE.Group();group.add(old);
 const scene=Object.assign(Object.create(Scene.prototype),{layout:{rooms:[room()],devices:[p]},edit:false,presentation:true,roomLighting:{sync(){}},roomNodes:new Map([[p.roomId,group]]),deviceNodes:new Map([[p.entityId,old]]),deviceFingerprints:new Map([[p.entityId,JSON.stringify(e)]]),devicePresentation:devicePresentations({rooms:[room()],devices:[p]},{devices:[e]})});
 try{
  p.appearance={...p.appearance,mount:'wall'};scene.updateDevices({devices:[e]});const wall=scene.deviceNodes.get(p.entityId);assert.notEqual(wall,old);assert.equal(wall.userData.televisionMount,'wall');
  scene.updateDevices({devices:[e]});assert.equal(scene.deviceNodes.get(p.entityId),wall);
  p.appearance={...p.appearance,mount:'stand'};scene.updateDevices({devices:[e]});assert.equal(scene.deviceNodes.get(p.entityId).userData.televisionMount,'stand');assert.equal(group.children.length,1);
 }finally{disposeTree(scene.deviceNodes.get(p.entityId))}
});
