import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
import {observeCatalog,observeDevice,displayCatalog} from '../home3d/state-observation.mjs';
function prototype(file,name,extra={}){const context=vm.createContext({HomeLayout:{},performance:{now:()=>1},...extra});const source=fs.readFileSync(new URL(file,import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class '+name,'class '+name);vm.runInContext(source+'\nglobalThis.Subject='+name,context);return context.Subject.prototype;}
const scene=prototype('../home3d/scene.mjs','HomeScene');
test('background suspension keeps the precise interior pose but stops navigation and gestures; route exit still leaves it',()=>{
 const original={roomId:'synthetic-room',eye:{x:1,y:1.6,z:2},yaw:.4,pitch:.1,route:{},touchPoints:new Map([[1,{}]]),pinch:{},gesture:{},saved:{}};
 let exited=0;const s=Object.assign(Object.create(scene),{interiorView:original,pointer:{},active:true,cancelInteriorEntry(){},clearTelevisionPreview(){},syncEntryWaypointVisibility(){},updateDaylight(){},exitInterior(){exited++;this.interiorView=null},frame:2,cancelWaypointNavigation:scene.cancelWaypointNavigation,cancelDrag:scene.cancelDrag});
 s.frame=null;s.setActive(false,{preserveInterior:true});assert.equal(s.interiorView,original);assert.equal(original.route,null);assert.equal(original.touchPoints.size,0);assert.equal(original.pinch,null);assert.equal(s.pointer,null);assert.equal(exited,0);assert.equal(original.yaw,.4);
 s.setActive(false);assert.equal(exited,1);assert.equal(s.interiorView,null);
});
test('a second touch cancels an active edit drag before the original finger can move furniture',()=>{
 const phases=[];const s=Object.assign(Object.create(scene),{edit:true,pointer:{id:1,moved:false,x:0,y:0},drag:{hit:{type:'furniture',id:'synthetic'},start:{}},cancelInteriorEntry(){},point:()=>({x:1,z:1}),pick:()=>null,renderer:{domElement:{style:{}}},cb:{drag:e=>phases.push(e.phase),hover(){}},controls:{enabled:false}});
 s.down({pointerId:2,pointerType:'touch',isPrimary:false,button:0,clientX:10,clientY:10});assert.equal(s.drag,null);assert.equal(s.pointer,null);assert.equal(s.controls.enabled,true);assert.deepEqual(phases,['cancel']);
 s.move({pointerId:1,pointerType:'touch',isPrimary:true,clientX:15,clientY:15});assert.deepEqual(phases,['cancel']);
});
test('hidden event bursts retain current facts and bounded callbacks without projecting each event',()=>{
 const document={hidden:true},appProto=prototype('../home3d/app.mjs','Home3DApp',{document,observeDevice,supported:new Set(['light'])});let projections=0;
 const app=Object.assign(Object.create(appProto),{active:true,catalogSource:observeCatalog({devices:[{entity_id:'light.synthetic',state:'off'}]},{receivedAt:1000}),projectCatalog(){projections++;this.pendingDeviceObservations=null;}});
 for(let i=0;i<100;i++)app.updateDevice({entity_id:'light.synthetic',state:i%2?'on':'off'});
 assert.equal(projections,0);assert.equal(app.pendingDeviceObservations.size,1);assert.equal(app.catalogSource.devices[0].state,'on');document.hidden=false;app.projectCatalog();assert.equal(projections,1);assert.equal(app.pendingDeviceObservations,null);
 app.active=false;for(let i=0;i<100;i++)app.updateDevice({entity_id:'light.synthetic',state:'off'});assert.equal(projections,1);assert.equal(app.pendingDeviceObservations.size,1);
});
test('catalog source switches cannot inherit a previous source state, attributes, or identity',()=>{
 const previous=observeCatalog({sourceRevision:'synthetic-old',devices:[{entity_id:'light.synthetic',state:'on',last_updated:'2026-12-12T10:00:00Z',attributes:{supported_features:100},deviceId:'synthetic-old-device'}]},{receivedAt:1000});
 for(const last_updated of ['2026-12-11T10:00:00Z','2026-12-13T10:00:00Z']){
  const next=observeCatalog({sourceRevision:'synthetic-new',devices:[{entity_id:'light.synthetic',state:'off',last_updated}]},{previous,receivedAt:1001});assert.equal(displayCatalog(next,{now:1001}).devices[0].state,'off');assert.equal(next.devices[0].deviceId,undefined);assert.equal(next.devices[0].attributes,undefined);
 }
 const same=observeCatalog({sourceRevision:'synthetic-old',devices:[{entity_id:'light.synthetic',state:'off',last_updated:'2026-12-11T10:00:00Z'}]},{previous,receivedAt:1001});assert.equal(same.devices[0].state,'on');
});
test('the actual visibility handler defers hidden projection and resumes the current workspace once',()=>{
 const text=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8'),marker='document.addEventListener("visibilitychange", ',start=text.indexOf(marker)+marker.length,end=text.indexOf('\n    });',start),document={hidden:true},calls=[];
 const handler=vm.runInNewContext('('+text.slice(start,end+6).replace('() => {','function() {')+')',{document});
 const app={active:true,projectCatalog(){calls.push('project');},scene:{setActive(active,options){calls.push([active,options.preserveInterior]);}},clearLightPreview(){},televisionPlayer:{stop(){}},connect(){calls.push('connect')},refresh(){calls.push('refresh')}};
 handler.call(app);assert.deepEqual(calls,[[false,true]]);document.hidden=false;calls.length=0;handler.call(app);assert.deepEqual(calls,['project',[true,false],'connect','refresh']);
});
test('source refresh clears old feedback and pending IDs while preserving selected layout drafts',async()=>{
 const document={hidden:false},appProto=prototype('../home3d/app.mjs','Home3DApp',{document,observeCatalog,CustomEvent:class{}}),previous=observeCatalog({sourceRevision:'synthetic-old',devices:[]},{receivedAt:1000}),selected={type:'device',id:'light.synthetic'},layout={revision:3};let rendered=0;
 const app=Object.assign(Object.create(appProto),{active:true,catalogSource:previous,pendingDeviceObservations:new Set(['light.synthetic']),deviceFeedback:new Map([['light.synthetic',{phase:'confirmed'}]]),selected,layout,api:async()=>({sourceRevision:'synthetic-new',devices:[{entity_id:'light.synthetic',state:'off'}]}),projectCatalog(){rendered++},renderDeviceResult(){},status(){}});
 await app.refresh(false);assert.equal(app.pendingDeviceObservations,null);assert.equal(app.deviceFeedback.size,0);assert.equal(app.selected,selected);assert.equal(app.layout,layout);assert.equal(rendered,1);
 document.hidden=true;await app.refresh(false);assert.equal(rendered,1);
});
