import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Layout from '../home-layout-model.js';
import {layoutUuid} from '../home3d/layout-id.mjs';
const lan={getRandomValues:crypto.getRandomValues.bind(crypto)};
test('LAN secure randomness fallback creates distinct valid version 4 layout UUIDs',()=>{
 const ids=new Set(Array.from({length:1000},()=>layoutUuid(lan)));
 assert.equal(ids.size,1000);for(const id of ids)assert.match(id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
 assert.throws(()=>layoutUuid({}),/浏览器.*随机|安全.*随机|随机.*不可用/);
});
const source=fs.readFileSync(new URL('../home3d/furniture-editor.mjs',import.meta.url),'utf8').replace(/^import[^\n]*;\n/gm,'').replaceAll('export function','function');
function fixture(provider){
 const layout=Layout.validate({...Layout.empty(),rooms:[{id:'synthetic-room',name:'示例空间',spaceId:null,x:0,z:0,rotation:0,height:3,color:'#445566',points:[{x:-5,z:-5},{x:5,z:-5},{x:5,z:5},{x:-5,z:5}],openings:[],decor:{kind:'none',items:[{id:'custom_original',model:'chair',x:0,z:0,rotation:23,scale:1,color:'#aaccee',axisScale:{x:1.2,y:.8,z:1.4}}]}}]});
 const scene={furnitureData:()=>({model:'chair',roomId:'synthetic-room',key:'custom_original',rotation:23,scale:1,color:'#aaccee',label:'示例椅子'}),furnitureGeometry:()=>({shape:{},others:[],doors:[]}),furnitureFits:()=>true};
 const copy=vm.runInNewContext(source+'\nduplicateFurnitureLayout',{HomeLayout:{...Layout,setFurniture:(l,id,patch)=>Layout.setFurniture(l,id,structuredClone(patch))},crypto:provider,layoutUuid,findDuplicatePlacement:()=>({position:{x:2,z:2}})});
 return{layout,scene,copy};
}
test('duplicate uses the LAN fallback, preserves per-axis appearance, and leaves the original layout intact',()=>{
 const f=fixture(lan),before=structuredClone(f.layout);
 const a=f.copy({...f,id:'synthetic-room::custom_original'}),b=f.copy({...f,id:'synthetic-room::custom_original'});
 assert.notEqual(a.selection.id,b.selection.id);assert.match(a.selection.id,/::copy_[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/);
 assert.deepEqual(f.layout,before);const item=a.layout.rooms[0].decor.items.find(i=>i.id.startsWith('copy_'));
 assert.deepEqual(item.axisScale,before.rooms[0].decor.items[0].axisScale);assert.equal(item.color,'#aaccee');assert.equal(item.rotation,23);assert.equal(Layout.furnitureModel(item),'chair');assert.equal(item.model,undefined);
 assert.equal(Layout.validate(a.layout).rooms[0].decor.items.length,2);
});
test('missing secure randomness fails duplication before any layout mutation',()=>{
 const f=fixture({}),before=structuredClone(f.layout);assert.throws(()=>f.copy({...f,id:'synthetic-room::custom_original'}));assert.deepEqual(f.layout,before);
});
