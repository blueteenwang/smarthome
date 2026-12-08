import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const methods=source.slice(source.indexOf('  syncInteriorViewButton() {'),source.indexOf('  enterRoom(id,point) {'));
const UI=Function('return class {'+methods+'}')();
function fixture(){
 const calls=[],button={setAttribute(k,v){this[k]=v;}},details={open:true};
 const scene={top:false,enterInterior(id){calls.push(['enter',id]);this.interiorView={roomId:id};return true;},exitInterior(){calls.push(['exit']);this.interiorView=null;},canvas:{focus(){calls.push(['focus']);}}};
 const app=Object.assign(new UI(),{active:true,layout:{rooms:[{id:'fictional-room'}]},selected:{type:'room',id:'fictional-room'},scene,spaceToolbar:{views:details},el:()=>button,setPositionPicking(){calls.push(['cancelPick']);},inspectorToggle:{fold(){calls.push(['fold']);},restore(){calls.push(['restore']);}},viewButtons(){app.syncInteriorViewButton();},status(text){calls.push(['status',text]);}});
 return {app,scene,calls,button,details};
}
test('interior task enters the selected room, closes menu, focuses canvas and exits through original camera restoration',()=>{
 const f=fixture();assert.equal(f.app.toggleInteriorView(),true);assert.equal(f.details.open,false);assert.deepEqual(f.calls.find(c=>c[0]==='enter'),['enter','fictional-room']);assert.equal(f.button.textContent,'进入');assert.equal(f.button['aria-pressed'],'true');assert.ok(f.calls.some(c=>c[0]==='focus'));
 assert.equal(f.app.toggleInteriorView(),true);assert.equal(f.scene.interiorView,null);assert.equal(f.button.textContent,'进入');assert.ok(f.calls.some(c=>c[0]==='restore'));
});
test('missing room, failed renderer and editing never claim that an interior view opened',()=>{
 const f=fixture();f.app.selected=null;assert.equal(f.app.toggleInteriorView(),false);assert.equal(f.calls.some(c=>c[0]==='enter'),false);
 f.app.selected={type:'room',id:'fictional-room'};f.scene.enterInterior=()=>false;assert.equal(f.app.toggleInteriorView(),false);assert.equal(f.calls.some(c=>c[0]==='fold'),false);
 f.app.edit=true;assert.equal(f.app.toggleInteriorView(),false);f.app.syncInteriorViewButton();assert.equal(f.button.disabled,true);
});
