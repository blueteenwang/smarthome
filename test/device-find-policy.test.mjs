import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogPage} from '../home3d/display-policy.mjs';
const layout={rooms:[{id:'room-a',name:'示例工作间',spaceId:'area-a'},{id:'room-b',name:'示例休息间',spaceId:'area-b'}],devices:[{entityId:'light.synthetic_a',roomId:'room-a',name:'阅读灯'},{entityId:'light.synthetic_b',roomId:'room-b'},{entityId:'cover.synthetic',roomId:'room-a'},{entityId:'light.hidden_flag',roomId:'room-a',hidden:true},{entityId:'light.hidden_list',roomId:'room-a'}],hiddenDevices:['light.hidden_list']};
const catalog={spaces:[{id:'area-a',name:'示例一楼'},{id:'area-b',name:'示例二楼'}],devices:[{entity_id:'light.synthetic_a',display_name:'桌面照明',attributes:{friendly_name:'相同灯名'},space:{id:'area-a'}},{entity_id:'light.synthetic_b',attributes:{friendly_name:'相同灯名'},space:{id:'area-b'}},{entity_id:'cover.synthetic',space:{id:'area-a'}},{entity_id:'light.hidden_flag'},{entity_id:'light.hidden_list'},{entity_id:'sensor.synthetic_presence',attributes:{device_class:'occupancy'},space:{id:'area-a'}},{entity_id:'light.unplaced',space:{id:'area-b'}}]};
const role=d=>d.entity_id.startsWith('sensor.')?'auxiliary':'primary';
const find=(query,options={})=>catalogPage({layout,catalog,role,query,...options}).items.map(d=>d.entity_id);
test('structured names, custom layout names, rooms and HA area names combine as AND terms',()=>{
 const before=JSON.stringify({layout,catalog});
 assert.deepEqual(find('阅读灯 一楼'),['light.synthetic_a']);
 assert.deepEqual(find('桌面照明 工作间'),['light.synthetic_a']);
 assert.deepEqual(find('相同灯名 二楼'),['light.synthetic_b']);
 assert.deepEqual(find('休息间 一楼'),[]);
 assert.equal(JSON.stringify({layout,catalog}),before);
});
test('Chinese device categories and domain search work without changing display-role eligibility',()=>{
 assert.deepEqual(find('工作间 窗帘'),['cover.synthetic']);
 assert.deepEqual(find('COVER'),['cover.synthetic']);
 assert.deepEqual(find('传感器'),[]);
 assert.deepEqual(find('一楼 传感器',{showAux:true}),['sensor.synthetic_presence']);
 assert.deepEqual(find('occupancy',{showAux:true}),['sensor.synthetic_presence']);
 assert.deepEqual(find('  ＣＯＶＥＲ　 '),['cover.synthetic']);
});
test('placed quick search excludes hidden placement while all and unplaced retain inventory semantics',()=>{
 assert.deepEqual(find('',{placement:'placed'}),['light.synthetic_a','light.synthetic_b','cover.synthetic']);
 assert.ok(find('').includes('light.hidden_list'));
 assert.deepEqual(find('',{placement:'unplaced'}),['light.unplaced']);
 assert.deepEqual(find('灯',{spaceId:'area-b',placement:'placed'}),['light.synthetic_b']);
 const page=catalogPage({layout,catalog,role,limit:2});assert.equal(page.items.length,2);assert.equal(page.remaining,4);
});
