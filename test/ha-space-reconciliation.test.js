const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {SpaceRegistry}=require('../lib/spatial-intelligence');
const {createHaSpaceReconciliation}=require('../lib/services/ha-space-reconciliation');
const rooms=[{id:'canonical-a',name:'Synthetic room A'},{id:'canonical-b',name:'Synthetic room B'},{id:'manual-room',name:'Synthetic manual room'},{id:'empty-manual',name:'Synthetic empty room'}];
const directory={areas:[{area_id:'source-a',name:'Synthetic source A'},{area_id:'source-window',name:'Synthetic window'},{area_id:'source-b',name:'Synthetic source B'}],devices:[{id:'synthetic-device',area_id:'source-a',serial_number:'synthetic-forbidden-serial'}],entities:[{entity_id:'light.synthetic_a',device_id:'synthetic-device'},{entity_id:'light.synthetic_b',area_id:'source-b'},{entity_id:'light.synthetic_manual',area_id:'source-a'}]};
function fixture(t,{managed=true}={}){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-ha-reconcile-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
 let identity='synthetic-private-url|synthetic-private-token',rejectRevoke=false,rejectNotify=false,identityUnavailable=false;
 const config={rooms:structuredClone(rooms),managedAreas:managed,areaBindings:managed?{'source-a':'canonical-a','source-window':'canonical-a','source-b':'canonical-b'}:{},bindings:{'light.synthetic_manual':'manual-room'}};
 const makeRegistry=()=>new SpaceRegistry(structuredClone(config)),registry=makeRegistry(),revocations=[],notifications=[];
 const options={dataDir,registry,getSourceIdentity:()=>{if(identityUnavailable)throw Error('Synthetic secret unavailable');return identity},invalidateGrants:impact=>{revocations.push(impact);if(rejectRevoke)throw Error('Synthetic private DB failure')},onChanged:value=>{notifications.push(value);if(rejectNotify)throw Error('Synthetic private notification failure')}};
 const service=createHaSpaceReconciliation(options),file=path.join(dataDir,'ha-space-source.json');
 return {service,registry,makeRegistry,options,file,revocations,notifications,warm(){service.accept(structuredClone(directory));revocations.length=0;notifications.length=0},source:value=>identity=value,revokeFailure:value=>rejectRevoke=value,notifyFailure:value=>rejectNotify=value,identityFailure:value=>identityUnavailable=value};
}
test('baseline survives restart and reordered identical registries without blind grant revocation',t=>{
 const f=fixture(t);f.warm();const restored=f.makeRegistry(),service=createHaSpaceReconciliation({...f.options,registry:restored});service.pending();assert.equal(f.revocations.length,0);assert.equal(restored.resolve({entity_id:'light.synthetic_a'}),null);assert.equal(restored.resolve({entity_id:'light.synthetic_manual'}).registryId,'manual-room');
 const reversed=structuredClone(directory);reversed.areas.reverse();reversed.devices.reverse();reversed.entities.reverse();const result=service.accept(reversed);assert.equal(result.grantsInvalidated,false);assert.equal(result.changed,false);assert.equal(f.revocations.length,0);assert.equal(restored.resolve({entity_id:'light.synthetic_a'}).registryId,'canonical-a');
 const raw=fs.readFileSync(f.file,'utf8');for(const forbidden of ['synthetic-private-url','synthetic-private-token','synthetic-forbidden-serial'])assert.equal(raw.includes(forbidden),false);assert.equal(fs.statSync(f.file).mode&0o777,0o600);assert.equal(fs.statSync(path.dirname(f.file)).mode&0o777,0o700);
});
test('pending and failed disconnects remove HA authority, retain manual intent, and block name fallback',t=>{
 const f=fixture(t);f.warm();const result=f.service.pending();assert.equal(result.grantsInvalidated,false);assert.equal(f.revocations.length,0);assert.equal(f.registry.registrySynced,false);assert.equal(f.registry.resolve({entity_id:'light.synthetic_a',attributes:{friendly_name:'Synthetic room A'}}),null);assert.equal(f.registry.resolve({entity_id:'light.synthetic_manual'}).provenance,'user-binding');f.service.failed();assert.equal(f.registry.registrySynced,false);assert.equal(f.revocations.length,0);
});
test('a move revokes only the old/new canonical scopes while a same-canonical source move only clears facts',t=>{
 const f=fixture(t);f.warm();let changed=structuredClone(directory);changed.entities[0]={entity_id:'light.synthetic_a',area_id:'source-window'};let result=f.service.accept(changed);assert.equal(result.changed,true);assert.equal(result.grantsInvalidated,false);assert.equal(f.revocations.length,0);
 changed=structuredClone(directory);changed.entities[0]={entity_id:'light.synthetic_a',area_id:'source-b'};result=f.service.accept(changed);assert.equal(result.grantsInvalidated,true);assert.ok(result.affectedSpaceIds.includes('canonical-a'));assert.ok(result.affectedSpaceIds.includes('canonical-b'));assert.equal(result.affectedSpaceIds.includes('manual-room'),false);assert.equal(result.affectedSpaceIds.includes('empty-manual'),false);
});
test('legacy area rename changes canonical names, while managed source rename alone does not revoke fixed scope',t=>{
 for(const managed of [false,true]){const f=fixture(t,{managed});f.warm();const changed=structuredClone(directory);changed.areas[0].name='Synthetic renamed source';const result=f.service.accept(changed);assert.equal(result.changed,true);assert.equal(result.grantsInvalidated,!managed);if(!managed){assert.ok(result.affectedSpaceNames.includes('Synthetic source A'));assert.ok(result.affectedSpaceNames.includes('Synthetic renamed source'))}}
});
test('source replacement or unverified source identity fences related manual grants during pending',t=>{
 for(const unavailable of [false,true]){const f=fixture(t);f.warm();if(unavailable)f.identityFailure(true);else f.source('synthetic-replacement-connection');
 if(unavailable)assert.throws(()=>f.service.pending(),error=>error.status===503&&error.grantsInvalidated&&!error.message.includes('Synthetic secret'));else assert.equal(f.service.pending().grantsInvalidated,true);
 assert.ok(f.revocations.some(impact=>impact.affectedSpaceIds.includes('manual-room')));assert.ok(f.notifications.some(event=>event.phase==='pending'&&event.sourceVerified===false));assert.equal(f.registry.registrySynced,false);}
});
test('revocation failure cannot install a moved directory or overwrite the good baseline',t=>{
 const f=fixture(t);f.warm();const before=fs.readFileSync(f.file,'utf8');f.revokeFailure(true);const changed=structuredClone(directory);changed.entities[0]={entity_id:'light.synthetic_a',area_id:'source-b'};
 assert.throws(()=>f.service.accept(changed),error=>error.status===503&&error.authorityAvailable===false&&!error.message.includes('Synthetic private'));assert.equal(f.registry.registrySynced,false);assert.equal(f.registry.resolve({entity_id:'light.synthetic_a'}),null);assert.equal(fs.readFileSync(f.file,'utf8'),before);
});
test('a persistence failure leaves authority unavailable and never restores already revoked grants',t=>{
 const f=fixture(t);f.warm();const before=fs.readFileSync(f.file,'utf8'),rename=fs.renameSync;let failing=true;t.mock.method(fs,'renameSync',(from,to)=>{if(failing&&to===f.file)throw Object.assign(Error('Synthetic private storage'),{code:'EIO'});return rename(from,to)});
 const changed=structuredClone(directory);changed.entities[0]={entity_id:'light.synthetic_a',area_id:'source-b'};assert.throws(()=>f.service.accept(changed),error=>error.status===503&&error.grantsInvalidated);assert.equal(f.registry.registrySynced,false);assert.equal(fs.readFileSync(f.file,'utf8'),before);failing=false;const result=f.service.accept(changed);assert.equal(result.authorityAvailable,true);assert.ok(f.revocations.length>=1);
});
test('corrupt baseline evidence is preserved privately and cannot be treated as an unchanged reconnect',t=>{
 const f=fixture(t);f.warm();const corrupted='{"synthetic-private-evidence":broken';fs.writeFileSync(f.file,corrupted);const result=f.service.accept(structuredClone(directory));assert.equal(result.resetReason,'corrupt');assert.equal(result.grantsInvalidated,true);const archived=fs.readdirSync(path.dirname(f.file)).find(file=>file.startsWith('ha-space-source.json.corrupt-'));assert.ok(archived);assert.equal(fs.readFileSync(path.join(path.dirname(f.file),archived),'utf8'),corrupted);assert.equal(fs.statSync(path.join(path.dirname(f.file),archived)).mode&0o777,0o600);assert.equal(JSON.parse(fs.readFileSync(f.file)).version,1);
});
test('admin rebase updates comparison without publishing historical HA authority or restoring permission',t=>{
 const f=fixture(t);f.warm();f.service.pending();f.registry.areaBindings['source-a']='canonical-b';const result=f.service.rebase();assert.equal(result.authorityAvailable,false);assert.equal(f.registry.registrySynced,false);assert.equal(f.registry.resolve({entity_id:'light.synthetic_a'}),null);assert.equal(f.revocations.length,0);const accepted=f.service.accept(structuredClone(directory));assert.equal(accepted.grantsInvalidated,false);assert.equal(f.registry.resolve({entity_id:'light.synthetic_a'}).registryId,'canonical-b');
});
test('appearance-only metadata does not invalidate scope while unre-based source config changes do',t=>{
 const f=fixture(t);f.warm();f.registry.rooms[0].color='#123456';assert.equal(f.service.accept(structuredClone(directory)).grantsInvalidated,false);f.registry.rooms[0].name='Synthetic canonical renamed';const result=f.service.accept(structuredClone(directory));assert.equal(result.resetReason,'config-changed');assert.equal(result.grantsInvalidated,true);
});
test('notification errors leave authority fenced even if a new baseline was already persisted',t=>{
 const f=fixture(t);f.warm();f.notifyFailure(true);assert.throws(()=>f.service.accept(structuredClone(directory)),error=>error.status===503&&error.authorityAvailable===false);assert.equal(f.registry.registrySynced,false);f.notifyFailure(false);assert.equal(f.service.accept(structuredClone(directory)).authorityAvailable,true);
});
test('canonical area availability and legacy rename are checked even without assigned entities',t=>{
 const f=fixture(t,{managed:false}),empty={...structuredClone(directory),entities:[]};f.service.accept(empty);f.revocations.length=0;
 const renamed=structuredClone(empty);renamed.areas[0].name='Synthetic empty source renamed';const result=f.service.accept(renamed);assert.equal(result.grantsInvalidated,true);assert.ok(result.affectedSpaceNames.includes('Synthetic source A'));assert.ok(result.affectedSpaceNames.includes('Synthetic empty source renamed'));assert.equal(result.affectedSpaceIds.includes('manual-room'),false);
});
test('replacing an available area within one canonical space keeps its aggregate availability and fixed grants',t=>{
 const f=fixture(t);f.warm();const changed=structuredClone(directory);changed.areas=changed.areas.filter(area=>area.area_id!=='source-a');for(const entity of changed.entities)if(entity.area_id==='source-a'||entity.device_id==='synthetic-device'){entity.area_id='source-window';delete entity.device_id}changed.devices=[];const result=f.service.accept(changed);assert.equal(result.grantsInvalidated,false);assert.equal(f.revocations.length,0);
});
test('display reordering and a rebased empty canonical space do not cause later reconnect revocations',t=>{
 const f=fixture(t);f.warm();f.registry.rooms.reverse();assert.equal(f.service.accept(structuredClone(directory)).grantsInvalidated,false);f.registry.rooms.push({id:'synthetic-new-empty',name:'Synthetic new empty'});assert.equal(f.service.rebase().authorityAvailable,true);assert.equal(f.revocations.length,0);assert.equal(f.service.accept(structuredClone(directory)).grantsInvalidated,false);assert.equal(f.revocations.length,0);
});
test('an unreferenced empty room can be added or renamed without rebase or grant invalidation',t=>{
 const f=fixture(t);f.warm();f.registry.rooms.push({id:'synthetic-unreferenced',name:'Synthetic unreferenced'});let result=f.service.accept(structuredClone(directory));assert.equal(result.grantsInvalidated,false);assert.equal(result.resetReason,null);f.registry.rooms.find(room=>room.id==='synthetic-unreferenced').name='Synthetic harmless rename';f.registry.rooms.reverse();result=f.service.accept(structuredClone(directory));assert.equal(result.grantsInvalidated,false);assert.equal(result.resetReason,null);assert.equal(f.revocations.length,0);
});
test('name-based explicit and environment references keep their canonical room metadata in the hash',t=>{
 const f=fixture(t);f.registry.bindings['light.synthetic_manual']='Synthetic manual room';f.registry.environmentSources['Synthetic manual room']={temperature:'sensor.synthetic_temperature'};f.warm();f.registry.rooms.find(room=>room.id==='manual-room').name='Synthetic renamed explicit scope';const result=f.service.accept(structuredClone(directory));assert.equal(result.resetReason,'config-changed');assert.equal(result.grantsInvalidated,true);
});
