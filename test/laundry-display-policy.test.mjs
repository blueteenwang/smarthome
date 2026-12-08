import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogPage,devicesForRoom,displayPlacements} from '../home3d/display-policy.mjs';
const device=(entity_id,deviceId,name,state='off')=>({entity_id,deviceId,state,attributes:{friendly_name:name},space:{id:'laundry'}});
const role=d=>d.entity_id.startsWith('switch.')?'primary':'auxiliary';
const room={id:'room',spaceId:'laundry',name:'洗衣房'};
const fixture=()=>({
  catalog:{spaces:[{id:'laundry',name:'洗衣房'}],devices:[device('sensor.washer_status','washer','洗衣机程序状态','漂洗中'),device('switch.washer_power','washer','电源'),device('sensor.dryer_status','dryer','烘干机状态','干燥中'),device('switch.dryer_power','dryer','电源')]},
  layout:{rooms:[room],devices:[],hiddenDevices:[]},
});
const ids=rows=>rows.map(d=>d.entity_id);
const autoPlace=(layout,catalog)=>({layout:{...layout,devices:[...layout.devices,...catalog.devices.filter(d=>!layout.devices.some(p=>p.entityId===d.entity_id)).map(d=>({entityId:d.entity_id,roomId:'room'}))]}});
const displayed=(f,options={})=>displayPlacements(f.layout,f.catalog,{role,autoPlace,...options}).map(p=>p.entityId);

test('catalog, room, and inferred placements each show separate laundry machines once',()=>{
  const f=fixture(),expected=['switch.washer_power','switch.dryer_power'];
  assert.deepEqual(ids(catalogPage({...f,role}).items),expected);
  assert.deepEqual(devicesForRoom(f.layout,f.catalog,room,role).map(d=>d.id),expected);
  assert.deepEqual(displayed(f),expected);
  assert.deepEqual(f.layout.devices,[]);
});

test('showAux restores every laundry entity in each display surface',()=>{
  const f=fixture(),expected=ids(f.catalog.devices);
  assert.deepEqual(ids(catalogPage({...f,role,showAux:true}).items),expected);
  assert.deepEqual(devicesForRoom(f.layout,f.catalog,room,role,true).map(d=>d.id),expected);
  assert.deepEqual(displayed(f,{showAux:true}),expected);
});

test('sensor-only machine remains a representative in inferred 3D placements',()=>{
  const f=fixture();f.catalog.devices=f.catalog.devices.filter(d=>d.entity_id.startsWith('sensor.'));
  const expected=ids(f.catalog.devices);
  assert.deepEqual(ids(catalogPage({...f,role}).items),expected);
  assert.deepEqual(devicesForRoom(f.layout,f.catalog,room,role).map(d=>d.id),expected);
  assert.deepEqual(displayed(f),expected);
});

test('multiple saved laundry placements are retained but summarized in default view',()=>{
  const f=fixture();f.layout.devices=f.catalog.devices.map(d=>({entityId:d.entity_id,roomId:'room'}));
  const before=structuredClone(f.layout),expected=['switch.washer_power','switch.dryer_power'];
  assert.deepEqual(ids(catalogPage({...f,role}).items),expected);
  assert.deepEqual(devicesForRoom(f.layout,f.catalog,room,role).map(d=>d.id),expected);
  assert.deepEqual(displayed(f,{editing:true}),expected);
  assert.deepEqual(f.layout,before);
  assert.equal(displayed(f,{editing:true,showAux:true}).length,4);
});

test('search finds representative using hidden sibling name and live status',()=>{
  const f=fixture();
  for(const query of ['洗衣机','程序状态','漂洗中'])assert.deepEqual(ids(catalogPage({...f,role,query}).items),['switch.washer_power'],query);
  assert.deepEqual(ids(catalogPage({...f,role,query:'烘干机'}).items),['switch.dryer_power']);
});

test('missing device IDs never coalesce matching laundry names',()=>{
  const f=fixture();f.catalog.devices=[device('switch.a',undefined,'洗衣机'),device('switch.b',undefined,'洗衣机')];
  const expected=ids(f.catalog.devices);
  assert.deepEqual(ids(catalogPage({...f,role}).items),expected);
  assert.deepEqual(devicesForRoom(f.layout,f.catalog,room,role).map(d=>d.id),expected);
  assert.deepEqual(displayed(f),expected);
});

test('real geometry auto-placement accepts a read-only laundry representative without changing control role',async()=>{
  const {createRequire}=await import('node:module');const require=createRequire(import.meta.url),G=require('../home-layout-model.js');
  const f=fixture();f.catalog.devices=f.catalog.devices.filter(d=>d.entity_id==='sensor.washer_status');
  f.layout=G.validate({...G.empty(),rooms:[{id:'room',name:'测试洗衣房',spaceId:'laundry',x:0,z:0,rotation:0,height:2.7,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}]}],devices:[]});
  const before=structuredClone(f.layout);
  const rows=displayPlacements(f.layout,f.catalog,{role:G.displayRole,autoPlace:G.autoPlace});
  assert.equal(rows.length,1);assert.equal(rows[0].entityId,'sensor.washer_status');assert.equal(rows[0].inferredPosition,true);
  assert.equal(G.displayRole(f.catalog.devices[0]),'auxiliary');assert.deepEqual(f.layout,before);
});
