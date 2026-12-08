const HomeOverviewState=require('../home-overview-state');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const HomeOnboarding=require('../home-onboarding');
const source=fs.readFileSync(require.resolve('../index-world.html'),'utf8');
test('overview connection failure keeps rooms/devices but clears actionable and occupancy claims',()=>{
  const state={devices:[{entity_id:'light.synthetic',state:'on',attributes:{friendly_name:'Synthetic lamp',brightness:180}}],rooms:[{id:'synthetic-room',name:'Synthetic room',occupancy:'occupied'}],catalogSpaces:[{id:'synthetic-room',occupancy:'occupied'}],homeState:{spaces:{'synthetic-room':{occupancy:{value:'occupied'}}}}},count={},renders=[];
  const script=source.slice(source.indexOf('function invalidateHomeObservations()'),source.indexOf('async function loadDevices('));const context={HomeOverviewState,state,HomeOnboarding,homeConnection:{haConfig:null,restAt:null,live:false,cameraKind:'unknown',sourceEpoch:0},$:id=>id==='#homeOnboarding'?null:count,renderRooms:()=>renders.push('rooms'),renderRoomFilters:()=>renders.push('filters'),renderDevices:()=>renders.push('devices')};vm.createContext(context);vm.runInContext(source.slice(source.indexOf('function renderHomeOnboarding(){'),source.indexOf('function toast(t)')),context);vm.runInContext(script,context);context.invalidateHomeObservations();
  assert.equal(state.devices.length,1);assert.equal(state.devices[0].attributes.friendly_name,'Synthetic lamp');assert.equal(state.devices[0].state,'unavailable');assert.equal(state.devices[0].available,false);assert.equal(state.rooms[0].name,'Synthetic room');assert.equal(state.rooms[0].occupancy,'unknown');assert.equal(state.homeState,null);assert.match(count.textContent,/待确认/);assert.deepEqual(renders,['rooms','filters','devices']);
});
test('a disconnected thermostat cannot keep reporting its old temperature on the home card',()=>{
  const script=source.slice(source.indexOf('function roomClimateTemperature('),source.indexOf('function renderRooms(')),context={};vm.createContext(context);vm.runInContext(script,context);
  const device={entity_id:'climate.synthetic',state:'unavailable',attributes:{current_temperature:23}};assert.equal(context.roomClimateTemperature([device]),null);device.state='cool';assert.equal(context.roomClimateTemperature([device]),'23°C');
});

test('stale HVAC action attributes cannot make an unavailable device appear running',()=>{
 const script=source.slice(source.indexOf('function effectiveDeviceOn('),source.indexOf('deviceOn=effectiveDeviceOn;')),context={deviceDomain:d=>d.entity_id.split('.')[0]};vm.createContext(context);vm.runInContext(script,context);
 const device={entity_id:'climate.synthetic',state:'unavailable',attributes:{hvac_action:'cooling'}};assert.equal(context.effectiveDeviceOn(device),false);device.state='unknown';assert.equal(context.effectiveDeviceOn(device),false);device.state='cool';assert.equal(context.effectiveDeviceOn(device),true);
});
