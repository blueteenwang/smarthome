const test=require('node:test'),assert=require('node:assert/strict');
const {createPhotoLinkScopes,photoLinkScope,photoLinkSource,photoLinkAllowed}=require('../lib/photo-link-scope');
const {evidence}=require('../lib/services/room-experience-evidence');
const Layout=require('../home-layout-model');
function fixture(){
 const room={id:'synthetic-room',spaceId:'synthetic-space',name:'Synthetic name'},devices=[{entity_id:'light.synthetic',state:'on',attributes:{friendly_name:'Synthetic name'},space:{registryId:'synthetic-space',id:'Synthetic display',name:'Synthetic display',provenance:'ha-registry',sourceAreaIds:['synthetic-area'],sourceArea:{id:'synthetic-area',name:'Synthetic area name',available:true}}}],images=[{id:'synthetic-photo',createdAt:1234}],config={homeAssistant:{url:'https://ha.synthetic.invalid/base',token:'synthetic-secret'},ai:{model:'synthetic-model'}};
 const current=()=>({room,devices,photoLinkScopes:createPhotoLinkScopes({room,devices,images,config})});
 return {room,devices,images,config,current,scope:()=>photoLinkScope(current(),'synthetic-photo','light.synthetic')};
}
test('stable photo scope is versioned and excludes layout, model, names, state, secret tokens and unrelated photos',()=>{
 const f=fixture(),first=f.scope();assert.match(first,/^photo-link-v1:[a-f0-9]{64}$/);f.room.name='Synthetic renamed';f.room.points=[{x:50,z:50}];f.room.decor={floor:'tile'};f.room.x=50;f.room.height=5;f.devices[0].state='off';f.devices[0].attributes.friendly_name='Synthetic renamed device';f.devices[0].space.name='Synthetic renamed space';f.devices[0].space.id='Synthetic renamed display';f.devices[0].space.sourceArea.name='Synthetic renamed source';f.config.ai.model='different-synthetic-model';f.config.homeAssistant.token='synthetic-rotated-token';f.images.push({id:'synthetic-other-photo',createdAt:5678});assert.equal(f.scope(),first);
 const privateScope=JSON.stringify(f.current().photoLinkScopes);for(const value of ['ha.synthetic.invalid','synthetic-secret','Synthetic renamed'])assert.equal(privateScope.includes(value),false);
});
test('room, canonical membership, photo replacement, source URL and available registry identity each change the stable scope',()=>{
 for(const change of [f=>f.room.id='synthetic-other-room',f=>{f.room.spaceId='synthetic-other-space';f.devices[0].space.registryId='synthetic-other-space'},f=>f.images[0].createdAt++,f=>f.config.homeAssistant.url='https://different-ha.synthetic.invalid/base',f=>f.devices[0].unique_id='synthetic-registry-identity',f=>f.devices[0].space.sourceAreaIds.push('synthetic-new-source'),f=>f.devices[0].space.provenance='user-binding']){const f=fixture(),first=f.scope();change(f);assert.notEqual(f.scope(),first)}
});
test('missing, duplicate, weak, unavailable or foreign references cannot obtain stable scope from an old placement',()=>{
 for(const change of [f=>delete f.config.homeAssistant.url,f=>f.config.homeAssistant.url='file:///synthetic',f=>{const url=new URL('https://ha.synthetic.invalid');url.username='synthetic-user';url.password='synthetic-only';f.config.homeAssistant.url=url.href},f=>delete f.room.spaceId,f=>f.images.push({...f.images[0]}),f=>delete f.images[0].createdAt,f=>f.devices.push(structuredClone(f.devices[0])),f=>f.devices[0].space.provenance='name-inference',f=>f.devices[0].space.sourceArea.available=false,f=>{f.devices[0].space.registryId='synthetic-foreign';f.devices[0].space.sourceAreaIds=[];delete f.devices[0].space.sourceArea},f=>f.devices[0].unique_id={invalid:true}]){const f=fixture();change(f);assert.equal(f.scope(),null)}
});
test('source aliases and provenance are explicit, while ordering is not physical identity',()=>{
 const f=fixture();f.room.spaceId='synthetic-area';f.devices[0].space.sourceAreaIds=['synthetic-other-area','synthetic-area'];const first=f.scope();assert.ok(first);f.devices[0].space.sourceAreaIds.reverse();assert.equal(f.scope(),first);
 delete f.devices[0].space.registryId;f.devices[0].space.id='synthetic-area';assert.ok(f.scope());
});
test('malformed and future descriptors fail closed instead of manufacturing or upgrading a scope',()=>{
 const f=fixture();assert.equal(photoLinkScope({room:f.room},'synthetic-photo','light.synthetic'),null);
 for(const mutate of [value=>value.version=2,value=>value.sourceHash=null,value=>value.photos.push({...value.photos[0]}),value=>value.devices.push({...value.devices[0]}),value=>value.devices[0].ownershipHash='bad',value=>value.room.id='synthetic-other']){const context=structuredClone(f.current());mutate(context.photoLinkScopes);assert.equal(photoLinkScope(context,'synthetic-photo','light.synthetic'),null)}
});
test('HA source canonicalization ignores token and fragment changes while missing source has a stable explicit digest',()=>{
 const one=photoLinkSource({homeAssistant:{url:' HTTPS://HA.SYNTHETIC.INVALID:443/ ',token:'synthetic-a'}}),two=photoLinkSource({homeAssistant:{url:'https://ha.synthetic.invalid/#synthetic-fragment',token:'synthetic-b'}});assert.deepEqual(one,two);assert.equal(one.known,true);assert.equal(photoLinkSource({}).known,false);assert.deepEqual(photoLinkSource({}),photoLinkSource({homeAssistant:{}}));assert.notDeepEqual(photoLinkSource({}),photoLinkSource({homeAssistant:{url:'invalid-url'}}));
});
test('evidence integrates stable scopes without treating hidden devices as visible or featured false as hidden',()=>{
 const f=fixture(),layout=Layout.schematic([{id:'synthetic-space',name:'Synthetic space'}]),room=layout.rooms[0];f.room=room;layout.devices=[{entityId:'light.synthetic',roomId:room.id,x:0,z:0,y:1,rotation:0,featured:false}];const args={store:{get:()=>layout},photos:{list:()=>f.images},config:f.config,roomId:room.id,catalog:{devices:f.devices},record:{}};
 const first=evidence(args),stable=photoLinkScope(first.context,'synthetic-photo','light.synthetic');assert.ok(stable);room.decor={kind:'none',floor:'walnut'};room.name='Synthetic renamed';layout.devices[0].x=1;const changed=evidence(args);assert.equal(photoLinkScope(changed.context,'synthetic-photo','light.synthetic'),stable);assert.notEqual(changed.context.fingerprint,first.context.fingerprint);
 layout.hiddenDevices=['light.synthetic'];assert.equal(photoLinkScope(evidence(args).context,'synthetic-photo','light.synthetic'),null);
});
test('legacy full-context records expire on the one-time versioned migration and on HA source changes',()=>{
 const f=fixture(),layout=Layout.schematic([{id:'synthetic-space',name:'Synthetic space'}]),roomId=layout.rooms[0].id,args={store:{get:()=>layout},photos:{list:()=>f.images},config:f.config,roomId,catalog:{devices:f.devices},record:{}};
 const before=evidence(args),original=require('../lib/room-view-model').roomContext(layout,roomId,args.catalog),old=require('node:crypto').createHash('sha256').update(JSON.stringify({context:original.fingerprint,room:original.room,placements:[],plan:null,images:f.images.map(({id,createdAt})=>({id,createdAt}))})).digest('hex');assert.notEqual(before.context.fingerprint,old);
 f.config.homeAssistant.url='https://replacement-ha.synthetic.invalid/';assert.notEqual(evidence(args).context.fingerprint,before.context.fingerprint);
});

test('legacy compatibility is separate from explicit foreign, hidden, unavailable or weak ownership, regardless of source URL',()=>{
 for(const missingURL of [true,false]){
  for(const mutate of [f=>{f.devices[0].space.registryId='synthetic-foreign';f.devices[0].space.sourceAreaIds=[];delete f.devices[0].space.sourceArea},f=>f.devices[0].space.sourceArea.available=false,f=>f.devices[0].space.provenance='name-inference',f=>f.devices[0].space.sourceArea.available='false',f=>f.devices[0].unique_id={malformed:true}]){const f=fixture();if(missingURL)delete f.config.homeAssistant.url;mutate(f);assert.equal(photoLinkAllowed({...f.current(),devices:f.devices},'light.synthetic'),false);assert.equal(f.scope(),null)}
 }
 const f=fixture();delete f.config.homeAssistant.url;delete f.devices[0].space;const context={...f.current(),devices:f.devices};assert.equal(photoLinkAllowed(context,'light.synthetic'),true);assert.equal(photoLinkScope(context,'synthetic-photo','light.synthetic'),null);context.photoLinkDeniedIds=['light.synthetic'];assert.equal(photoLinkAllowed(context,'light.synthetic'),false);
});

test('different unusable source strings invalidate legacy context without yielding stable scopes or revealing credentials',()=>{
 const first=photoLinkSource({homeAssistant:{url:'synthetic-invalid-one'}}),second=photoLinkSource({homeAssistant:{url:'synthetic-invalid-two'}});assert.equal(first.known,false);assert.equal(second.known,false);assert.notEqual(first.digest,second.digest);assert.deepEqual(photoLinkSource({}),photoLinkSource({homeAssistant:{url:null}}));
 const f=fixture(),url=new URL('https://ha.synthetic.invalid');url.username='synthetic-user';url.password='synthetic-only';f.config.homeAssistant.url=url.href;const credentialSource=photoLinkSource(f.config);assert.equal(credentialSource.known,false);assert.equal(f.scope(),null);
 const serialized=JSON.stringify({source:credentialSource,descriptor:f.current().photoLinkScopes});for(const secret of ['ha.synthetic.invalid','synthetic-user','synthetic-only'])assert.equal(serialized.includes(secret),false);
 url.password='different-synthetic-only';assert.notEqual(photoLinkSource({homeAssistant:{url:url.href}}).digest,credentialSource.digest);
 const layout=Layout.schematic([{id:'synthetic-space',name:'Synthetic space'}]),args={store:{get:()=>layout},photos:{list:()=>f.images},roomId:layout.rooms[0].id,catalog:{devices:f.devices},record:{},config:{homeAssistant:{url:'synthetic-invalid-one'}}};const prior=evidence(args).context.fingerprint;args.config.homeAssistant.url='synthetic-invalid-two';assert.notEqual(evidence(args).context.fingerprint,prior);
});
