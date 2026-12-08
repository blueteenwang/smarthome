const test=require('node:test'),assert=require('node:assert/strict');
const {SpaceRegistry}=require('../lib/spatial-intelligence');
const rooms=[{id:'canonical-living',name:'Synthetic living'},{id:'canonical-study',name:'Synthetic study'}];
const areas=[{area_id:'home-a-living',name:'Synthetic living'},{area_id:'home-b-living',name:'Synthetic living'},{area_id:'home-a-window',name:'Synthetic window'}];
function sync(registry,{areaList=areas,entities}={}){registry.syncHaRegistry({areas:areaList,devices:[{id:'device-a',area_id:'home-a-living'}],entities:entities||[{entity_id:'light.a',device_id:'device-a'},{entity_id:'light.b',area_id:'home-b-living'},{entity_id:'light.window',area_id:'home-a-window'},{entity_id:'light.override',area_id:'home-a-living'}]});return registry}
function managed(extra={}){return sync(new SpaceRegistry({rooms,managedAreas:true,areaBindings:{'home-a-living':'canonical-living','home-a-window':'canonical-living'},...extra}))}
test('canonical space aggregates multiple selected areas while another residence with the same name stays out',()=>{
 const registry=managed();assert.equal(registry.allRooms().length,2);assert.equal(registry.resolve({entity_id:'light.a'}).registryId,'canonical-living');assert.equal(registry.resolve({entity_id:'light.window'}).registryId,'canonical-living');assert.equal(registry.resolve({entity_id:'light.b',attributes:{friendly_name:'Synthetic living lamp'}}),null);
 assert.equal(registry.resolveSpace('home-a-living').id,'canonical-living');assert.equal(registry.resolveSpace('home-b-living'),null);assert.equal(registry.resolveSpace('Synthetic living'),null,'an ambiguous cross-residence source name cannot authorize a guess');
 assert.deepEqual(registry.resolve({entity_id:'light.a'}).sourceArea,{id:'home-a-living',name:'Synthetic living',available:true});assert.equal(registry.snapshot().rooms[0].sources.length,2);assert.equal(registry.snapshot().availableAreas.length,1);
});
test('explicit entity bindings win and explicit area attributes cannot fall through into name inference',()=>{
 const registry=managed({bindings:{'light.override':'canonical-study'}});assert.equal(registry.resolve({entity_id:'light.override'}).registryId,'canonical-study');
 assert.equal(registry.resolve({entity_id:'sensor.explicit',attributes:{area_id:'home-a-window'}}).registryId,'canonical-living');
 assert.equal(registry.resolve({entity_id:'sensor.foreign',attributes:{area_id:'home-b-living',friendly_name:'Synthetic living'}}),null);
 assert.equal(registry.resolve({entity_id:'sensor.ambiguous',attributes:{area_name:'Synthetic living'}}),null);
 const inferred=registry.resolve({entity_id:'sensor.guessed',attributes:{friendly_name:'Synthetic study brightness'}});assert.equal(inferred.provenance,'name-inference');assert.equal(inferred.sourceArea,undefined);
});
test('preparing source changes is pure, refuses takeover and only applies a persisted configuration explicitly',()=>{
 const registry=managed(),before=registry.snapshot();
 assert.throws(()=>registry.prepareAreaBindings({spaceId:'canonical-study',areaIds:['home-a-living']}),error=>error.status===409);
 assert.throws(()=>registry.prepareAreaBindings({spaceId:'canonical-study',areaIds:['unknown-source']}),error=>error.status===400);
 const prepared=registry.prepareAreaBindings({spaceId:'canonical-living',areaIds:['home-a-window']});assert.deepEqual(registry.snapshot(),before);assert.deepEqual(prepared.areaBindings,{'home-a-window':'canonical-living'});
 registry.applySources(prepared);assert.equal(registry.resolve({entity_id:'light.a'}),null);assert.equal(registry.resolve({entity_id:'light.window'}).registryId,'canonical-living');
 registry.applySources({rooms:before.rooms,areaBindings:before.areaBindings,managedAreas:before.managedAreas});assert.equal(registry.resolve({entity_id:'light.a'}).registryId,'canonical-living');
 prepared.rooms[0].name='Synthetic caller mutation';assert.notEqual(registry.rooms[0].name,'Synthetic caller mutation');
});
test('a disappeared mapped area remains evidence but cannot assign entities or become a newly selected area',()=>{
 const registry=managed();sync(registry,{areaList:areas.filter(area=>area.area_id!=='home-a-living')});
 const stored=registry.snapshot().sourceAreas.find(area=>area.id==='home-a-living');assert.equal(stored.available,false);assert.equal(stored.name,'Synthetic living');assert.equal(stored.spaceId,'canonical-living');assert.equal(registry.resolve({entity_id:'light.a'}),null);assert.equal(registry.resolveSpace('home-a-living').sourceArea.available,false);
 assert.ok(registry.prepareAreaBindings({spaceId:'canonical-living',areaIds:['home-a-living','home-a-window']}));assert.throws(()=>registry.prepareAreaBindings({spaceId:'canonical-study',areaIds:['never-seen']}));
 const restarted=sync(new SpaceRegistry({rooms,managedAreas:true,areaBindings:{'home-a-living':'canonical-living'}}),{areaList:[]});assert.equal(restarted.snapshot().sourceAreas[0].name,null);assert.equal(restarted.resolve({entity_id:'light.a'}),null);
});
test('legacy mode keeps automatic HA rooms, while switching can promote selected and previously explicit targets',()=>{
 const registry=sync(new SpaceRegistry({rooms:[],bindings:{'light.manual':'home-a-window'}}));assert.equal(registry.allRooms().length,3);
 const selected=registry.prepareAreaBindings({spaceId:'home-a-living',areaIds:['home-a-living']});assert.equal(registry.allRooms().length,3,'prepare never changes runtime mode');registry.applySources(selected);
 const prepared=registry.prepareFamilyScope({managedAreas:true});assert.equal(registry.managedAreas,false);assert.deepEqual(prepared.rooms.map(room=>room.id).sort(),['home-a-living','home-a-window']);registry.applySources(prepared);assert.equal(registry.allRooms().length,2);assert.equal(registry.resolve({entity_id:'light.b'}),null);assert.equal(registry.resolve({entity_id:'light.manual'}).provenance,'user-binding');assert.equal(registry.resolve({entity_id:'light.manual'}).registryId,'home-a-window');
});
test('bad source storage and an unsynchronized directory fail closed without partially applying data',()=>{
 for(const config of [{rooms,managedAreas:'true'},{rooms,areaBindings:[]},{rooms,areaBindings:{'home-a-living':'missing-room'}},{rooms:[rooms[0],rooms[0]]}])assert.throws(()=>new SpaceRegistry(config),error=>error.status===503);
 const registry=new SpaceRegistry({rooms});assert.throws(()=>registry.prepareAreaBindings({spaceId:'canonical-living',areaIds:[]}),error=>error.status===503);sync(registry);const before=registry.snapshot();assert.throws(()=>registry.applySources({rooms,areaBindings:{'home-a-living':'missing-room'},managedAreas:true}),error=>error.status===503);assert.deepEqual(registry.snapshot(),before);
 assert.throws(()=>registry.syncHaRegistry({areas:null,devices:[],entities:[]}),error=>error.status===503);assert.equal(registry.resolve({entity_id:'light.a'}),null);
});
test('an HA area id colliding with a canonical id is not an implicit source grant',()=>{
 const registry=sync(new SpaceRegistry({rooms:[{id:'home-b-living',name:'Synthetic manual'}],managedAreas:true}));
 assert.equal(registry.resolve({entity_id:'light.b'}),null);assert.equal(registry.resolveSpace('home-b-living'),null);
});
test('apply rejects new unknown source keys and does not accept a caller-mutated prepared object',()=>{
 const registry=managed(),before=registry.snapshot(),prepared=registry.prepareAreaBindings({spaceId:'canonical-living',areaIds:['home-a-living']});prepared.areaBindings['unknown-source']='canonical-living';
 assert.throws(()=>registry.applySources(prepared),error=>error.status===400);assert.deepEqual(registry.snapshot(),before);
});
test('removal and rollback retain explicit source evidence without silently enabling managed scope',()=>{
 const registry=managed(),before={rooms:registry.rooms,areaBindings:registry.areaBindings,managedAreas:registry.managedAreas};
 const removed=registry.prepareAreaBindings({spaceId:'canonical-living',areaIds:[]});registry.applySources(removed);assert.equal(registry.resolve({entity_id:'light.a'}),null);assert.equal(registry.resolve({entity_id:'light.window'}),null);assert.equal(registry.managedAreas,true);
 registry.applySources(before);assert.equal(registry.resolve({entity_id:'light.a'}).registryId,'canonical-living');assert.equal(registry.resolve({entity_id:'light.b'}),null);
});
test('unique local names and selected HA names resolve canonically without elevating inferred evidence',()=>{
 const registry=managed();assert.equal(registry.resolveSpace('canonical-study').id,'canonical-study');assert.equal(registry.resolveSpace('Synthetic study').id,'canonical-study');assert.equal(registry.resolveSpace('Synthetic window').id,'canonical-living');assert.equal(registry.resolveSpace('Synthetic window').sourceArea.id,'home-a-window');
 const observed=registry.resolve({entity_id:'sensor.attribute_area',attributes:{area_name:'Synthetic window'}});assert.equal(observed.registryId,'canonical-living');assert.equal(observed.provenance,'ha-area');assert.equal(observed.sourceArea.id,'home-a-window');
 const snapshot=registry.snapshot();snapshot.rooms[0].sources[0].name='Caller mutation';snapshot.areaBindings['home-b-living']='canonical-living';assert.equal(registry.resolve({entity_id:'light.b'}),null);assert.notEqual(registry.snapshot().rooms[0].sources[0].name,'Caller mutation');
});
test('apply independently refuses takeover of a known source from a caller-mutated prepared draft',()=>{
 const registry=managed(),before=registry.snapshot(),prepared=registry.prepareAreaBindings({spaceId:'canonical-study',areaIds:['home-b-living']});prepared.areaBindings['home-a-living']='canonical-study';
 assert.throws(()=>registry.applySources(prepared),error=>error.status===409);assert.deepEqual(registry.snapshot(),before);
});
test('failed synchronization preserves historical explicit-source evidence only to block name fallback',()=>{
 const registry=managed();assert.equal(registry.resolve({entity_id:'light.a'}).provenance,'ha-registry');
 assert.throws(()=>registry.syncHaRegistry({areas:null,devices:[],entities:[]}),error=>error.status===503);
 assert.equal(registry.resolve({entity_id:'light.a',attributes:{friendly_name:'Synthetic study lamp'}}),null);
 assert.equal(registry.resolve({entity_id:'light.a',attributes:{area_id:'home-a-living',friendly_name:'Synthetic living lamp'}}),null);
 const inferred=registry.resolve({entity_id:'sensor.never_registered',attributes:{friendly_name:'Synthetic study brightness'}});assert.equal(inferred.provenance,'name-inference');assert.equal(inferred.sourceArea,undefined);
 registry.bind('light.a','canonical-study');assert.equal(registry.resolve({entity_id:'light.a'}).provenance,'user-binding');
});
test('a source disappearing from a successful registry replacement cannot turn into a name-based new assignment',()=>{
 const registry=managed();sync(registry,{entities:[]});assert.equal(registry.resolve({entity_id:'light.a',attributes:{friendly_name:'Synthetic study lamp'}}),null);
 sync(registry,{entities:[{entity_id:'light.a',area_id:'home-a-window'}]});assert.equal(registry.resolve({entity_id:'light.a'}).provenance,'ha-registry');assert.equal(registry.resolve({entity_id:'light.a'}).sourceArea.id,'home-a-window');
});

test('family scope promotion preserves explicit entity and environment targets without selecting their HA areas',()=>{
 const registry=sync(new SpaceRegistry({rooms:[],bindings:{'sensor.explicit':'home-a-window'},environmentSources:{'home-a-window':{temperature:'sensor.explicit'}}})),before=registry.snapshot();
 const prepared=registry.prepareFamilyScope({managedAreas:true});assert.deepEqual(registry.snapshot(),before);assert.deepEqual(prepared.areaBindings,{});assert.deepEqual(prepared.rooms,[{id:'home-a-window',name:'Synthetic window'}]);
 registry.applySources(prepared);assert.equal(registry.resolve({entity_id:'sensor.explicit'}).provenance,'user-binding');assert.equal(registry.resolve({entity_id:'sensor.explicit'}).registryId,'home-a-window');assert.equal(registry.environmentSource('home-a-window','temperature'),'sensor.explicit');assert.equal(registry.environmentSource('Synthetic window','temperature'),'sensor.explicit');assert.equal(registry.resolve({entity_id:'light.window'}),null,'promotion preserves explicit targets, not all HA devices in that area');
 const legacy=registry.prepareFamilyScope({managedAreas:false});assert.equal(legacy.managedAreas,false);assert.deepEqual(legacy.rooms,prepared.rooms);assert.deepEqual(legacy.areaBindings,{});assert.equal(registry.managedAreas,true);
});
test('family scope rejects ambiguous old explicit targets and unavailable changes without mutation',()=>{
 const registry=sync(new SpaceRegistry({rooms:[],bindings:{'light.manual':'Synthetic living'}})),before=registry.snapshot();assert.throws(()=>registry.prepareFamilyScope({managedAreas:true}),error=>error.status===503);assert.deepEqual(registry.snapshot(),before);
 const unavailable=new SpaceRegistry({rooms});assert.throws(()=>unavailable.prepareFamilyScope({managedAreas:true}),error=>error.status===503);assert.throws(()=>unavailable.prepareFamilyScope({managedAreas:1}),error=>error.status===400);assert.equal(unavailable.prepareFamilyScope({managedAreas:false}).managedAreas,false);
});
