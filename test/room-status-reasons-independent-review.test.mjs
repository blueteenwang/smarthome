import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Model from '../device-model.js';
import {roomDeviceSummary} from '../home3d/display-policy.mjs';
import {roomPresence} from '../home3d/spatial-presence.mjs';
import {deviceGroups} from '../home3d/device-groups.mjs';
import {observeCatalog,displayCatalog} from '../home3d/state-observation.mjs';
const now=1800000000000,room={id:'room-a',name:'示例空间',spaceId:'synthetic-area'};
const d=(entity_id,state,extra={})=>({entity_id,state,attributes:{},...extra});
const placed=devices=>devices.map(device=>({entityId:device.entity_id,roomId:room.id}));
const summary=(devices,placements=placed(devices))=>roomDeviceSummary(room,placements,devices,{now});
test('fresh offline, reported unknown and aged observations remain distinct without inventing activity',()=>{
 const devices=[d('fan.offline','on',{available:false}),d('light.unknown','unknown'),d('fan.old','on',{stateObservation:{status:'fresh',confirmedAt:now-60001}})];
 const before=structuredClone(devices),s=summary(devices);
 assert.equal(s.stale,3);assert.equal(s.offline,1);assert.equal(s.unknown,1);assert.equal(s.needsSync,1);assert.equal(s.running,0);assert.equal(s.lightOn,0);assert.deepEqual(devices,before);
 assert.doesNotMatch(s.label,/暂无运行设备|正常/);
});
test('expired observed states remain needs-sync and retain existing control prohibition',()=>{
 const source=observeCatalog({devices:[d('light.expired','on')]},{receivedAt:now-60001});
 const before=structuredClone(source),visible=displayCatalog(source,{now}),s=summary(visible.devices);
 assert.equal(visible.devices[0].state,'unknown');assert.equal(visible.devices[0].stateObservation.status,'stale');
 assert.equal(s.stale,1);assert.equal(s.needsSync,1);assert.equal(s.unknown,0);assert.equal(Model.quickActionAllowed(visible.devices[0],'power'),false);assert.deepEqual(source,before);
});
test('fresh safety attention survives offline status elsewhere; expired alarm is not falsely current',()=>{
 const devices=[d('binary_sensor.smoke','on',{attributes:{device_class:'smoke'}}),d('light.offline','unavailable'),d('binary_sensor.old_gas','on',{attributes:{device_class:'gas'},stateObservation:{status:'stale',confirmedAt:now-70000}})];
 const s=summary(devices);assert.equal(s.attention,1);assert.equal(s.offline,1);assert.equal(s.needsSync,1);assert.equal(s.stale,2);assert.match(s.label,/需关注 1/);
});
test('missing and future-dated entities require sync, without borrowing another room ownership',()=>{
 assert.equal(summary([], [{entityId:'light.missing',roomId:room.id}]).needsSync,1);
 assert.equal(summary([d('fan.future','on',{stateObservation:{status:'fresh',confirmedAt:now+1}})]).needsSync,1);
 const devices=[d('light.offline','unavailable')];assert.equal(summary(devices,[{entityId:devices[0].entity_id,roomId:'other'}]).stale,0);
});
function mapFixture(devices){
 const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
 const method=source.slice(source.indexOf('  refreshRoomSummaries() {'),source.indexOf('  renderScene(fit = false)'));
 const refresh=vm.runInNewContext('({'+method+'}).refreshRoomSummaries',{Date:{now:()=>now},roomPresence,roomDeviceSummary,laundryGroups:deviceGroups});
 const badge={textContent:'',hidden:false,title:''},node={dataset:{},attributes:{},querySelector:()=>badge,getAttribute(name){return this.attributes[name]},setAttribute(name,value){this.attributes[name]=value}};
 const app={layout:{rooms:[room],devices:placed(devices)},catalog:{devices},catalogSource:{sourceRevision:1},roomObservedRevision:1,roomObservationInactive:false,roomObservedRooms:[{...room,occupancy:{value:'vacant',freshness:'fresh',observedAt:now-10,expiresAt:now+1000}}],labelNodes:[{room,node}],el:()=>null};
 return {app,badge,node,run:()=>refresh.call(app)};
}
test('map badges suppress repeated device uncertainty while full text and real safety attention remain accessible',()=>{
 const f=mapFixture([d('light.offline','unavailable')]);f.run();assert.equal(f.badge.hidden,true);assert.match(f.app.roomSummaries.get(room.id).label,/离线/);assert.match(f.node.attributes['aria-label'],/离线/);assert.match(f.badge.title,/离线/);
 f.app.catalog.devices.push(d('binary_sensor.smoke','on',{attributes:{device_class:'smoke'}}));f.app.layout.devices=placed(f.app.catalog.devices);f.run();assert.equal(f.badge.hidden,false);assert.match(f.badge.textContent,/需关注 1/);assert.match(f.node.attributes['aria-label'],/离线/);
});
test('stale occupancy evidence is still shown as uncertain and never silently labelled vacant',()=>{
 const f=mapFixture([d('light.offline','unavailable')]);f.app.roomObservedRooms[0].occupancy.expiresAt=now-1;f.run();assert.equal(f.badge.hidden,false);assert.match(f.badge.textContent,/待确认/);assert.doesNotMatch(f.app.roomSummaries.get(room.id).label,/无人/);
});
test('physical grouped reasons choose one category per stale key without duplicate totals',()=>{
 const devices=[d('sensor.offline','unavailable',{deviceId:'synthetic-one'}),d('sensor.unknown','unknown',{deviceId:'synthetic-one'}),d('sensor.old','unknown',{deviceId:'synthetic-one',stateObservation:{status:'stale'}})];
 const groups=[{primary:devices[0],members:devices}],project=()=>roomDeviceSummary(room,placed(devices),devices,{now,groups});
 let s=project();assert.equal(s.stale,1);assert.equal(s.offline,1);assert.equal(s.offline+s.unknown+s.needsSync,s.stale);
 devices[0].stateObservation={status:'stale'};s=project();assert.equal(s.stale,1);assert.equal(s.needsSync,1);assert.equal(s.offline,0);assert.equal(s.unknown,0);
});
test('whole-home text exposes separate outage, reported-unknown and observation-sync counts',()=>{
 const f=mapFixture([d('light.offline','unavailable'),d('sensor.unknown','unknown'),d('fan.aged','on',{stateObservation:{status:'stale'}})]);f.run();
 assert.match(f.app.roomOverviewLabel,/1项离线/);assert.match(f.app.roomOverviewLabel,/1项状态未知/);assert.match(f.app.roomOverviewLabel,/需同步 1项/);assert.doesNotMatch(f.app.roomOverviewLabel,/当前无活动报告/);
});
