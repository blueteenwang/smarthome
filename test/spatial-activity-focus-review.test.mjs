import test from 'node:test';
import assert from 'node:assert/strict';
import {HouseholdContextView,homeOccupancyLabel} from '../home3d/household-context.mjs';
import {DeviceChangeFeedback} from '../home3d/device-change-feedback.mjs';

function fixture(t) {
  const prior=globalThis.document;
  globalThis.document={hidden:false};
  t.after(()=>{globalThis.document=prior;});
  const room={id:'synthetic-room',spaceId:'synthetic-space'},calls=[];
  const view=Object.assign(Object.create(HouseholdContextView.prototype),{
    active:true,stale:false,checkedAt:Date.now(),failed:false,
    state:{rooms:[{...room}]},details:{open:true},
    app:{edit:false,dirty:false,layout:{rooms:[{...room}]},saved:{rooms:[{...room}]},
      visibleDevices:()=>[{entityId:'light.synthetic',roomId:room.id}],
      select(selection){calls.push(['select',selection]);return true;},
      locateDevice(id){calls.push(['locate',id]);return true;},
      scene:{focusDevice(){return true;},focusRoom(id,options){calls.push(['room',id,options]);return true;}},
      control(){assert.fail('navigation must never execute devices');},
      api(){assert.fail('navigation must not issue API or model requests');}},
  });
  return {view,calls,room,event:{roomId:room.id,entityId:'light.synthetic'},document:globalThis.document};
}

test('activity focus selects a placed device and moves the camera without executing it',t=>{
  const f=fixture(t);
  assert.equal(f.view.focusActivity(f.event),true);
  assert.deepEqual(f.calls,[['select',{type:'device',id:'light.synthetic'}],['locate','light.synthetic']]);
  assert.equal(f.view.details.open,false);
});

test('room activity navigates without requiring an entity or inventing an identity',t=>{
  const f=fixture(t);
  assert.equal(f.view.focusActivity({roomId:f.room.id}),true);
  assert.deepEqual(f.calls,[['select',{type:'room',id:f.room.id}],['room',f.room.id,{select:false}]]);
});

test('stale clocks, failed reads and suspended views reject focus before selection',t=>{
  for(const mode of ['expired','future','failed','offline','hidden','inactive','edit','dirty','stale']){
    const f=fixture(t);
    if(mode==='expired')f.view.checkedAt=Date.now()-60001;
    if(mode==='future')f.view.checkedAt=Date.now()+60000;
    if(mode==='failed')f.view.failed=true;
    if(mode==='offline')f.view.state.connection={state:'offline'};
    if(mode==='hidden')f.document.hidden=true;
    if(mode==='inactive')f.view.active=false;
    if(mode==='edit'||mode==='dirty')f.view.app[mode]=true;
    if(mode==='stale')f.view.stale=true;
    assert.equal(f.view.activityTarget(f.event),null,mode);
    assert.equal(f.view.focusActivity(f.event),false,mode);
    assert.deepEqual(f.calls,[],mode);
  }
});

test('removed, reassigned and unobserved rooms cannot navigate to an obsolete activity target',t=>{
  for(const mode of ['saved-association','observed-association','missing-saved','missing-observed','missing-room','missing-device','moved-device']){
    const f=fixture(t);
    if(mode==='saved-association')f.view.app.saved.rooms[0].spaceId='synthetic-other';
    if(mode==='observed-association')f.view.state.rooms[0].spaceId='synthetic-other';
    if(mode==='missing-saved')f.view.app.saved.rooms=[];
    if(mode==='missing-observed')f.view.state.rooms=[];
    if(mode==='missing-room')f.view.app.layout.rooms=[];
    if(mode==='missing-device')f.view.app.visibleDevices=()=>[];
    if(mode==='moved-device')f.view.app.visibleDevices=()=>[{entityId:'light.synthetic',roomId:'synthetic-other'}];
    assert.equal(f.view.activityTarget(f.event),null,mode);
    assert.equal(f.view.focusActivity(f.event),false,mode);
    assert.deepEqual(f.calls,[],mode);
  }
});

test('blocked selection preserves details and never starts camera navigation',t=>{
  const f=fixture(t);f.view.app.select=()=>false;
  assert.equal(f.view.focusActivity(f.event),false);
  assert.deepEqual(f.calls,[]);assert.equal(f.view.details.open,true);
});

test('a resumed view establishes a new device baseline rather than replaying absence-time changes',()=>{
  const now=100000,tracker=new DeviceChangeFeedback();
  const snapshot=state=>({sourceRevision:'synthetic-source',devices:[{entity_id:'light.synthetic',state,available:true,stateObservation:{status:'fresh',confirmedAt:now}}]});
  tracker.update(snapshot('off'),{now});
  tracker.update(snapshot('off'),{now:now+100,active:false});
  assert.equal(tracker.update(snapshot('on'),{now:now+200,active:true}).size,0);
  assert.equal(tracker.update(snapshot('off'),{now:now+2200,active:true}).size,1);
});

test('explicit sensor expiry and stale conflicting rooms never inflate the household summary',()=>{
  const now=100000,rooms=[{id:'synthetic-a',spaceId:'synthetic-space-a'},{id:'synthetic-b',spaceId:'synthetic-space-b'}];
  const evidence=rooms.map((room,index)=>({...room,occupancy:{value:'occupied',confidence:1,freshness:'fresh',observedAt:now-1000,expiresAt:index?now+1000:now-1,phase:index?'conflict':'presence-active'}}));
  assert.equal(homeOccupancyLabel({rooms},{rooms},{rooms:evidence},{now}),'空间 · 感应结果不一致');
  assert.equal(homeOccupancyLabel({rooms},{rooms},{rooms:evidence},{now:now+1001}),'');
});


test('a visible activity has no navigation affordance when its view capability is missing',t=>{
  const f=fixture(t);
  delete f.view.app.scene.focusDevice;
  assert.equal(f.view.activityTarget(f.event),null);
  assert.equal(f.view.focusActivity(f.event),false);
  delete f.view.app.scene.focusRoom;
  assert.equal(f.view.activityTarget({roomId:f.room.id}),null);
  assert.deepEqual(f.calls,[]);
});
