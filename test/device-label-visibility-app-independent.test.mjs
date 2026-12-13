import {LabelPlanCache} from '../home3d/label-plan-cache.mjs';
import {planOverviewLabels} from '../home3d/overview-label-policy.mjs';
import {pinState} from '../home3d/display-policy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Layout from '../home-layout-model.js';
import {arrangeRoomLabels,arrangeDevicePins,unclutterLabels} from '../home3d/display-policy.mjs';
import {selectedAnchorGeometry} from '../home3d/device-anchor.mjs';
import {workspaceFocusPoint} from '../home3d/workspace-panels.mjs';

const source=fs.readFileSync('home3d/app.mjs','utf8');
const projectStart=source.indexOf('  projectLabels() {'),projectEnd=source.indexOf('\n  select(selection)',projectStart);
const toggleStart=source.indexOf('    this.el("labelsButton").onclick ='),toggleEnd=source.indexOf('    this.el("spacesToggle").onclick',toggleStart);
const locateStart=source.indexOf('  locateDevice('),locateEnd=source.indexOf('\n  prepareRotation()',locateStart);
assert.ok(projectStart>=0&&projectEnd>projectStart&&toggleStart>=0&&toggleEnd>toggleStart&&locateStart>=0&&locateEnd>locateStart);

function fixture({labels=true,edit=false,presence=true,narrow=false}={}){
 const calls={batch:0,devices:[],rooms:[],focus:[],anchors:[]},attributes={};
 const layer={clientWidth:1000,clientHeight:700,hidden:false},button={setAttribute:(k,v)=>attributes[k]=v};
 const badge={hidden:!presence,textContent:presence?'有人活动':'',title:presence?'有人活动':''};
 const labelNode=(name,status=null)=>({textContent:name+(status?.textContent||''),offsetWidth:100,dataset:{presence:status&&!status.hidden?'present':'unknown'},style:{},hidden:false,querySelector:selector=>selector==='[data-presence-badge]'?status:null});
 const room=(id,x)=>({id,name:id,x,z:0,rotation:0,points:[{x:-.5,z:-.5},{x:.5,z:-.5},{x:.5,z:.5},{x:-.5,z:.5}]});
 const occupied=room('synthetic-status-room',0),blocked=room('synthetic-blocked-room',6),visible=room('synthetic-visible-room',12);
 const caption={textContent:'Synthetic device'},pin=(entityId,r,extra={})=>({placement:{entityId,roomId:r.id,x:0,z:2,y:1.8,name:'Synthetic device'},room:r,node:{dataset:{physical:'false',selected:'false',recentChange:'false',...extra},offsetWidth:140,style:{},hidden:false,querySelector:s=>s==='.h3-device-name'?caption:null}});
 const context=vm.createContext({LabelPlanCache,pinState,planOverviewLabels,arrangeRoomLabels,arrangeDevicePins,unclutterLabels,selectedAnchorGeometry,workspaceFocusPoint,visibleWorkspaceRects:()=>calls.blocked||[],matchMedia:()=>({matches:narrow}),G:Layout});
 vm.runInContext('globalThis.View=class {'+source.slice(projectStart,projectEnd)+'\n'+source.slice(locateStart,locateEnd)+'\n bindActualToggle(){\n'+source.slice(toggleStart,toggleEnd)+'\n}}',context);
 const app=Object.assign(new context.View(),{labels,edit,active:true,busy:false,pinPressed:false,layout:{rooms:[occupied,blocked,visible]},selected:null,
  scene:{project:p=>({x:150+p.x*45,y:180+p.z*45,visible:true}),focusDevice:(id,options)=>{calls.focus.push({id,options});return true},deviceNodes:new Map(),labelVisibility:()=>{calls.batch++;return{deviceVisible:(id,roomId,point)=>{calls.devices.push({id,roomId,point});return !id.includes('blocked')},roomVisible:(roomId,point)=>{calls.rooms.push({roomId,point});return roomId==='synthetic-visible-room'}}}},
  root:{querySelector:()=>null},el:name=>name==='labels'?layer:name==='labelsButton'?button:{clientWidth:1000,clientHeight:700},status(){},deviceAnchor:{clear(){},update:value=>calls.anchors.push(value)}});
 app.labelNodes=[{room:occupied,node:labelNode(occupied.name,badge)},{room:blocked,node:labelNode(blocked.name)},{room:visible,node:labelNode(visible.name)}];
 app.pinNodes=[pin('light.synthetic_blocked',blocked,{selected:'true',recentChange:'true'}),pin('light.synthetic_visible',visible)];
 app.catalog={devices:app.pinNodes.map(p=>({entity_id:p.placement.entityId,state:'off',available:true,attributes:{}}))};
 app.visibleDevices=()=>app.pinNodes.map(p=>p.placement);app.bindActualToggle();
 return{app,calls,layer,button,attributes,badge};
}

test('actual app projection gates device labels while keeping meaningful room status independent of room visibility',()=>{
 const f=fixture();f.app.selected={type:'device',id:'light.synthetic_blocked'};f.app.projectLabels();
 assert.equal(f.calls.batch,1);assert.equal(f.app.pinNodes[0].node.hidden,true);assert.equal(f.app.pinNodes[1].node.hidden,false);
 assert.equal(f.app.labelNodes[0].node.hidden,false);assert.equal(f.app.labelNodes[1].node.hidden,true);assert.equal(f.app.labelNodes[2].node.hidden,false);
 assert.equal(f.app.pinNodes.length,2);assert.equal(f.app.layout.rooms.length,3);assert.ok(f.calls.devices.some(c=>c.id==='light.synthetic_blocked'));
});

test('labels toggle hides idle devices while keeping navigable visible rooms and meaningful status',()=>{
 const f=fixture();f.app.projectLabels();f.button.onclick();f.app.projectLabels();
 assert.equal(f.app.labels,false);assert.equal(f.attributes['aria-pressed'],'false');assert.equal(f.layer.hidden,false);
 assert.ok(f.app.pinNodes.every(p=>p.node.hidden));assert.equal(f.app.labelNodes[0].node.hidden,false);assert.equal(f.app.labelNodes[1].node.hidden,true);assert.equal(f.app.labelNodes[2].node.hidden,false);
 f.button.onclick();f.app.projectLabels();assert.equal(f.app.labels,true);assert.equal(f.attributes['aria-pressed'],'true');assert.equal(f.app.pinNodes[1].node.hidden,false);
});

test('hidden or empty presence badges do not keep ordinary room labels visible when labels are off',()=>{
 for(const empty of [false,true]){const f=fixture({labels:false,presence:empty});if(empty)f.badge.textContent='';f.app.projectLabels();assert.equal(f.app.labelNodes[0].node.hidden,true)}
});

test('selection, recent-state expansion and prior screen slots cannot resurrect an occluded pin',()=>{
 const f=fixture({narrow:true});f.app.selected={type:'device',id:'light.synthetic_blocked'};f.app.pinScreenPositions=[{id:'light.synthetic_blocked',x:420,y:270,width:44,height:44,visible:true,anchorX:420,anchorY:270}];
 for(let i=0;i<3;i++)f.app.projectLabels();assert.equal(f.app.pinNodes[0].node.hidden,true);assert.ok(!f.app.pinScreenPositions.find(p=>p.id==='light.synthetic_blocked').visible);
 assert.equal(f.calls.anchors.at(-1),null);
});

test('layout editing retains in-view room and device markers even when browse labels are disabled or occluded',()=>{
 const f=fixture({labels:false,edit:true});f.app.projectLabels();assert.ok(f.app.pinNodes.every(p=>!p.node.hidden));assert.ok(f.app.labelNodes.every(p=>!p.node.hidden));
});

test('occluded devices remain in the existing locate path and photo mode keeps its layer hidden',()=>{
 const f=fixture();f.app.projectLabels();assert.equal(f.app.pinNodes[0].node.hidden,true);assert.equal(f.app.locateDevice('light.synthetic_blocked'),true);assert.equal(f.calls.focus[0].id,'light.synthetic_blocked');
 f.layer.hidden=true;f.app.projectLabels();assert.equal(f.layer.hidden,true,'projection must not unhide a photo experience overlay');
});

test('clicking the actual labels button cannot revive the label layer over a photo experience',()=>{
 const f=fixture();f.layer.hidden=true;f.button.onclick();assert.equal(f.app.labels,false);assert.equal(f.layer.hidden,true);assert.equal(f.attributes['aria-pressed'],'false');
 f.button.onclick();assert.equal(f.app.labels,true);assert.equal(f.layer.hidden,true);assert.equal(f.attributes['aria-pressed'],'true');
});

test('status exceptions still obey the camera frustum and workspace-panel occlusion',()=>{
 const outside=fixture({labels:false});outside.app.scene.project=()=>({x:150,y:180,visible:false});outside.app.projectLabels();assert.equal(outside.app.labelNodes[0].node.hidden,true);
 const blocked=fixture({labels:false});blocked.app.root.querySelector=()=>({});blocked.calls.blocked=[{left:0,top:0,right:1000,bottom:700}];blocked.app.projectLabels();assert.equal(blocked.app.labelNodes[0].node.hidden,true);
});

test('visibility checks receive the original physical and marker anchors without altering layout coordinates',()=>{
 const f=fixture(),before=JSON.stringify(f.app.pinNodes.map(p=>p.placement));f.app.pinNodes[1].node.dataset.physical='true';f.app.projectLabels();
 const marker=f.calls.devices.find(c=>c.id==='light.synthetic_blocked'),physical=f.calls.devices.find(c=>c.id==='light.synthetic_visible');
 assert.equal(marker.point.x,6);assert.equal(marker.point.z,2);assert.equal(marker.point.y,.25);assert.equal(physical.point.x,12);assert.equal(physical.point.z,2);assert.equal(physical.point.y,1.8);assert.equal(JSON.stringify(f.app.pinNodes.map(p=>p.placement)),before);
});
