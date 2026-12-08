import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const section=(start,end)=>source.slice(source.indexOf('  '+start),source.indexOf('  '+end));
const methods=vm.runInNewContext('(class {'+section('openDeviceSearch() {','renderCatalogList() {')+section('bindDeviceList(parent) {','prepareRotation() {')+'}).prototype',{
 visibleWorkspaceRects:stage=>stage.blocked||[],
 workspaceFocusPoint:(_w,_h,blocked)=>blocked.length?null:{x:100,y:120}
});
test('reopening a folded device catalog restores it before focusing search',()=>{
 const calls=[];
 const app={active:true,select:()=>true,inspectorToggle:{collapsed:true,restore:()=>calls.push('restore')},el:()=>({querySelector:()=>({focus:()=>calls.push('focus')})})};
 assert.equal(methods.openDeviceSearch.call(app),true);assert.deepEqual(calls,['restore','focus']);
});
test('search selection respects rejected edits and never locates or operates another device',()=>{
 const button={dataset:{deviceSelect:'light.review'}};let navigated=false;
 methods.bindDeviceList.call({select:()=>false,locateDevice:()=>{navigated=true;}},{querySelectorAll:()=>[button]});
 button.onclick();assert.equal(navigated,false);
});
test('accepted search result selects its exact identity before locating, without hardware operations',()=>{
 const calls=[],button={dataset:{deviceSelect:'light.review'}};
 methods.bindDeviceList.call({select:s=>(calls.push(['select',s.type,s.id]),true),locateDevice:id=>calls.push(['locate',id]),execute:()=>assert.fail('unexpected device command')},{querySelectorAll:()=>[button]});
 button.onclick();assert.deepEqual(calls,[['select','device','light.review'],['locate','light.review']]);
});
test('missing and stale-unplaced search positions never move the view or issue a command',()=>{
 let moved=false;const app={active:true,scene:{focusDevice:()=>{moved=true;}},visibleDevices:()=>[],status:()=>{},execute:()=>assert.fail('unexpected device command')};
 assert.equal(methods.locateDevice.call(app,'light.review'),false);assert.equal(moved,false);
});
test('device location accounts for current panel obstruction and preserves the placement',()=>{
 const placement={entityId:'light.review',x:1,z:2},statuses=[];let moved=false;
 const app={active:true,scene:{focusDevice:()=>{moved=true;return true;}},visibleDevices:()=>[placement],status:text=>statuses.push(text),el:()=>({clientWidth:390,clientHeight:600}),root:{querySelector:()=>({blocked:[{}]})}};
 const before=JSON.stringify(placement);
 assert.equal(methods.locateDevice.call(app,'light.review'),false);assert.equal(moved,false);assert.equal(JSON.stringify(placement),before);assert.ok(statuses.length);
});
test('a placed result folds search details before camera focus so narrow screens remain usable',()=>{
 const calls=[],button={dataset:{deviceSelect:'light.review'}};
 const app={selected:{type:'catalog'},visibleDevices:()=>[{entityId:'light.review'}],select:s=>{calls.push('select:'+s.id);return true;},inspectorToggle:{fold:()=>calls.push('fold')},locateDevice:id=>calls.push('locate:'+id)};
 methods.bindDeviceList.call(app,{querySelectorAll:()=>[button]});button.onclick();
 assert.deepEqual(calls,['select:light.review','fold','locate:light.review']);
});
test('a rejected search selection does not fold the pending editing panel',()=>{
 const calls=[],button={dataset:{deviceSelect:'light.review'}};
 const app={selected:{type:'catalog'},select:()=>false,visibleDevices:()=>{throw Error('unexpected view read');},inspectorToggle:{fold:()=>calls.push('fold')},locateDevice:()=>calls.push('locate')};
 methods.bindDeviceList.call(app,{querySelectorAll:()=>[button]});button.onclick();assert.deepEqual(calls,[]);
});
test('an unplaced result keeps its details visible rather than folding into an empty location',()=>{
 const calls=[],button={dataset:{deviceSelect:'light.review'}};
 const app={selected:{type:'catalog'},select:()=>true,visibleDevices:()=>[],inspectorToggle:{fold:()=>calls.push('fold')},locateDevice:()=>calls.push('locate')};
 methods.bindDeviceList.call(app,{querySelectorAll:()=>[button]});button.onclick();assert.deepEqual(calls,['locate']);
});
