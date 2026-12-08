const test=require('node:test'),assert=require('node:assert/strict');
const {buildFamilyWorld,recordReview,applyDeviceEvent}=require('../lib/family-world-model');
const now=Date.parse('2026-01-01T00:01:00Z');
function fixture(prefix){return {now,layout:{rooms:[{id:prefix+'-a',name:prefix+' room',spaceId:prefix+'-ha',points:[{x:0,z:0},{x:4,z:0},{x:4,z:4}]}],devices:[]},catalog:{updatedAt:now,devices:[{entity_id:'light.'+prefix,state:'off',last_updated:'2025-12-01T00:00:00Z',attributes:{friendly_name:'Fixture light',token:'must-not-copy'},space:{registryId:prefix+'-ha',provenance:'ha-registry'}}]},sources:[{id:prefix+'-photo',kind:'photo'}],observations:[{id:prefix+'-sofa',roomId:prefix+'-a',kind:'sofa',name:'Fixture sofa',pose:{x:1,z:1},sourceIds:[prefix+'-photo']} ]};}
test('one pipeline handles different households without name-specific configuration',()=>{
 for(const prefix of ['alpha','beta']){const world=buildFamilyWorld(fixture(prefix));assert.equal(world.devices[0].roomId,prefix+'-a');assert.equal(world.devices[0].membership,'device-registry');assert.equal(world.items[0].certainty,'estimated');assert.equal(world.devices[0].freshness,'fresh','last_changed age is not observation age');assert.ok(!JSON.stringify(world).includes('must-not-copy'));}
});
test('missing layout and camera evidence remain unknown rather than fabricated',()=>{
 const world=buildFamilyWorld({catalog:{devices:[{entity_id:'fan.fixture',state:'unavailable',attributes:{friendly_name:'Room A fan'}}]},now});assert.equal(world.rooms.length,0);assert.equal(world.devices[0].roomId,null);assert.equal(world.devices[0].available,false);assert.equal(world.devices[0].freshness,'stale');assert.equal(world.pending[0].canReview,false);
});
test('layout and registry disagreement produces a conflict without reassignment',()=>{
 const input=fixture('alpha');input.layout.rooms.push({id:'other',name:'Other'});input.layout.devices.push({entityId:'light.alpha',roomId:'other',x:1,z:1});const world=buildFamilyWorld(input);assert.equal(world.devices[0].roomId,null);assert.equal(world.devices[0].membership,'conflict');
});
test('review survives unchanged observations, invalidates changed evidence, and supports undo',()=>{
 const input=fixture('alpha'),world=buildFamilyWorld(input);const reviews=recordReview(world,[],{ids:['alpha-sofa'],generatedAt:world.generatedAt},now);const confirmed=buildFamilyWorld({...input,reviews});assert.equal(confirmed.items[0].review,'reviewed');assert.equal(confirmed.items[0].certainty,'estimated','review is not a measurement');input.observations[0].pose.x=2;assert.equal(buildFamilyWorld({...input,reviews}).items[0].review,'pending');assert.throws(()=>recordReview(world,[],{ids:['alpha-sofa'],generatedAt:'old'}),{status:409});assert.equal(recordReview(confirmed,reviews,{ids:['alpha-sofa'],decision:'undo',generatedAt:confirmed.generatedAt}).length,0);
});
test('late device events cannot overwrite newer state and never assert physical success',()=>{
 const world=buildFamilyWorld(fixture('alpha'));const fresh=applyDeviceEvent(world,{entity_id:'light.alpha',state:'on',last_updated:'2026-01-01T00:01:01Z'},now+1000);const stale=applyDeviceEvent(fresh,{entity_id:'light.alpha',state:'off',last_updated:'2025-01-01T00:00:00Z'},now+2000);assert.equal(stale.devices[0].state,'on');assert.equal(stale.devices[0].stateEvidence,'integration-report');assert.equal(world.devices[0].state,'off');
});


test('invalid observed positions cannot be reviewed into accepted facts',()=>{
 const input=fixture('alpha');input.observations[0].pose.x=99;const world=buildFamilyWorld(input);assert.equal(world.pending[0].canReview,false);assert.throws(()=>recordReview(world,[],{ids:['alpha-sofa'],revision:world.revision}),{status:400});
});
test('state refreshes do not invalidate a review revision but changed observations do',()=>{
 const input=fixture('alpha'),a=buildFamilyWorld(input);const b=buildFamilyWorld({...input,now:now+1000});assert.equal(a.revision,b.revision);assert.equal(recordReview(b,[],{ids:['alpha-sofa'],revision:a.revision}).length,1);input.observations[0].pose.x=2;const c=buildFamilyWorld(input);assert.throws(()=>recordReview(c,[],{ids:['alpha-sofa'],revision:a.revision}),{status:409});
});
