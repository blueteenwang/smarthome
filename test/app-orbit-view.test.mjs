import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync('home3d/app.mjs','utf8');
const methods=source.slice(source.indexOf('  clearRoomNavigationError() {'),source.indexOf('\n  select(selection)'));
const views=source.slice(source.indexOf('  viewButtons(top) {'),source.indexOf('\n  async setEdit('));
const status=source.slice(source.indexOf('  status(text,'),source.indexOf('\n  get dirty()'));
const perspective=source.slice(source.indexOf('    this.el("perspective").onclick ='),source.indexOf('    this.el("top").onclick'));
const fit=source.slice(source.indexOf('    this.el("fit").onclick ='),source.indexOf('    this.el("cut").onclick'));
function fixture(){
 const nodes=new Map(),calls=[],create=()=>({dataset:{},attrs:{},hidden:false,textContent:'',setAttribute(k,v){this.attrs[k]=v}});
 const context=vm.createContext({});vm.runInContext('globalThis.View=class {'+methods+views+status+' bindActions(){'+perspective+fit+'}}',context);
 const app=Object.assign(new context.View(),{active:true,edit:false,busy:false,layout:{rooms:[{id:'synthetic-room'}]},selected:null,scene:{presentation:true,setPresentation:v=>{calls.push(['presentation',v]);app.scene.presentation=v},setTop:v=>calls.push(['top',v]),fit:()=>calls.push(['fit']),focusRoom:()=>true},el:key=>{if(!nodes.has(key))nodes.set(key,create());return nodes.get(key)},renderLabels(){calls.push(['labels'])},select(s){this.selected=s;return true}});
 app.bindActions();return{app,nodes,calls};
}
test('bottom orbit button uses the original global Orbit path with no extra menu entry or indoor walking call',()=>{
 const f=fixture();assert.match(source,/<button data-h3="perspective" aria-pressed="false">环绕<\/button>/);assert.ok(!source.includes('mountOrbitView'));assert.ok(!source.includes('walkToRoom'));assert.ok(!source.includes('walkActive'));
 f.nodes.get('perspective').onclick();assert.deepEqual(f.calls.slice(0,2),[['presentation',false],['top',false]]);assert.equal(f.nodes.get('perspective').attrs['aria-pressed'],'true');assert.equal(f.nodes.get('overview').attrs['aria-pressed'],'false');assert.match(f.nodes.get('perspective').attrs['aria-label'],/^环绕查看/);
 f.app.scene.presentation=true;f.app.viewButtons(false);assert.equal(f.nodes.get('perspective').attrs['aria-pressed'],'false');assert.equal(f.nodes.get('overview').attrs['aria-pressed'],'true');
});
test('FlatScene retains its disabled orbit button and view changes do not change edit or device capability handling',()=>{
 assert.match(source,/this\.scene = new FlatScene[\s\S]*?this\.el\("perspective"\)\.disabled = true/);
 const f=fixture(),before=JSON.stringify(f.app.layout);f.nodes.get('perspective').onclick();assert.equal(JSON.stringify(f.app.layout),before);assert.equal(f.app.selected,null);
});
test('only owned room-navigation errors clear on successful room focus or overview return',()=>{
 for(const mode of ['focus','fit']){const f=fixture();f.app.scene.focusRoom=()=>false;assert.equal(f.app.enterRoom('synthetic-room'),false);assert.equal(f.app.statusSource,'room-navigation');assert.equal(f.app.statusError,true);f.app.scene.focusRoom=()=>true;
  if(mode==='focus')assert.equal(f.app.enterRoom('synthetic-room'),true);else f.nodes.get('fit').onclick();
  assert.equal(f.app.roomNavigationError,false);assert.equal(f.app.statusError,false);assert.equal(f.nodes.get('feedback').hidden,true);assert.equal(f.nodes.get('status').textContent,'');
 }
 const f=fixture();f.app.roomNavigationError=true;f.app.status('Synthetic independent HA failure',true,'ha');f.app.enterRoom('synthetic-room');assert.equal(f.app.statusError,true);assert.equal(f.nodes.get('status').textContent,'Synthetic independent HA failure');
});
