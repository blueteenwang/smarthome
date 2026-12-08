import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const methods=source.slice(source.indexOf('  syncNavigationBack() {'),source.indexOf('  syncInteriorViewButton() {'));
const UI=Function('return class {'+methods+'}')();
function fixture(){
 let writes=0;const button={setAttribute(){writes++;}},hint={},calls=[];
 const scene={viewFraming:'overview',enterInterior(id,{point}){calls.push(['enter',id,point]);this.interiorView={roomId:id};return true;},exitInterior(){this.interiorView=null;this.viewFraming='room';calls.push(['exit']);}};
 const app=Object.assign(new UI(),{active:true,scene,layout:{rooms:[{id:'synthetic-room'}]},navigationBackButton:button,navigationHint:hint,select:()=>true,inspectorToggle:{fold(){},restore(){}},viewButtons(){},status(){},setPositionPicking(){},experience:{showOverview(){calls.push(['overview']);return true;}}});
 return {app,button,hint,calls,writes:()=>writes};
}
test('one back action tracks the hierarchy after manual room gestures without repeated DOM writes',()=>{
 const f=fixture();f.app.syncNavigationBack();assert.equal(f.button.hidden,false);assert.equal(f.button.title,'回到全屋');f.app.scene.viewFraming='room';f.app.scene.focusedRoomId='synthetic-room';f.app.syncNavigationBack();assert.equal(f.button.hidden,false);assert.equal(f.button.title,'回到全屋');
 f.app.scene.viewFraming='manual';f.app.syncNavigationBack();assert.equal(f.button.hidden,false);const writes=f.writes();for(let i=0;i<100;i++)f.app.syncNavigationBack();assert.equal(f.writes(),writes);
 f.app.scene.interiorView={roomId:'synthetic-room'};f.app.syncNavigationBack();assert.equal(f.button.title,'退出室内，恢复之前视角');f.app.navigateBack();assert.deepEqual(f.calls,[['exit']]);f.app.navigateBack();assert.deepEqual(f.calls,[['exit'],['overview']]);
});
test('late floor entry is rejected after losing active view, a guarded selection, or current room',()=>{
 const f=fixture();f.app.active=false;assert.equal(f.app.enterInteriorAt('synthetic-room',{x:1,z:1}),false);f.app.active=true;f.app.select=()=>false;assert.equal(f.app.enterInteriorAt('synthetic-room',{x:1,z:1}),false);f.app.select=()=>true;assert.equal(f.app.enterInteriorAt('missing',{x:1,z:1}),false);assert.equal(f.calls.length,0);
 f.app.enterInteriorAt('synthetic-room',{x:1,z:1});assert.equal(f.calls[0][0],'enter');assert.match(f.hint.textContent,/环顾/);f.app.familyPresentation='photo';f.app.syncNavigationBack();assert.equal(f.button.hidden,true);assert.equal(f.hint.hidden,true);
});
