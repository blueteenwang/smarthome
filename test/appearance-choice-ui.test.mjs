import {assertCanonicalFurnitureCatalog} from './helpers/furniture-catalog-contract.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Layout from '../home-layout-model.js';
import * as Library from '../home3d/furniture-library.mjs';
const source=fs.readFileSync(new URL('../home3d/object-dialog.mjs',import.meta.url),'utf8');
test('creation catalogue has one card per type while all legacy variants remain reachable as styles and materials',()=>{
 const rows=Library.appearanceCatalog('furniture');assertCanonicalFurnitureCatalog(assert,rows);assert.ok(rows.some(row=>row.id==='dryer'));assert.equal(new Set(rows.map(row=>row.id)).size,rows.length);
 assert.equal(rows.filter(row=>row.id==='table').length,1);assert.equal(rows.some(row=>['round_table','marble_table','armchair','single_bed'].includes(row.id)),false);
 for(const model of Layout.furnitureCatalog.map(row=>row.id)){const appearance=Library.furnitureAppearance(model);assert.ok(rows.some(row=>row.id===appearance.type));assert.equal(Library.furnitureMesh(appearance),model);}
 assert.equal(Library.furnitureMesh({type:'table',style:'round',material:'marble'}),'marble_round_table');
});
test('add and edit use the same meaningful options without an unrestricted mesh dropdown',()=>{
 const appearance=Library.furnitureAppearance({type:'table',style:'round',material:'marble'});
 const editor=Library.appearanceEditor('furniture',appearance),add=Library.appearanceEditor('furniture',appearance,{attribute:'data-library-appearance',prefix:'',includeType:false});
 for(const html of [editor,add]){assert.match(html,/款式/);assert.match(html,/材质/);assert.match(html,/value="round" selected/);assert.match(html,/value="marble" selected/);assert.doesNotMatch(html,/value="marble_round_table"/);}
 assert.match(editor,/data-prop="appearance.type"/);assert.match(add,/data-library-appearance="style"/);
 assert.match(Library.appearanceEditor('furniture',Library.furnitureAppearance('chair')),/软包餐椅/);
 assert.doesNotMatch(Library.appearanceEditor('furniture',Library.furnitureAppearance('stool')),/>款式</);
});
test('pending add choices change only the draft appearance and retain a selected color',()=>{
 const nodes=new Map(),fields=[{dataset:{libraryAppearance:'style'},value:'round'},{dataset:{libraryAppearance:'material'},value:'marble'}];
 const section={hidden:false,innerHTML:'',querySelector(selector){if(!nodes.has(selector))nodes.set(selector,{});return nodes.get(selector);},querySelectorAll:selector=>selector==='[data-library-appearance]'?fields:[]};
 const Class=vm.runInNewContext(source.slice(source.indexOf('class ObjectLibrary {'))+'\nObjectLibrary',{G:Layout,FurnitureLibrary:Library,libraryEsc:String});
 const object=new Class({}),item={kind:'model',id:'table',appearance:Library.furnitureAppearance('table'),color:'#abcdee'};Object.assign(object,{opened:true,panel:{querySelector:()=>section},armed:item,defaultColor:()=>null});object.renderColors();
 fields[0].onchange();assert.equal(item.appearance.style,'round');fields[1].onchange();assert.equal(item.appearance.material,'marble');assert.equal(item.color,'#abcdee');assert.equal(Library.furnitureMesh(item.appearance),'marble_round_table');
 const late=fields[0].onchange;object.armed=null;assert.doesNotThrow(()=>late());assert.equal(item.appearance.style,'round');
});
test('canonical editing retains location, independent axis size, color and actual HA identity',()=>{
 const room={id:'room',name:'房间',spaceId:null,color:'#445566',openings:[],height:3,x:0,z:0,rotation:0,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],decor:{kind:'none',items:[{id:'table',model:'table',x:1,z:2,rotation:34,scale:1.2,axisScale:{x:1.3,y:.8,z:1.1},color:'#aabbcc'}]}};
 const original=Layout.validate({...Layout.empty(),rooms:[room],devices:[{entityId:'switch.example',roomId:'room',x:0,z:0,y:1,rotation:0,appearance:{model:'fan',color:'#abcdef',axisScale:{x:1.2,y:1,z:.8}}}]}),before=JSON.stringify(original);
 let next=Layout.updateProperty(original,{type:'furniture',id:'room::table'},'appearance.style','round');next=Layout.updateProperty(next,{type:'furniture',id:'room::table'},'appearance.material','marble');
 const item=next.rooms[0].decor.items[0];assert.equal(Layout.furnitureModel(item),'marble_round_table');assert.equal(item.model,undefined);for(const key of ['x','z','rotation','scale','color'])assert.equal(item[key],original.rooms[0].decor.items[0][key]);assert.deepEqual(item.axisScale,original.rooms[0].decor.items[0].axisScale);
 next=Layout.updateProperty(next,{type:'device',id:'switch.example'},'appearance.type','climate');const device=next.devices[0];assert.equal(device.entityId,'switch.example');assert.equal(device.appearance.type,'climate');assert.equal(device.appearance.style,'standard');assert.equal(device.appearance.color,'#abcdef');assert.deepEqual(device.appearance.axisScale,{x:1.2,y:1,z:.8});assert.equal(JSON.stringify(original),before);
});
test('display source passes only deliberate custom names to the shared name formatter',()=>{
 const app=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8'),helper=app.slice(app.indexOf('const deviceDisplayName='),app.indexOf('const clone ='));
 const received=[],format=vm.runInNewContext(helper+'\ndeviceDisplayName',{DeviceModel:{displayName:(_entity,name)=>{received.push(name);return name||'餐厅灯';}}});const entity={entity_id:'light.example',attributes:{friendly_name:'客厅中两键 餐厅灯 左键'}};
 assert.equal(format(entity,{name:entity.attributes.friendly_name,nameSource:'ha'}),'餐厅灯');assert.equal(received.at(-1),undefined);
 assert.equal(format(entity,{name:entity.attributes.friendly_name}),'餐厅灯');
 assert.equal(format(entity,{name:entity.attributes.friendly_name,nameSource:'custom'}),entity.attributes.friendly_name);
 assert.equal(format(entity,{name:'我的台灯'}),'我的台灯');
});
