import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const method=source.slice(source.indexOf('  openDeviceSearch() {'),source.indexOf('  renderCatalogList() {'));
const proto=vm.runInNewContext('({'+method+'})');
test('search entry selects only the catalog, clears prior filters and focuses existing search',()=>{
 let focused=false,selection;
 const app={active:true,busy:false,query:'old',catalogSpace:'old-room',catalogPlacement:'unplaced',select:s=>(selection=s,true),el:()=>({querySelector:()=>({focus:()=>{focused=true;}})})};
 assert.equal(proto.openDeviceSearch.call(app),true);assert.equal(selection.type,'catalog');assert.equal(app.catalogPlacement,'placed');assert.equal(app.query,'');assert.equal(app.catalogSpace,'');assert.equal(focused,true);
});
test('rejected pending edits retain search state and never focus or navigate',()=>{
 const app={active:true,query:'retained',catalogSpace:'room',catalogPlacement:'unplaced',select:()=>false,el:()=>{throw Error('unexpected focus');}};
 assert.equal(proto.openDeviceSearch.call(app),false);assert.equal(app.query,'retained');assert.equal(app.catalogSpace,'room');assert.equal(app.catalogPlacement,'unplaced');
});
test('inactive or busy workspace cannot open search',()=>{
 for(const app of [{active:false},{active:true,busy:true}])assert.equal(proto.openDeviceSearch.call(app),false);
});
