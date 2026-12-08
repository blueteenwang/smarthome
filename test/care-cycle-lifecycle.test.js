const test = require('node:test');
const assert = require('node:assert/strict');
const {startHouseholdEvents} = require('../lib/lifecycle/household-events');
const {resolveCareEventRooms} = require('../lib/care-cycle-scope');

test('startup preserves original observation/runner order, recovers once, and releases all subscriptions', () => {
  const calls = [], listeners = [], releases = [], say = name => () => calls.push(name);
  let definitionChanged, paused;
  const stop = startHouseholdEvents({config: {perception:{enabled:false},voiceControl:{enabled:true}},
    definitions: {subscribe(fn) {definitionChanged=fn;return say('release-definitions');},invalidateLightingGrants:say('invalidate-grants')},
    runtime: {onPause(fn) {paused=fn;return say('release-pause');},observe:say('runtime-event'),start:say('runtime-start')},
    engine: {load:say('load'),refreshDefinitions:say('engine-refresh'),handleStateEvent:say('engine-event')},
    care: {refreshDefinitions:say('care-refresh'),onEvent:say('care-event'),start:say('care-start')},
    homeState: {subscribe(fn) {listeners.push(fn);const id=listeners.length;return () => releases.push(id);},invalidateModelPerception:say('invalidate-model')},
    spatial: {observe:say('spatial-event')},quality: {observe:say('quality-event')},
    careCycles: {recover:say('recover'),observe:say('cycle-event'),invalidate:say('cycle-invalidate')},
    startHaRealtime:say('ha-start'),cameraSpatial:{start:say('camera-start')},voice:{start:say('voice-start')}});
  assert.deepEqual(calls,['recover','load','invalidate-model','runtime-start','care-start','ha-start','camera-start']);
  calls.length=0;for (const fn of listeners) fn({type:'synthetic.event'},{});
  assert.deepEqual(calls,['runtime-event','engine-event','spatial-event','quality-event','care-event','cycle-event']);
  calls.length=0;definitionChanged();paused();
  assert.deepEqual(calls,['engine-refresh','care-refresh','cycle-invalidate','invalidate-grants','cycle-invalidate']);
  stop();stop();assert.deepEqual(releases,[6,5,4,3,2,1]);
});

test('care scope follows exact registry and explicit device assignment, never matching room labels', () => {
  const layout={rooms:[{id:'synthetic-room',spaceId:'synthetic-area',name:'misleading-name'}]};
  const resolve=ref=>['synthetic-area','synthetic-canonical'].includes(ref)?{id:'synthetic-area',name:'synthetic-canonical'}:null;
  assert.deepEqual(resolveCareEventRooms({spaceId:'synthetic-canonical'},layout,resolve),['synthetic-room']);
  assert.deepEqual(resolveCareEventRooms({spaceId:'misleading-name'},layout,resolve),[]);
  assert.deepEqual(resolveCareEventRooms({payload:{entityId:'light.synthetic'}},layout,resolve,{devices:{'light.synthetic':{spaceId:'synthetic-canonical'}}}),['synthetic-room']);
  assert.deepEqual(resolveCareEventRooms({spaceId:'synthetic-canonical'},{rooms:[...layout.rooms,{id:'synthetic-duplicate',spaceId:'synthetic-area'}]},resolve),[]);
  assert.deepEqual(resolveCareEventRooms({spaceId:'synthetic-canonical'},layout,()=>({id:'synthetic-area',sourceArea:{available:false}})),[]);
});
