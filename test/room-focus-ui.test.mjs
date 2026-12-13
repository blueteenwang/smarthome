import {LabelPlanCache} from '../home3d/label-plan-cache.mjs';
import {planOverviewLabels} from '../home3d/overview-label-policy.mjs';
import {pinState} from '../home3d/display-policy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {arrangeDevicePins,arrangeRoomLabels,unclutterLabels} from '../home3d/display-policy.mjs';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
const realm=vm.createContext({LabelPlanCache,pinState,planOverviewLabels,matchMedia:()=>({matches:false}),arrangeDevicePins,arrangeRoomLabels,unclutterLabels,G:{localToWorld:(_room,p)=>p,interior:()=>({x:0,z:0})}});
vm.runInContext(source+'\nthis.App=Home3DApp;',realm);
function label(id,x){const badge={hidden:false,textContent:'状态待确认'};return {room:{id,name:id,points:[]},anchor:{x,z:0},node:{dataset:{},style:{},hidden:false,textContent:id+'状态待确认',offsetWidth:120,attributes:{},setAttribute(k,v){this.attributes[k]=v;},querySelector:()=>badge}};}
function fixture(){const rows=[label('synthetic-a',150),label('synthetic-b',550)],app=Object.assign(Object.create(realm.App.prototype),{edit:false,selected:{type:'room',id:'synthetic-a'},labelNodes:rows,pinNodes:[],layout:{devices:[]},el:()=>({clientWidth:800,clientHeight:600}),root:{querySelector:()=>null},scene:{labelVisibility:()=>({roomVisible:()=>false}),project:p=>({x:p.x,y:300,visible:true})}});return {app,rows};}
test('selected room retains its status; other room names remain interactive without duplicate badge emphasis',()=>{
 const {app,rows}=fixture();app.syncRoomLabelFocus();assert.equal(rows[0].node.dataset.focusContext,'selected');assert.equal(rows[0].node.attributes['aria-pressed'],'true');assert.equal(rows[1].node.dataset.focusContext,'other');assert.equal(rows[1].node.attributes['aria-pressed'],'false');
 assert.equal(rows[1].node.querySelector().textContent,'状态待确认','visual decluttering must not replace the authoritative status');
 app.projectLabels();assert.equal(rows[0].node.hidden,false,'selected room status may keep its label visible');assert.equal(rows[1].node.hidden,true,'an unrelated badge must not override scene visibility');
});
test('same room refresh keeps label measurements; selecting another room invalidates only the changed contexts',()=>{
 const {app,rows}=fixture();app.syncRoomLabelFocus();rows.forEach(r=>r.node.h3MeasuredWidth=120);app.syncRoomLabelFocus();assert.ok(rows.every(r=>r.node.h3MeasuredWidth===120));
 app.selected={type:'room',id:'synthetic-b'};app.syncRoomLabelFocus();assert.equal(rows[1].node.dataset.focusContext,'selected');assert.ok(rows.every(r=>r.node.h3MeasuredWidth===0));
});
test('overview and editing release browse label emphasis without disabling room controls',()=>{
 for(const mode of ['overview','edit']){const {app,rows}=fixture();app.syncRoomLabelFocus();if(mode==='overview')app.selected=null;else app.edit=true;app.syncRoomLabelFocus();assert.ok(rows.every(r=>r.node.dataset.focusContext==='none'));assert.ok(rows.every(r=>r.node.disabled===undefined));}
});
