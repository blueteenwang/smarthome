import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const marker='this.root.addEventListener("keydown", ';
const start=source.lastIndexOf(marker)+marker.length,end=source.indexOf('\n    });',start);
const handler=vm.runInNewContext('('+source.slice(start,end+6).replace('(e) => {','function(e) {')+')');
function fixture(){
 const calls=[];
 const app={edit:true,selected:{type:'device',id:'light.synthetic_keyboard'},root:{dataset:{unifiedToolbar:'true'}},scene:{},rotationControl:{step:.05},
 nudgeObject(...args){calls.push(['nudge',...args]);},property(){assert.fail('object arrows must reuse the screen-direction move path');},closeInspector(){calls.push(['close']);this.selected=null;},history(d){calls.push(['history',d]);},save(){calls.push(['save']);},setPositionPicking(v){calls.push(['pick',v]);}};
 const key=(key,extra={})=>handler.call(app,{key,target:{closest:()=>null},preventDefault(){calls.push(['prevent']);},...extra});
 return{app,calls,key};
}
test('workspace shortcuts leave native form controls, editable text and IME composition untouched',()=>{
 for(const target of [{closest:()=>({})},{isContentEditable:true,closest:()=>null}])for(const key of ['Escape','ArrowRight','z','s']){const f=fixture();f.key(key,{target,ctrlKey:true});assert.deepEqual(f.calls,[]);assert.ok(f.app.selected);}
 for(const ime of [{isComposing:true},{keyCode:229}]){const f=fixture();f.key('ArrowRight',ime);f.key('Escape',ime);assert.deepEqual(f.calls,[]);}
});
test('workspace object arrows use the selected move step and Shift precision through one original move operation',()=>{
 for(const [key,direction] of [['ArrowLeft','left'],['ArrowRight','right'],['ArrowUp','up'],['ArrowDown','down']]){const f=fixture();f.key(key);assert.deepEqual(f.calls,[['prevent'],['nudge',direction,.05]]);}
 const f=fixture();f.key('ArrowRight',{shiftKey:true});assert.deepEqual(f.calls,[['prevent'],['nudge','right',.01]]);f.calls.length=0;f.key('z',{ctrlKey:true});assert.deepEqual(f.calls,[['prevent'],['history',-1]]);
});
test('Escape cancels the active scene gesture once and preserves the selected object for continued editing',()=>{
 const f=fixture(),selected=f.app.selected;f.app.scene.drag={};f.app.scene.pointer={};f.app.scene.cancelDrag=()=>{f.calls.push(['cancel']);f.app.scene.drag=null;f.app.scene.pointer=null;};f.key('Escape');assert.deepEqual(f.calls,[['prevent'],['cancel']]);assert.equal(f.app.selected,selected);f.calls.length=0;f.key('Escape');assert.deepEqual(f.calls,[['close']]);
});
test('browse and edit navigation arrows never move a layout object',()=>{
 for(const change of [f=>f.app.edit=false,f=>f.app.scene.editNavigation=true]){const f=fixture();change(f);f.key('ArrowRight');assert.deepEqual(f.calls,[]);}
});

test('claimed keyboard events and platform navigation modifiers never move objects',()=>{
 for(const extra of [{defaultPrevented:true},{ctrlKey:true},{metaKey:true},{altKey:true}]){const f=fixture();f.key('ArrowRight',extra);assert.deepEqual(f.calls,[]);}
 const f=fixture();f.app.scene.pointer={};f.app.scene.cancelDrag=()=>{f.calls.push(['cancel']);f.app.scene.pointer=null;};const selected=f.app.selected;f.key('Escape');assert.equal(f.app.selected,selected);assert.deepEqual(f.calls,[['prevent'],['cancel']]);
});
