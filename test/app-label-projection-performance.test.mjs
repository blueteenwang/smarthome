import {LabelPlanCache} from '../home3d/label-plan-cache.mjs';
import {planOverviewLabels} from '../home3d/overview-label-policy.mjs';
import {pinState} from '../home3d/display-policy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const method=source.slice(source.indexOf('  projectLabels() {'),source.indexOf('\n  clearRoomNavigationError()',source.indexOf('  projectLabels() {')));
function fixture(){
 const counts={reads:0,writes:0,media:0,anchors:0,visibility:0},media={matches:false};
 const makeNode=(width,text='')=>{let hidden=false;const node={textContent:text,dataset:{},querySelector(selector){return selector==='[data-presence-badge]'?{hidden:false,textContent:'持续存在'}:{textContent:'示例设备'};}};Object.defineProperty(node,'offsetWidth',{get(){counts.reads++;return width;}});Object.defineProperty(node,'hidden',{get(){return hidden;},set(value){counts.writes++;hidden=value;}});node.style=new Proxy({}, {set(target,key,value){counts.writes++;target[key]=value;return true;}});return node;};
 const room={id:'room-demo',x:0,z:0,name:'示例房间',points:[{x:0,z:0},{x:4,z:0},{x:4,z:4}]},roomNode=makeNode(100,'示例房间'),pin=makeNode(160);pin.dataset.selected='true';pin.dataset.compact='false';
 const viewport={clientWidth:800,clientHeight:600};let pan=0,vacuumX=1;
 const scene={project(point){return {x:point.x+pan,y:point.z,visible:true};},devicePosition(){return {x:vacuumX,y:0,z:2};},labelVisibility(){return {roomVisible(){counts.visibility++;return true;},deviceVisible(){counts.visibility++;return true;}};}};
 const context={LabelPlanCache,pinState,planOverviewLabels,G:{interior(){counts.anchors++;return {x:2,z:2};},localToWorld(r,p){return {x:p.x+r.x,z:p.z+r.z};}},matchMedia(){counts.media++;return media;},visibleWorkspaceRects:()=>[],arrangeDevicePins:pins=>pins,arrangeRoomLabels:positions=>positions,unclutterLabels:positions=>new Set(positions.filter(p=>p.visible).map(p=>p.id)),selectedAnchorGeometry:()=>null};
 const project=vm.runInNewContext('({'+method+'}).projectLabels',context);
 const app={scene,catalog:{devices:[{entity_id:'vacuum.demo',state:'idle',available:true,attributes:{}}]},edit:false,labels:true,labelNodes:[{room,node:roomNode,anchor:{x:2,z:2}}],pinNodes:[{room,node:pin,placement:{entityId:'vacuum.demo',x:0,z:0,y:0}}],el:()=>viewport,root:{querySelector:()=>null},selected:{type:'device',id:'vacuum.demo'}};
 return {counts,media,project:()=>project.call(app),viewport,roomNode,pin,setPan:v=>pan=v,setVacuum:v=>vacuumX=v,app};
}
test('stable label projection reuses measured width and room anchors without repeat DOM writes',()=>{
 const f=fixture();f.project();assert.equal(f.counts.reads,2);assert.equal(f.counts.anchors,0);const writes=f.counts.writes;
 f.project();assert.equal(f.counts.reads,2);assert.equal(f.counts.writes,writes);assert.equal(f.counts.visibility,2);assert.equal(f.counts.media,1);
});
test('resize and changed room text invalidate measurements while camera and vacuum movement remain immediate',()=>{
 const f=fixture();f.project();f.setPan(20);f.setVacuum(3);f.project();assert.equal(f.roomNode.style.left,'22px');assert.equal(f.pin.style.left,'23px');
 f.viewport.clientWidth=390;f.project();assert.equal(f.counts.reads,4);
 f.roomNode.textContent='示例房间 · 持续存在';f.project();assert.equal(f.counts.reads,5);
});
test('unmeasured hidden labels retry width only after becoming visible',()=>{
 const f=fixture();f.roomNode.hidden=true;f.project();assert.equal(f.counts.reads,1);assert.equal(f.roomNode.hidden,false);f.project();assert.equal(f.counts.reads,2);
});

test('cached media query reads live matches and changes touch target geometry without another query allocation',()=>{
 const f=fixture();f.pin.dataset.selected='false';f.app.selected=null;f.project();assert.equal(f.app.pinScreenPositions[0].width,40);f.media.matches=true;f.project();assert.equal(f.app.pinScreenPositions[0].width,44);assert.equal(f.counts.media,1);
});
