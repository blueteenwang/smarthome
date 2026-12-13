import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
import {resolveAirerLight} from '../home3d/airer-link.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
const root=process.cwd(),moduleUrl=name=>pathToFileURL(path.join(root,'home3d',name));
const {coverState}=await import(moduleUrl('cover-state.mjs'));
const {devicePresentations,deviceModelDimensions,deviceVisualKind}=await import(moduleUrl('device-presentation.mjs'));
const THREE=await import(pathToFileURL(path.join(root,'vendor/three/three.module.min.js')));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-cover-visual-'));
for(const name of ['objects.mjs','cover-state.mjs','device-presentation.mjs']){
 const source=fs.readFileSync(path.join(root,'home3d',name),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(["./objects.mjs", "./cover-state.mjs", "./device-presentation.mjs"].includes(spec))?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replaceAll("'./chaise-sofa.mjs'",JSON.stringify(new URL('../home3d/chaise-sofa.mjs',import.meta.url).href)).replaceAll("'./angled-sofa.mjs'",JSON.stringify(new URL('../home3d/angled-sofa.mjs',import.meta.url).href)).replaceAll("'./media-wall.mjs'",JSON.stringify(new URL('../home3d/media-wall.mjs',import.meta.url).href)).replaceAll("'./soft-furnishings.mjs'",JSON.stringify(new URL('../home3d/soft-furnishings.mjs',import.meta.url).href)).replaceAll("'./decorative-lights.mjs'",JSON.stringify(new URL('../home3d/decorative-lights.mjs',import.meta.url).href)).replaceAll("'./lighting.mjs'",JSON.stringify(new URL('../home3d/lighting.mjs',import.meta.url).href)).replaceAll("'./bedroom-furnishings.mjs'",JSON.stringify(new URL('../home3d/bedroom-furnishings.mjs',import.meta.url).href)).replaceAll("'./utility-cabinet.mjs'",JSON.stringify(new URL('../home3d/utility-cabinet.mjs',import.meta.url).href)).replaceAll("'./central-air.mjs'",JSON.stringify(new URL('../home3d/central-air.mjs',import.meta.url).href)).replaceAll("'./display-cabinet.mjs'",JSON.stringify(new URL('../home3d/display-cabinet.mjs',import.meta.url).href)).replaceAll("'./laundry-furnishings.mjs'",JSON.stringify(new URL('../home3d/laundry-furnishings.mjs',import.meta.url).href)).replaceAll("'./drying-rack.mjs'",JSON.stringify(new URL('../home3d/drying-rack.mjs',import.meta.url).href)).replaceAll("'./television-screen.mjs'",JSON.stringify(new URL('../home3d/television-screen.mjs',import.meta.url).href)).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replaceAll("'./xiaoai-speaker-visual.mjs'",JSON.stringify(new URL('../home3d/xiaoai-speaker-visual.mjs',import.meta.url).href)).replaceAll("'./device-visual-motion.mjs'",JSON.stringify(new URL('../home3d/device-visual-motion.mjs',import.meta.url).href)).replace('"/vendor/three/three.module.min.js"',JSON.stringify(pathToFileURL(path.join(root,'vendor/three/three.module.min.js')).href));fs.writeFileSync(path.join(dir,name),source);
}
const {deviceObject,tickDeviceVisual,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {FlatScene}=await import(moduleUrl('flat-scene.mjs'));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const entity=(state='open',position=50)=>({entity_id:'cover.synthetic_visual',state,attributes:position===undefined?{}:{current_position:position}});
const placement=(model='cover')=>({entityId:'cover.synthetic_visual',roomId:'synthetic-room',x:0,z:0,y:1.3,rotation:0,appearance:{model}});
const room=()=>({id:'synthetic-room',height:2.7,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}]});
test('cover presentation trusts numeric HA percentages and never parses an absent or malformed position as zero',()=>{
 for(const value of [0,25.5,100])assert.equal(coverState(entity('open',value)).position,value);
 for(const value of [null,'40',NaN,Infinity,-1,101])assert.equal(coverState(entity('open',value)).known,false);
 assert.equal(coverState({entity_id:'cover.synthetic_visual',state:'open',attributes:{}}).known,false);
 assert.equal(coverState({entity_id:'cover.synthetic_visual',state:'closed',attributes:{}}).position,0);
 for(const stale of [{...entity(),available:false},{...entity(),state:'unknown'},{...entity(),stateObservation:{status:'stale'}}])assert.equal(coverState(stale).known,false);
});
test('opening and closing without position report motion without inventing a percentage or endpoint',()=>{
 for(const movement of ['opening','closing']){
  const result=coverState({entity_id:'cover.synthetic_visual',state:movement,attributes:{}});
  assert.equal(result.known,false);assert.equal(result.position,null);assert.equal(result.fraction,null);assert.equal(result.movement,movement);
 }
});
test('physical curtains have separate fabric and a rail without duplicating a window, show gathered stacks at 100%, and mark unknown without half-open fabric',()=>{
 const closed=deviceObject(entity('closed',0),placement()),open=deviceObject(entity('open',100),placement()),unknown=deviceObject(entity('unknown',50),placement());
 try{
  for(const node of [closed,open]){assert.equal(node.userData.coverDisplay.panels.length,2);assert.equal(node.userData.coverDisplay.unknown.visible,false);assert.ok(node.children[0].children.some(n=>n.isMesh&&n.geometry.parameters?.width===.84),'rail remains');assert.ok(!node.children[0].children.some(n=>n.isMesh&&n.geometry.parameters?.width===.8&&n.geometry.parameters?.height===.78),'no duplicate window behind layered curtains');}
  assert.ok(open.userData.coverDisplay.panels[0].scale.x>0);assert.ok(open.userData.coverDisplay.panels[0].scale.x<closed.userData.coverDisplay.panels[0].scale.x);
  assert.equal(unknown.userData.coverDisplay.unknown.visible,true);assert.ok(unknown.userData.coverDisplay.panels.every(panel=>panel.visible===false));
 }finally{[closed,open,unknown].forEach(disposeTree)}
});
test('both physical cover styles fit existing schematic dimensions without changing position, rotation, independent axis scaling or color',()=>{
 for(const model of ['cover','roller_blind'])for(const position of [0,50,100,null]){
  const p=placement(model),before=structuredClone(p),node=deviceObject(entity('open',position),p);
  try{
   node.updateWorldMatrix(true,true);
   const bounds=new THREE.Box3().setFromObject(node.userData.modelRoot),dimensions=deviceModelDimensions(p),size=bounds.getSize(new THREE.Vector3());
   assert.ok(size.x<=dimensions.width+1e-6,model+' width');assert.ok(size.z<=dimensions.depth+1e-6,model+' depth');
   assert.ok(bounds.min.y-p.y>=dimensions.bottom-1e-6,model+' bottom');assert.ok(bounds.max.y-p.y<=dimensions.top+1e-6,model+' top');
   assert.deepEqual(p,before);assert.equal(node.userData.id,p.entityId);
  }finally{disposeTree(node)}
 }
 const p={...placement(),rotation:37.5,appearance:{model:'cover',color:'#af8866',axisScale:{x:2,y:1.5,z:.8}}},node=deviceObject(entity(),p);
 try{assert.deepEqual(node.userData.modelRoot.scale.toArray(),[2,1.5,.8]);assert.ok(Math.abs(node.rotation.y-37.5*Math.PI/180)<1e-9);assert.equal(node.userData.coverDisplay.panels[0].material.color.getHexString(),'af8866');}finally{disposeTree(node)}
});
test('motion interpolates only between actual HA targets and stops exactly at the reported position',()=>{
 const node=deviceObject(entity('opening',80),placement(),false,{previousCoverFraction:.2});
 try{
  const display=node.userData.coverDisplay;assert.equal(display.state.position,80);assert.equal(display.displayFraction,.2);
  tickDeviceVisual(node,.1);assert.ok(display.displayFraction>.2&&display.displayFraction<.8);
  for(let i=0;i<20;i++)tickDeviceVisual(node,.1);
  assert.equal(display.displayFraction,.8);assert.equal(display.state.position,80);
  for(let i=0;i<40;i++)tickDeviceVisual(node,.1);assert.equal(display.displayFraction,.8,'opening must not predict 100%');
 }finally{disposeTree(node)}
 const unknown=deviceObject({entity_id:'cover.synthetic_visual',state:'opening',attributes:{}},placement());
 try{for(let i=0;i<40;i++)tickDeviceVisual(unknown,.1);assert.equal(unknown.userData.coverDisplay.displayFraction,null);assert.ok(unknown.userData.coverDisplay.panels.every(panel=>!panel.visible));}finally{disposeTree(unknown)}
});
test('reduced motion jumps to the reported position and does not animate an indeterminate movement',()=>{
 const node=deviceObject(entity('closing',30),placement(),false,{previousCoverFraction:.9});
 try{tickDeviceVisual(node,.1,{reduced:true});assert.equal(node.userData.coverDisplay.displayFraction,.3);assert.equal(node.userData.coverDisplay.indicator.position.x,0);}finally{disposeTree(node)}
});
test('suggested cover locations can show recognizable bodies only after normal geometry, collision and budget checks',()=>{
 const p={...placement(),inferredPosition:true},layout={rooms:[room()],devices:[p]},before=structuredClone(layout);
 const view=devicePresentations(layout).get(p.entityId);assert.equal(view.markerOnly,false);assert.equal(view.positionInferred,true);assert.deepEqual(layout,before);
 const tiny={...room(),points:[{x:-.2,z:-.2},{x:.2,z:-.2},{x:.2,z:.2},{x:-.2,z:.2}]};assert.equal(devicePresentations({rooms:[tiny],devices:[p]}).get(p.entityId).reason,'room-boundary');
 const overlapping={rooms:[room()],devices:[p,{...p,entityId:'cover.synthetic_other',x:.1}]};
 const soft=devicePresentations(overlapping);assert.ok([...soft.values()].every(v=>v.reason===null),'soft curtain envelopes retain both physical bodies during viewing');
 const collision=devicePresentations(overlapping,{}, {strictDeviceCollisions:true});assert.ok([...collision.values()].every(v=>v.reason==='device-overlap'),'strict placement validation still rejects overlapping device bodies');
 const light={...p,entityId:'light.synthetic_other',appearance:{model:'auto'}};assert.equal(devicePresentations({rooms:[room()],devices:[light]}).get(light.entityId).reason,null);
 const many=Array.from({length:181},(_,i)=>({...p,entityId:'cover.synthetic_'+i,x:i-90})),large={...room(),points:[{x:-100,z:-5},{x:100,z:-5},{x:100,z:5},{x:-100,z:5}]};
 assert.ok([...devicePresentations({rooms:[large],devices:many}).values()].every(v=>v.reason==='render-budget'));
});
test('flat fallback draws reported curtain openings and an explicit unknown instead of a generic dot',()=>{
 const calls=[],context={save(){},restore(){},translate(){},rotate(){},fillRect(...args){calls.push(['rect',...args])},strokeRect(){},fillText(...args){calls.push(['text',...args])}};
 const flat=Object.assign(Object.create(FlatScene.prototype),{ctx:context,scale:24});
 flat.drawCurtain(entity('open',25),placement(),room(),{x:20,y:20});assert.equal(calls.filter(c=>c[0]==='rect').length,3);
 calls.length=0;flat.drawCurtain(entity('unknown',25),placement(),room(),{x:20,y:20});assert.equal(calls.filter(c=>c[0]==='rect').length,1);assert.deepEqual(calls.find(c=>c[0]==='text').slice(0,2),['text','?']);
});

test('doors, gates and windows never become cloth curtains even when a cover style was selected',()=>{
 for(const device_class of ['door','garage','gate','window','damper','awning']){
  const device={...entity('open',50),attributes:{device_class,current_position:50}},node=deviceObject(device,placement());
  try{assert.equal(node.userData.coverDisplay,undefined);assert.equal(deviceVisualKind(device,placement()).kind,'opening');}finally{disposeTree(node)}
 }
 const blind={...entity('open',40),attributes:{device_class:'blind',current_position:40}},node=deviceObject(blind,{...placement(),appearance:{model:'auto'}});
 try{assert.equal(node.userData.coverDisplay.kind,'roller_blind');}finally{disposeTree(node)}
});

function sceneClass(){
 const source=fs.readFileSync(path.join(root,'home3d/scene.mjs'),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
 const context=vm.createContext({ApplianceModelScene,resolveAirerLight,HomeLayout:{},Map,JSON,deviceObject,disposeTree,tickDeviceVisual});
 vm.runInContext(source+'\nglobalThis.Scene=HomeScene;',context);return context.Scene;
}
test('actual HA refresh replaces curtain geometry, preserves the layout and disposes each old resource once',()=>{
 const Scene=sceneClass(),p=placement(),layout={rooms:[room()],devices:[p]},before=structuredClone(layout),initial=entity('closed',0),old=deviceObject(initial,p),group=new THREE.Group();group.add(old);
 const resources=new Map();old.traverse(node=>{for(const resource of [node.geometry,...(Array.isArray(node.material)?node.material:node.material?[node.material]:[])])if(resource&&!resources.has(resource)){resources.set(resource,0);resource.addEventListener('dispose',()=>resources.set(resource,resources.get(resource)+1));}});
 const scene=Object.assign(Object.create(Scene.prototype),{layout,edit:false,presentation:true,roomLighting:{sync(){}},roomNodes:new Map([[p.roomId,group]]),deviceNodes:new Map([[p.entityId,old]]),deviceFingerprints:new Map([[p.entityId,JSON.stringify(initial)]]),devicePresentation:devicePresentations(layout)});
 const updated=entity('opening',65);scene.updateDevices({devices:[updated]});const current=scene.deviceNodes.get(p.entityId);
 assert.notEqual(current,old);assert.equal(current.visible,true);assert.equal(current.userData.coverDisplay.from,0);assert.equal(current.userData.coverDisplay.target,.65);assert.equal(current.userData.coverDisplay.state.position,65);assert.equal(current.userData.groundLocator.visible,false);
 assert.ok([...resources.values()].every(count=>count===1));assert.deepEqual(layout,before);assert.equal(group.children.length,1);
 scene.updateDevices({devices:[updated]});assert.equal(scene.deviceNodes.get(p.entityId),current,'identical observations do not rebuild geometry');
 scene.updateDevices({devices:[{...updated,stateObservation:{status:'stale'}}]});const stale=scene.deviceNodes.get(p.entityId);assert.equal(stale.userData.coverDisplay.state.known,false);assert.equal(stale.userData.coverDisplay.target,null);disposeTree(stale);
});
test('daily curtain visibility requires a resolved physical presentation and respects marker downgrade',()=>{
 const Scene=sceneClass(),scene=Object.assign(Object.create(Scene.prototype),{edit:false,presentation:true});
 assert.equal(scene.deviceVisible(entity(),{markerOnly:false,physicalKind:'cover'}),true);
 assert.equal(scene.deviceVisible(entity(),{markerOnly:true}),false);
 assert.equal(scene.deviceVisible({entity_id:'light.synthetic_other',state:'on',attributes:{}},{markerOnly:false}),false);
 assert.equal(scene.deviceVisible({...entity(),attributes:{device_class:'garage'}},{markerOnly:false}),false);
 scene.edit=true;assert.equal(scene.deviceVisible(entity(),{markerOnly:true}),true);
});

test('flat cover styles follow explicit selection and automatic blind classification just like the physical model',()=>{
 const calls=[],context={save(){},restore(){},translate(){},rotate(){},fillRect(...args){calls.push(args)},strokeRect(){},fillText(){}};
 const flat=Object.assign(Object.create(FlatScene.prototype),{ctx:context,scale:24});
 for(const device_class of ['blind','shade','shutter']){
  const device={...entity('open',50),attributes:{current_position:50,device_class}};
  flat.drawCurtain(device,{...placement(),appearance:{model:'auto'}},room(),{x:20,y:20});assert.equal(calls.length,2,device_class);calls.length=0;
  flat.drawCurtain(device,placement('cover'),room(),{x:20,y:20});assert.equal(calls.length,3,'explicit two-panel style wins');calls.length=0;
 }
 flat.drawCurtain(entity(),placement('roller_blind'),room(),{x:20,y:20});assert.equal(calls.length,2);
});
