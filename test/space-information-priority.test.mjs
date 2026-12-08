import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {roomPresence} from '../home3d/spatial-presence.mjs';
import {roomDeviceSummary} from '../home3d/display-policy.mjs';
import {deviceGroups} from '../home3d/device-groups.mjs';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const method=source.slice(source.indexOf('  refreshRoomSummaries() {'),source.indexOf('  renderScene(fit = false)'));
const now=1800000000000;
const refresh=vm.runInNewContext('({'+method+'}).refreshRoomSummaries',{Date:{now:()=>now},roomPresence,roomDeviceSummary,laundryGroups:deviceGroups});
const room=(id='r')=>({id,name:'示例空间',spaceId:'synthetic-area'});
function fixture(){const r=room();return {layout:{rooms:[r],devices:[{entityId:'light.synthetic',roomId:r.id}]},catalog:{devices:[{entity_id:'light.synthetic',state:'on'}]},catalogSource:{sourceRevision:1},roomObservedRevision:1,roomObservationInactive:false,roomObservedRooms:[{...r,occupancy:{value:'vacant',freshness:'fresh',observedAt:now-100,expiresAt:now+1000}}],el:()=>null};}
test('spatial summary separates confirmed vacancy from device lighting and stale state',()=>{
 const app=fixture();refresh.call(app);assert.match(app.roomSummaries.get('r').label,/无人/);assert.match(app.roomOverviewLabel,/1盏灯亮/);
 app.catalog.devices[0].state='unknown';app.catalog.devices[0].stateObservation={status:'stale'};refresh.call(app);assert.match(app.roomOverviewLabel,/设备状态需同步 1项/);assert.doesNotMatch(app.roomOverviewLabel,/无活动报告/);
});
test('missing, expired and changed source occupancy never becomes vacant',()=>{
 const app=fixture();app.roomObservedRooms=[];refresh.call(app);assert.match(app.roomSummaries.get('r').label,/占用待确认/);assert.doesNotMatch(app.roomSummaries.get('r').label,/无人/);
 app.roomObservedRooms=[{...room(),occupancy:{value:'vacant',freshness:'fresh',observedAt:now-2000,expiresAt:now-1}}];refresh.call(app);assert.doesNotMatch(app.roomSummaries.get('r').label,/无人/);
 app.roomObservedRooms[0].occupancy.expiresAt=now+1000;app.catalogSource.sourceRevision=2;refresh.call(app);assert.doesNotMatch(app.roomSummaries.get('r').label,/无人/);
});
test('whole-home occupancy deduplicates HA spaces and conservatively retains conflicts',()=>{
 const app=fixture();app.layout.rooms.push(room('second'));app.roomObservedRooms=[];refresh.call(app);assert.match(app.roomOverviewLabel,/占用待确认 1处/);assert.doesNotMatch(app.roomOverviewLabel,/2处/);
 app.roomObservedRooms=[{...room('second'),occupancy:{reason:'conflict'}}];refresh.call(app);assert.match(app.roomOverviewLabel,/占用待确认 1处/);
});
test('default view promotes rooms and keeps all-device markers an explicit opt-in',()=>{assert.match(source,/this.labels = false/);assert.match(source,/data-h3="labelsButton" aria-pressed="false"/);assert.match(source,/focused===room.id\|\|selected/);assert.match(source,/正在执行，等待设备回读/);});

test('entering a room opens common controls without an extra expand step or issuing device actions',()=>{
 const part=source.slice(source.indexOf('  enterRoom(id,point) {'),source.indexOf('  select(selection) {',source.indexOf('  enterRoom(id,point) {')));
 const enter=vm.runInNewContext('({'+part+'}).enterRoom');let opened=0,focused=0;
 const app={active:true,layout:{rooms:[room()]},scene:{focusRoom(){focused++;return true;}},select(s){this.selected=s;return true;},clearRoomNavigationError(){},viewButtons(){},renderLabels(){},inspectorToggle:{restore(){opened++;},fold(){throw Error('extra collapse step')}}};
 assert.equal(enter.call(app,'r'),true);assert.equal(opened,1);assert.equal(focused,1);assert.equal(app.selected.id,'r');
});
