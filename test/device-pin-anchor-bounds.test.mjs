import {LabelPlanCache} from '../home3d/label-plan-cache.mjs';
import {planOverviewLabels} from '../home3d/overview-label-policy.mjs';
import {pinState} from '../home3d/display-policy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {arrangeDevicePins} from '../home3d/display-policy.mjs';
import {selectedAnchorGeometry} from '../home3d/device-anchor.mjs';
const pin=(id,extra={})=>({id,x:195,y:200,width:44,height:44,visible:true,...extra});
const distance=p=>Math.hypot(p.x-p.anchorX,p.y-p.anchorY);
test('dense mobile pins stay near their projected anchors instead of filling unrelated parts of the floor',()=>{
 const input=Array.from({length:30},(_,i)=>pin('synthetic-'+i)),before=structuredClone(input),result=arrangeDevicePins(input,390,600);
 assert.deepEqual(input,before);assert.equal(result.length,30);assert.ok(result.filter(p=>p.visible).length>=2);assert.ok(result.some(p=>!p.visible));
 for(const p of result.filter(p=>p.visible))assert.ok(distance(p)<=76,'ordinary marker offset is bounded in both axes together');
});
test('old screen slots hundreds of pixels away are rejected even when projection jitter is tiny',()=>{
 const current=pin('synthetic-fan',{x:196}),old={...current,x:320,y:400,anchorX:195,anchorY:200};
 const [result]=arrangeDevicePins([current],390,600,{previousPositions:[old]});assert.equal(result.visible,true);assert.ok(distance(result)<=76);assert.notEqual(result.y,400);
});
test('a far free panel strip cannot make an ordinary device appear in another part of the room',()=>{
 const input=pin('synthetic-switch',{x:330,y:300}),[result]=arrangeDevicePins([input],390,600,{blockedRects:[{left:50,top:0,right:390,bottom:600}]});
 assert.equal(result.visible,false);assert.equal(result.x,input.x);assert.equal(result.y,input.y);
});
test('selecting a previously crowded-out entity makes its own nearby marker visible without losing other identities',()=>{
 const input=Array.from({length:30},(_,i)=>pin('synthetic-'+i)),first=arrangeDevicePins(input,390,600),hidden=first.find(p=>!p.visible);
 const second=arrangeDevicePins(input,390,600,{previousPositions:first,selectedId:hidden.id}),selected=second.find(p=>p.id===hidden.id);
 assert.equal(selected.visible,true);assert.equal(selected.x,195);assert.equal(selected.y,200);assert.equal(new Set(second.map(p=>p.id)).size,input.length);
});
test('only a selected pin may use a bounded compact panel detour and it keeps its true anchor for guidance',()=>{
 const input=pin('synthetic-selected',{x:180,y:180,width:176}),blockedRects=[{left:49,top:0,right:390,bottom:600}];
 const [result]=arrangeDevicePins([input],390,600,{selectedId:input.id,blockedRects});
 assert.equal(result.visible,true);assert.equal(result.compact,true);assert.equal(result.x,22);assert.ok(distance(result)<=192);assert.equal(result.anchorX,180);assert.equal(result.anchorY,180);
 const guide=selectedAnchorGeometry({anchor:input,marker:result,width:390,height:600});assert.equal(guide.line.x1,180);assert.equal(guide.line.x2,22);
});
test('old selected detours cannot become sticky after the entity is no longer selected',()=>{
 const old={...pin('synthetic-old',{x:180,y:180}),x:22,anchorX:180,anchorY:180,compact:true};
 const [result]=arrangeDevicePins([pin('synthetic-old',{x:181,y:180})],390,600,{previousPositions:[old]});assert.equal(result.visible,true);assert.ok(distance(result)<=76);assert.equal(result.x,181);
});
test('actual app projection restores a hidden pin after selection from the room device list',async()=>{
 const fs=await import('node:fs'),vm=await import('node:vm');
 const policy=await import('../home3d/display-policy.mjs'),source=fs.readFileSync('home3d/app.mjs','utf8'),start=source.indexOf('  projectLabels() {'),end=source.indexOf('\n  select(selection)',start);
 const context=vm.createContext({LabelPlanCache,pinState,planOverviewLabels,arrangeDevicePins,arrangeRoomLabels:policy.arrangeRoomLabels,unclutterLabels:policy.unclutterLabels,selectedAnchorGeometry,visibleWorkspaceRects:()=>[],matchMedia:()=>({matches:true}),G:{localToWorld:(_,p)=>p}});
 vm.runInContext('globalThis.View=class {'+source.slice(start,end)+'}',context);
 const labels={clientWidth:390,clientHeight:600},room={id:'synthetic-room'},app=Object.assign(new context.View(),{labels:true,edit:false,selected:null,labelNodes:[],scene:{presentation:true,project:()=>({x:195,y:200,visible:true})},root:{querySelector:()=>null},el:()=>labels});
 app.pinNodes=Array.from({length:30},(_,i)=>({placement:{entityId:'synthetic-'+i,name:'Synthetic lamp',x:0,z:0},room,node:{dataset:{selected:'false'},style:{},hidden:false,querySelector:()=>null}}));
 app.catalog={devices:app.pinNodes.map(p=>({entity_id:p.placement.entityId,state:'off',available:true,attributes:{}}))};
 app.projectLabels();const entry=app.pinNodes.find(p=>p.node.hidden);assert.ok(entry);
 app.selected={type:'device',id:entry.placement.entityId};entry.node.dataset.selected='true';app.projectLabels();
 assert.equal(entry.node.hidden,false);assert.equal(app.pinNodes.length,30);assert.ok(Math.hypot(parseFloat(entry.node.style.left)-195,parseFloat(entry.node.style.top)-200)<=192);
});
