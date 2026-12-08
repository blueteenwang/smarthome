const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {SpaceRegistry}=require('../lib/spatial-intelligence');
const {writeJsonAtomic}=require('../lib/atomic-json');
const {createSpaceRegistryConfig}=require('../lib/services/space-registry-config');
const rooms=[{id:'canonical-living',name:'Synthetic living'},{id:'canonical-study',name:'Synthetic study'}];
const directory={areas:[{area_id:'source-main',name:'Synthetic main source'},{area_id:'source-window',name:'Synthetic window source'},{area_id:'source-other',name:'Synthetic other source'}],devices:[],entities:[{entity_id:'light.synthetic',area_id:'source-main'},...['temp','humidity','illuminance'].map(kind=>({entity_id:'sensor.synthetic_'+kind,area_id:'source-main'})),{entity_id:'sensor.synthetic_other',area_id:'source-window'}]};
function fixture(t,options={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-space-writer-')),configPath=path.join(dir,'config.json');t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const config={rooms:structuredClone(options.rooms||rooms),spaceRegistry:{bindings:{},environmentSources:{},...(options.settings||{})},unrelated:{value:'synthetic-keep'},homeAssistant:{url:'https://synthetic.invalid',token:'synthetic-private'}};
 writeJsonAtomic(configPath,config);
 const registry=new SpaceRegistry({rooms:config.rooms,...config.spaceRegistry});registry.syncHaRegistry(structuredClone(directory));
 const writes=[],revocations=[],changes=[];
 const devices={'light.synthetic':{entityId:'light.synthetic',attributes:{}},'sensor.synthetic_temp':{entityId:'sensor.synthetic_temp',attributes:{device_class:'temperature',unit_of_measurement:'°C'}},'sensor.synthetic_humidity':{entity_id:'sensor.synthetic_humidity',attributes:{device_class:'humidity',unit_of_measurement:'%'}},'sensor.synthetic_illuminance':{entityId:'sensor.synthetic_illuminance',attributes:{device_class:'illuminance',unit_of_measurement:'lx'}},'sensor.synthetic_other':{entityId:'sensor.synthetic_other',attributes:{device_class:'temperature'}},'sensor.synthetic_inferred':{entityId:'sensor.synthetic_inferred',attributes:{device_class:'temperature',friendly_name:'Synthetic living thermometer'}}};
 const args={config,configPath,registry,readDevice:id=>options.readDevice?options.readDevice(id):devices[id],write:(file,value)=>{writes.push(structuredClone(value));return options.write?options.write(file,value):writeJsonAtomic(file,value)},invalidateGrants:value=>{revocations.push(value);return options.invalidate?options.invalidate(value):undefined},onChanged:value=>{changes.push(value);return options.onChanged?.(value)}};
 const service=createSpaceRegistryConfig(args);
 const input=extra=>({spaceId:'canonical-living',areaIds:['source-main','source-window'],revision:config.spaceRegistry.revision??0,...extra});
 return {service,config,registry,configPath,devices,writes,revocations,changes,input,args,disk:()=>JSON.parse(fs.readFileSync(configPath,'utf8'))};
}
test('preview is pure and cancellation performs no revocation or writes',t=>{
 const f=fixture(t),before=f.disk(),runtime=f.registry.snapshot();const result=f.service.preview(f.input());assert.equal(result.revision,0);assert.match(result.previewToken,/^[a-f0-9]{64}$/);assert.equal(result.proposal.spaceId,'canonical-living');assert.equal(result.proposal.requiresReauthorization,true);
 for(const value of ['canonical-living','source-main','source-window'])assert.ok(result.affectedSpaceIds.includes(value));
 for(const name of ['Synthetic living','Synthetic main source','Synthetic window source'])assert.ok(result.affectedSpaceNames.includes(name));
 assert.deepEqual(f.disk(),before);assert.deepEqual(f.config,before);assert.deepEqual(f.registry.snapshot(),runtime);assert.equal(f.writes.length,0);assert.equal(f.revocations.length,0);assert.equal(f.changes.length,0);
 assert.equal(JSON.stringify(result).includes('synthetic-private'),false);assert.equal(JSON.stringify(f.service.view()).includes('synthetic.invalid'),false);
});
test('save revokes first, preserves fresh unrelated disk fields and atomically installs the validated projection',t=>{
 let f;const order=[];f=fixture(t,{invalidate:()=>{order.push('revoke');assert.equal(f.config.spaceRegistry.revision,undefined)},write:(file,value)=>{order.push('write');assert.equal(f.registry.managedAreas,false);writeJsonAtomic(file,value)},onChanged:()=>{order.push('change');assert.equal(f.registry.managedAreas,false)}});
 const input=f.input(),preview=f.service.preview(input);const newer=f.disk();newer.unrelated.value='synthetic-updated-on-disk';writeJsonAtomic(f.configPath,newer);
 const result=f.service.save({...input,previewToken:preview.previewToken});assert.deepEqual(order,['revoke','write','change']);assert.equal(result.saved,true);assert.equal(result.revision,1);assert.equal(result.reauthorizationRequired,true);assert.equal(f.disk().unrelated.value,'synthetic-updated-on-disk');assert.equal(f.config.unrelated.value,'synthetic-updated-on-disk');assert.equal(f.registry.resolve({entity_id:'light.synthetic'}).registryId,'canonical-living');assert.deepEqual(f.config,f.disk());
});
test('stale revisions, missing or forged previews fail before revocation and leave state untouched',t=>{
 const f=fixture(t),input=f.input(),preview=f.service.preview(input);
 for(const revision of [undefined,null,'0',-.1])assert.throws(()=>f.service.preview({...input,revision}),error=>error.status===400);
 assert.throws(()=>f.service.preview({...input,revision:1}),error=>error.status===409);
 assert.throws(()=>f.service.save(input),error=>error.status===400);
 assert.throws(()=>f.service.save({...input,previewToken:'0'.repeat(64)}),error=>error.status===409);
 const result=f.service.save({...input,previewToken:preview.previewToken});assert.equal(result.revision,1);assert.throws(()=>f.service.save({...input,previewToken:preview.previewToken}),error=>error.status===409);assert.equal(f.revocations.length,1);assert.equal(f.writes.length,1);
});
test('a changed HA directory or entity attribution invalidates an otherwise unchanged preview',t=>{
 const f=fixture(t),input=f.input(),preview=f.service.preview(input),changed=structuredClone(directory);changed.entities[0].area_id='source-other';f.registry.syncHaRegistry(changed);
 assert.throws(()=>f.service.save({...input,previewToken:preview.previewToken}),error=>error.status===409);assert.equal(f.revocations.length,0);assert.equal(f.writes.length,0);
});
test('revocation failure prevents persistence and mutation, with an accurate review-required error',t=>{
 const f=fixture(t,{invalidate:()=>{throw Error('Synthetic private revocation detail')}}),input=f.input(),preview=f.service.preview(input),before=f.disk(),runtime=f.registry.snapshot();
 assert.throws(()=>f.service.save({...input,previewToken:preview.previewToken}),error=>error.status===503&&error.reauthorizationRequired===true&&error.grantsInvalidated===false&&!error.message.includes('Synthetic private'));
 assert.deepEqual(f.disk(),before);assert.deepEqual(f.config,before);assert.deepEqual(f.registry.snapshot(),runtime);assert.equal(f.writes.length,0);
});
test('disk failure after revocation preserves memory and runtime and never restores permission',t=>{
 const f=fixture(t,{write:()=>{throw Object.assign(Error('Synthetic private disk path'),{code:'EIO'})}}),input=f.input(),preview=f.service.preview(input),before=f.disk(),runtime=f.registry.snapshot();
 assert.throws(()=>f.service.save({...input,previewToken:preview.previewToken}),error=>error.status===503&&error.grantsInvalidated===true&&error.reauthorizationRequired===true&&!error.message.includes('Synthetic private'));
 assert.deepEqual(f.disk(),before);assert.deepEqual(f.config,before);assert.deepEqual(f.registry.snapshot(),runtime);assert.equal(f.changes.length,0);
});
test('same-process independent writers obey disk CAS and cannot commit a second stale revision',t=>{
 const f=fixture(t),otherConfig=structuredClone(f.config),otherRegistry=new SpaceRegistry({rooms:otherConfig.rooms,...otherConfig.spaceRegistry});otherRegistry.syncHaRegistry(structuredClone(directory));let otherRevocations=0;
 const other=createSpaceRegistryConfig({...f.args,config:otherConfig,registry:otherRegistry,invalidateGrants:()=>otherRevocations++});const input=f.input(),one=f.service.preview(input),two=other.preview(input);
 f.service.save({...input,previewToken:one.previewToken});assert.throws(()=>other.save({...input,previewToken:two.previewToken}),error=>error.status===409);assert.equal(otherRevocations,0);assert.equal(otherConfig.spaceRegistry.revision,undefined);assert.equal(otherRegistry.managedAreas,false);
});
test('callbacks cannot re-enter save or change the directory between revocation and persistence',t=>{
 let f;f=fixture(t,{invalidate:()=>{assert.throws(()=>f.service.save({...f.input(),previewToken:'0'.repeat(64)}),error=>error.status===409);const changed=structuredClone(directory);changed.areas[0].name='Synthetic renamed source';f.registry.syncHaRegistry(changed)}});
 const input=f.input(),preview=f.service.preview(input);assert.throws(()=>f.service.save({...input,previewToken:preview.previewToken}),error=>error.status===409&&error.grantsInvalidated&&error.reauthorizationRequired);assert.equal(f.writes.length,0);assert.equal(f.config.spaceRegistry.revision,undefined);
});
test('rollback is a new current-revision change and does not restore a previous authorization',t=>{
 let authorized=true;const f=fixture(t,{settings:{managedAreas:true},invalidate:()=>{authorized=false}});let input=f.input(),preview=f.service.preview(input);f.service.save({...input,previewToken:preview.previewToken});assert.equal(authorized,false);
 input=f.input({areaIds:[]});preview=f.service.preview(input);const result=f.service.save({...input,previewToken:preview.previewToken});assert.equal(result.revision,2);assert.deepEqual(f.config.spaceRegistry.areaBindings,{});assert.equal(f.registry.resolve({entity_id:'light.synthetic'}),null);assert.equal(authorized,false);assert.equal(f.revocations.length,2);
});
test('postcommit notification failure reports saved state instead of a fictitious persistence rollback',t=>{
 const f=fixture(t,{onChanged:()=>{throw Error('Synthetic projection error')}}),input=f.input(),preview=f.service.preview(input),result=f.service.save({...input,previewToken:preview.previewToken});assert.equal(result.saved,true);assert.equal(result.projectionRefreshFailed,true);assert.equal(result.revision,1);assert.equal(f.disk().spaceRegistry.revision,1);assert.equal(f.registry.managedAreas,false);
});
test('invalid revisions, unavailable revocation and core conflicts fail closed before writes',t=>{
 const f=fixture(t);for(const revision of [null,-1,'0',1.5])assert.throws(()=>createSpaceRegistryConfig({...f.args,config:{...f.config,spaceRegistry:{...f.config.spaceRegistry,revision}}}),error=>error.status===503);
 const noRevoke=createSpaceRegistryConfig({...f.args,invalidateGrants:undefined}),input=f.input(),preview=noRevoke.preview(input);assert.throws(()=>noRevoke.save({...input,previewToken:preview.previewToken}),error=>error.status===503);assert.equal(f.writes.length,0);
 const owned=fixture(t,{settings:{managedAreas:true,areaBindings:{'source-main':'canonical-study'}}});assert.throws(()=>owned.service.preview(owned.input()),error=>error.status===409);assert.equal(owned.writes.length,0);assert.equal(owned.revocations.length,0);
});
test('a corrupt disk config fails before revocation without exposing its private parse contents',t=>{
 const f=fixture(t);fs.writeFileSync(f.configPath,'{"synthetic-private-secret":broken');assert.throws(()=>f.service.view(),error=>error.status===503&&!error.message.includes('synthetic-private'));assert.equal(f.revocations.length,0);assert.equal(f.writes.length,0);
});
test('core application is preflighted on detached candidates and never first invoked after the write',t=>{
 const f=fixture(t),parent=Object.getPrototypeOf(f.registry);let applications=0;
 Object.setPrototypeOf(f.registry,{__proto__:parent,applySources(value){assert.notEqual(this,f.registry);assert.equal(f.writes.length,0);applications++;return parent.applySources.call(this,value)}});
 const input=f.input(),preview=f.service.preview(input),result=f.service.save({...input,previewToken:preview.previewToken});assert.equal(result.saved,true);assert.equal(applications,3);assert.equal(f.writes.length,1);
});
test('a candidate rejected by core application cannot reach revocation or persistence',t=>{
 const f=fixture(t),parent=Object.getPrototypeOf(f.registry),before=f.disk();Object.setPrototypeOf(f.registry,{__proto__:parent,applySources(){throw Object.assign(Error('Synthetic candidate conflict'),{status:409})}});
 assert.throws(()=>f.service.preview(f.input()),error=>error.status===409);assert.deepEqual(f.config,before);assert.deepEqual(f.disk(),before);assert.equal(f.registry.managedAreas,false);assert.equal(f.revocations.length,0);assert.equal(f.writes.length,0);
});
test('a fully equivalent source save is a validated no-op without revocation, writes, revision or notification',t=>{
 const f=fixture(t,{settings:{managedAreas:true,revision:4,areaBindings:{'source-main':'canonical-living','source-window':'canonical-living'}}}),before=f.disk(),runtime=f.registry.snapshot(),input=f.input(),preview=f.service.preview(input);
 assert.equal(preview.proposal.noChange,true);assert.equal(preview.proposal.requiresReauthorization,false);
 const result=f.service.save({...input,previewToken:preview.previewToken});assert.equal(result.saved,true);assert.equal(result.unchanged,true);assert.equal(result.revision,4);assert.equal(result.grantsInvalidated,false);assert.equal(result.reauthorizationRequired,false);assert.equal(f.writes.length,0);assert.equal(f.revocations.length,0);assert.equal(f.changes.length,0);assert.deepEqual(f.disk(),before);assert.deepEqual(f.config,before);assert.deepEqual(f.registry.snapshot(),runtime);
});
test('no-op saves still require current revision, valid preview and unchanged HA attribution',t=>{
 const f=fixture(t,{settings:{managedAreas:true,revision:1,areaBindings:{'source-main':'canonical-living','source-window':'canonical-living'}}}),input=f.input(),preview=f.service.preview(input);
 assert.throws(()=>f.service.save({...input,previewToken:'0'.repeat(64)}),error=>error.status===409);
 assert.throws(()=>f.service.save({...input,revision:0,previewToken:preview.previewToken}),error=>error.status===409);
 const changed=structuredClone(directory);changed.entities[0].area_id='source-other';f.registry.syncHaRegistry(changed);
 assert.throws(()=>f.service.save({...input,previewToken:preview.previewToken}),error=>error.status===409);assert.equal(f.writes.length,0);assert.equal(f.revocations.length,0);assert.equal(f.changes.length,0);
});
test('no-op does not need a revocation callback and can keep the maximum valid revision',t=>{
 const f=fixture(t,{settings:{managedAreas:true,revision:Number.MAX_SAFE_INTEGER,areaBindings:{'source-main':'canonical-living','source-window':'canonical-living'}}}),service=createSpaceRegistryConfig({...f.args,invalidateGrants:undefined}),input=f.input(),preview=service.preview(input),result=service.save({...input,previewToken:preview.previewToken});assert.equal(result.unchanged,true);assert.equal(result.revision,Number.MAX_SAFE_INTEGER);assert.equal(f.writes.length,0);
});
test('legacy entity binding joins the same writer with optional revision, old/new revocation and equivalent no-op',t=>{
 const f=fixture(t);const result=f.service.bindEntity({entityId:'light.synthetic',spaceId:'canonical-study'});assert.equal(result.revision,1);assert.equal(result.binding.spaceId,'canonical-study');assert.equal(f.config.spaceRegistry.bindings['light.synthetic'],'canonical-study');assert.equal(f.registry.resolve({entity_id:'light.synthetic'}).registryId,'canonical-study');assert.equal(f.revocations.length,1);assert.ok(f.revocations[0].affectedSpaceIds.includes('source-main'));assert.ok(f.revocations[0].affectedSpaceIds.includes('canonical-study'));
 const unchanged=f.service.bindEntity({entityId:'light.synthetic',spaceId:'canonical-study',revision:undefined});assert.equal(unchanged.unchanged,true);assert.equal(unchanged.revision,1);assert.equal(f.writes.length,1);assert.equal(f.changes.length,1);assert.equal(f.revocations.length,1);
 assert.throws(()=>f.service.bindEntity({entityId:'light.synthetic',spaceId:'canonical-living',revision:0}),error=>error.status===409);assert.equal(f.revocations.length,1);
});
test('environment binding requires authoritative same-space numeric sensor capability and supports no-op',t=>{
 const f=fixture(t,{settings:{managedAreas:true,areaBindings:{'source-main':'canonical-living','source-window':'canonical-study'}}});
 for(const [metric,suffix] of [['temperature','temp'],['humidity','humidity'],['illuminance','illuminance']]){const result=f.service.bindEnvironment({entityId:'sensor.synthetic_'+suffix,spaceId:'canonical-living',metric});assert.equal(result.binding.metric,metric);assert.equal(f.config.spaceRegistry.environmentSources['canonical-living'][metric],'sensor.synthetic_'+suffix)}
 const writes=f.writes.length,unchanged=f.service.bindEnvironment({entityId:'sensor.synthetic_temp',spaceId:'canonical-living',metric:'temperature'});assert.equal(unchanged.unchanged,true);assert.equal(f.writes.length,writes);assert.equal(f.revocations.length,3);
});
test('invalid environment sources fail before revocation without changing registry discovery state',t=>{
 const f=fixture(t,{settings:{managedAreas:true,areaBindings:{'source-main':'canonical-living','source-window':'canonical-study'}}}),before=f.disk(),runtime=f.registry.snapshot();
 for(const input of [{entityId:'light.synthetic',spaceId:'canonical-living',metric:'temperature'},{entityId:'sensor.synthetic_other',spaceId:'canonical-living',metric:'temperature'},{entityId:'sensor.synthetic_temp',spaceId:'canonical-living',metric:'humidity'},{entityId:'sensor.synthetic_inferred',spaceId:'canonical-living',metric:'temperature'},{entityId:'sensor.synthetic_temp',spaceId:'canonical-living',metric:'pressure'}])assert.throws(()=>f.service.bindEnvironment(input),error=>error.status===400);
 assert.deepEqual(f.registry.snapshot(),runtime);assert.deepEqual(f.config,before);assert.equal(f.revocations.length,0);assert.equal(f.writes.length,0);
});
test('entity syntax, prototype keys, unknown devices and unavailable trusted readers cannot bypass validation',t=>{
 const f=fixture(t);for(const entityId of ['__proto__','sensor.__proto__','sensor.constructor','sensor.x/y','Sensor.Upper','light.'])assert.throws(()=>f.service.bindEntity({entityId,spaceId:'canonical-living'}),error=>error.status===400);
 assert.throws(()=>f.service.bindEntity({entityId:'light.synthetic_missing',spaceId:'canonical-living'}),error=>error.status===409);
 assert.throws(()=>f.service.bindEntity({entityId:'light.synthetic',spaceId:'__proto__'}),error=>error.status===400);
 assert.throws(()=>f.service.bindEntity({entityId:'light.synthetic',spaceId:'canonical-living',device:{entity_id:'forged'}}),error=>error.status===400);
 const noReader=createSpaceRegistryConfig({...f.args,readDevice:undefined});assert.throws(()=>noReader.bindEnvironment({entityId:'sensor.synthetic_temp',spaceId:'canonical-living',metric:'temperature'}),error=>error.status===503);assert.equal(f.revocations.length,0);assert.equal(f.writes.length,0);
});
test('entity and environment write failures keep all three states unchanged while retaining revocation',t=>{
 for(const environment of [false,true]){
  const f=fixture(t,{settings:{managedAreas:true,areaBindings:{'source-main':'canonical-living'}},write:()=>{throw Object.assign(Error('Synthetic private IO detail'),{code:'EIO'})}}),before=f.disk(),runtime=f.registry.snapshot();
  assert.throws(()=>environment?f.service.bindEnvironment({entityId:'sensor.synthetic_temp',spaceId:'canonical-living',metric:'temperature'}):f.service.bindEntity({entityId:'light.synthetic',spaceId:'canonical-study'}),error=>error.status===503&&error.grantsInvalidated&&error.reauthorizationRequired&&!error.message.includes('Synthetic private'));
  assert.deepEqual(f.disk(),before);assert.deepEqual(f.config,before);assert.deepEqual(f.registry.snapshot(),runtime);assert.equal(f.changes.length,0);
 }
});
test('environment capability changes during revocation cannot slip through to persistence',t=>{
 let f;f=fixture(t,{settings:{managedAreas:true,areaBindings:{'source-main':'canonical-living'}},invalidate:()=>{f.devices['sensor.synthetic_temp'].attributes.device_class='humidity'}});
 assert.throws(()=>f.service.bindEnvironment({entityId:'sensor.synthetic_temp',spaceId:'canonical-living',metric:'temperature'}),error=>error.status===409&&error.grantsInvalidated&&error.reauthorizationRequired);assert.equal(f.writes.length,0);assert.deepEqual(f.config.spaceRegistry.environmentSources,{});
});
test('new empty spaces use the same version and invalidate old previews without clearing projections or grants',t=>{
 const f=fixture(t),input=f.input(),preview=f.service.preview(input),result=f.service.addSpace({name:' Synthetic new room '});assert.equal(result.saved,true);assert.equal(result.revision,1);assert.equal(result.space.name,'Synthetic new room');assert.equal(f.config.rooms.length,3);assert.equal(f.registry.rooms.length,3);assert.equal(f.revocations.length,0);assert.equal(f.changes.length,0);assert.equal(result.reauthorizationRequired,false);assert.equal(result.grantsInvalidated,false);
 assert.throws(()=>f.service.save({...input,previewToken:preview.previewToken}),error=>error.status===409);assert.equal(f.writes.length,1);assert.throws(()=>f.service.addSpace({name:'Synthetic new room'}),error=>error.status===400);
});
test('failed empty-space creation does not mutate config or registry and never revokes',t=>{
 const f=fixture(t,{write:()=>{throw Error('Synthetic private IO')}}),before=f.disk(),runtime=f.registry.snapshot();assert.throws(()=>f.service.addSpace({name:'Synthetic empty room'}),error=>error.status===503&&!error.message.includes('Synthetic private'));assert.deepEqual(f.config,before);assert.deepEqual(f.disk(),before);assert.deepEqual(f.registry.snapshot(),runtime);assert.equal(f.revocations.length,0);assert.equal(f.changes.length,0);
});
test('malformed legacy binding storage fails closed instead of losing named array properties on persistence',t=>{
 const f=fixture(t);for(const settings of [{bindings:[]},{environmentSources:[]},{environmentSources:JSON.parse('{"__proto__":{"temperature":"sensor.synthetic_temp"}}')},{bindings:JSON.parse('{"__proto__":"canonical-living"}')}]){
  const input={...f.config,spaceRegistry:{...f.config.spaceRegistry,...settings}};
  assert.throws(()=>createSpaceRegistryConfig({...f.args,config:input}),error=>error.status===503);
 }
});
test('room merges and the independent global exclusion have distinct previews',t=>{
 const f=fixture(t),input=f.input(),result=f.service.preview(input);
 assert.deepEqual(result.proposal.mergedSpaceIds,['source-main','source-window']);assert.deepEqual(result.proposal.mergedSpaceNames,['Synthetic main source','Synthetic window source']);assert.deepEqual(result.proposal.excludedAreaIds,[]);assert.deepEqual(result.proposal.removedSpaceIds,[]);
 f.service.save({...input,previewToken:result.previewToken});
 const scope=f.service.preview({operation:'familyScope',managedAreas:true,revision:1});assert.deepEqual(scope.proposal.mergedSpaceIds,[]);assert.deepEqual(scope.proposal.removedSpaceIds,['source-other']);assert.deepEqual(scope.proposal.removedSpaceNames,['Synthetic other source']);assert.deepEqual(scope.proposal.excludedAreaIds,['source-other']);assert.deepEqual(scope.proposal.excludedAreaNames,['Synthetic other source']);assert.ok(scope.affectedSpaceIds.includes('source-other'));assert.equal(scope.affectedSpaceIds.includes('canonical-living'),false);
});
test('hidden same-name legacy sources are excluded globally and affect the matching canonical fact scope',t=>{
 const f=fixture(t,{settings:{areaBindings:{'source-main':'canonical-living','source-window':'canonical-living'}}}),changed=structuredClone(directory);changed.areas[2].name='Synthetic study';f.registry.syncHaRegistry(changed);assert.equal(f.registry.allRooms().some(room=>room.id==='source-other'),false);
 const result=f.service.preview({operation:'familyScope',managedAreas:true,revision:0});assert.deepEqual(result.proposal.excludedAreaIds,['source-other']);assert.deepEqual(result.proposal.excludedAreaNames,['Synthetic study']);assert.deepEqual(result.proposal.removedSpaceIds,[]);assert.ok(result.affectedSpaceIds.includes('source-other'));assert.ok(result.affectedSpaceIds.includes('canonical-study'));assert.ok(result.affectedSpaceNames.includes('Synthetic study'));
});
test('returning to legacy scope includes unmapped areas without changing selected mappings or claiming an exit',t=>{
 const f=fixture(t,{settings:{managedAreas:true,areaBindings:{'source-main':'canonical-living','source-window':'canonical-living'}}}),result=f.service.preview({operation:'familyScope',managedAreas:false,revision:0});
 assert.deepEqual(result.proposal.removedSpaceIds,[]);assert.deepEqual(result.proposal.removedSpaceNames,[]);assert.deepEqual(result.proposal.mergedSpaceIds,[]);assert.deepEqual(result.proposal.excludedAreaIds,[]);assert.deepEqual(result.proposal.removedAreaIds,[]);assert.deepEqual(result.proposal.includedAreaIds,['source-other']);assert.equal(result.affectedSpaceIds.includes('source-main'),false);assert.ok(result.affectedSpaceIds.includes('source-other'));assert.equal(f.writes.length,0);
});

test('family scope is an independent global task and room edits cannot reverse it via old client fields',t=>{
 const f=fixture(t),before=f.disk();
 for(const operation of [undefined,'areas'])assert.throws(()=>f.service.preview(f.input({operation,managedAreas:true})),error=>error.status===409);
 for(const bad of [{spaceId:'canonical-living'},{areaIds:[]},{managedAreas:'true'}])assert.throws(()=>f.service.preview({operation:'familyScope',managedAreas:true,revision:0,...bad}),error=>error.status===400);
 assert.deepEqual(f.disk(),before);assert.equal(f.revocations.length,0);
 const input={operation:'familyScope',managedAreas:true,revision:0},preview=f.service.preview(input);
 assert.equal(preview.proposal.operation,'familyScope');assert.equal(Object.hasOwn(preview.proposal,'spaceId'),false);assert.equal(Object.hasOwn(preview.proposal,'spaceName'),false);assert.deepEqual(preview.proposal.excludedAreaIds,['source-main','source-other','source-window']);assert.equal(preview.affectedSpaceIds.includes('canonical-study'),false);
 assert.throws(()=>f.service.save({...f.input(),previewToken:preview.previewToken}),error=>error.status===409,'a global token cannot authorize an areas request');
 const saved=f.service.save({...input,previewToken:preview.previewToken});assert.equal(saved.revision,1);assert.equal(f.registry.managedAreas,true);assert.equal(f.writes.length,1);assert.equal(f.revocations.length,1);
 assert.throws(()=>f.service.preview(f.input({managedAreas:false})),error=>error.status===409);
 const areas=f.service.preview(f.input());assert.equal(areas.proposal.managedAreas,true);assert.equal(areas.proposal.operation,'areas');
});
test('global no-op remains token and directory bound while causing zero write, revoke or projection refresh',t=>{
 const f=fixture(t),input={operation:'familyScope',managedAreas:false,revision:0},preview=f.service.preview(input);
 assert.equal(preview.proposal.noChange,true);assert.equal(preview.proposal.requiresReauthorization,false);
 assert.throws(()=>f.service.save({...input,previewToken:'0'.repeat(64)}),error=>error.status===409);
 const result=f.service.save({...input,previewToken:preview.previewToken});assert.equal(result.unchanged,true);assert.equal(result.revision,0);assert.equal(result.grantsInvalidated,false);assert.equal(f.writes.length,0);assert.equal(f.revocations.length,0);assert.equal(f.changes.length,0);
 const changed=structuredClone(directory);changed.areas[0].name='Synthetic changed source';f.registry.syncHaRegistry(changed);
 assert.throws(()=>f.service.save({...input,previewToken:preview.previewToken}),error=>error.status===409);assert.equal(f.writes.length,0);
});
test('global scope CAS and write failure preserve the original scope and do not restore revoked grants',t=>{
 const f=fixture(t,{write:()=>{throw Object.assign(Error('Synthetic write failure'),{code:'EIO'})}}),input={operation:'familyScope',managedAreas:true,revision:0},preview=f.service.preview(input),before=f.disk();
 assert.throws(()=>f.service.save({...input,revision:1,previewToken:preview.previewToken}),error=>error.status===409);assert.equal(f.revocations.length,0);
 assert.throws(()=>f.service.save({...input,previewToken:preview.previewToken}),error=>error.status===503&&error.grantsInvalidated===true);assert.deepEqual(f.disk(),before);assert.deepEqual(f.config,before);assert.equal(f.registry.managedAreas,false);assert.equal(f.changes.length,0);
});
