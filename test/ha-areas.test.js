const test=require('node:test'),assert=require('node:assert/strict');const {SpaceRegistry}=require('../lib/spatial-intelligence');
test('HA entity area overrides device area; explicit local binding wins',()=>{
 const registry=new SpaceRegistry({rooms:[{id:'manual',name:'本地测试空间'}],bindings:{'light.manual':'manual'}});
 registry.syncHaRegistry({areas:[{area_id:'area-one',name:'测试空间一'},{area_id:'area-two',name:'测试空间二'}],devices:[{id:'device-fixture',area_id:'area-one'}],entities:[{entity_id:'light.direct',area_id:'area-two',device_id:'device-fixture'},{entity_id:'light.inherited',device_id:'device-fixture'},{entity_id:'light.manual',area_id:'area-two'}]});
 assert.equal(registry.resolve({entity_id:'light.direct'}).name,'测试空间二');assert.equal(registry.resolve({entity_id:'light.inherited'}).name,'测试空间一');assert.equal(registry.resolve({entity_id:'light.manual'}).name,'本地测试空间');assert.equal(registry.allRooms().length,3);
 registry.syncHaRegistry({areas:[],devices:[],entities:[]});assert.equal(registry.allRooms().length,1);
});
