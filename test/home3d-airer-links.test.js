const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {createHome3dRoutes}=require('../lib/routes/home3d');
const cover={entity_id:'cover.synthetic_airer',state:'open',attributes:{current_position:65,device_id:'untrusted-state-device'}},light={entity_id:'light.unrelated_identifier',state:'off',attributes:{}};
function fixture(){
 let subscriber;const client={status:{authenticated:true,eventsReady:true,registrySyncedAt:1},registryPending:false,registry:{entities:[{entity_id:cover.entity_id,device_id:'synthetic-device'},{entity_id:light.entity_id,device_id:'synthetic-device'}]}};
 const [route]=createHome3dRoutes({store:{},SpatialRegistry:{allRooms:()=>[],resolve:()=>null,haBindings:new Map()},HomeState:{snapshot:()=>({}),subscribe:listener=>{subscriber=listener;return()=>{subscriber=null}}},getHaRealtime:()=>client,haRequest:async()=>[cover,light],waitForRegistry:async()=>({ready:!client.registryPending,pending:client.registryPending}),authorizeAdmin:()=>true});
 return{client,emit:event=>subscriber(event),async read(){let body;await route.handle({method:'GET'},{writeHead:()=>{},end:bytes=>{body=JSON.parse(bytes)}},new URL('http://synthetic.invalid/api/home3d/catalog'));return body;},async stream(){const req=new EventEmitter();req.method='GET';const res=new EventEmitter(),packets=[];Object.assign(res,{writeHead(){},flushHeaders(){},write(bytes){packets.push(JSON.parse(bytes.slice(6)));return true},end(){res.writableEnded=true}});await route.handle(req,res,new URL('http://synthetic.invalid/api/home3d/events'));return{packets,close:()=>res.emit('close')};}};
}
test('catalog and SSE join device identity from the accepted registry and never trust state attributes',async()=>{
 const f=fixture(),catalog=await f.read();assert.ok(catalog.devices.every(d=>d.deviceId==='synthetic-device'));assert.equal(catalog.devices[0].attributes.device_id,undefined);
 const stream=await f.stream();try{f.emit({type:'device.state.observed',payload:{...light,state:'on'}});const packet=stream.packets.find(p=>p.type==='device');assert.equal(packet.device.deviceId,'synthetic-device');assert.equal(packet.device.state,'on');}finally{stream.close();}
});
test('registry changes invalidate cached catalog identity and pending or ambiguous registry records never link',async()=>{
 const f=fixture();await f.read();f.client.registry.entities[0].device_id='synthetic-new-device';f.client.status.registrySyncedAt++;
 assert.equal((await f.read()).devices[0].deviceId,'synthetic-new-device');
 f.client.registryPending=true;assert.ok((await f.read()).devices.every(d=>d.deviceId===null));
 f.client.registryPending=false;f.client.registry.entities.push({...f.client.registry.entities[0]});f.client.status.registrySyncedAt++;
 assert.equal((await f.read()).devices[0].deviceId,null);
 f.client.registry.entities[1].disabled_by='integration';f.client.status.registrySyncedAt++;assert.equal((await f.read()).devices[1].deviceId,null);
});
test('airer light resolution uses unique structured device identity and follows independent light observations',async()=>{
 const {resolveAirerLight}=await import('../home3d/airer-link.mjs'),placement={entityId:cover.entity_id};
 const source={...cover,deviceId:'synthetic-device'},lamp={...light,deviceId:'synthetic-device'},catalog={devices:[source,lamp]};
 assert.equal(resolveAirerLight(placement,catalog),lamp);lamp.state='on';assert.equal(resolveAirerLight(placement,catalog).state,'on');
 assert.equal(resolveAirerLight(placement,{devices:[source,lamp,{...lamp,entity_id:'light.synthetic_second'}]}),null);
 assert.equal(resolveAirerLight(placement,{devices:[{...source,deviceId:null},lamp]}),null);
 assert.equal(resolveAirerLight(placement,{devices:[source,{...lamp,deviceId:'other-device'}]}),null);
 assert.equal(resolveAirerLight(placement,{devices:[source,source,lamp]}),null);
});
test('explicit validated light selection takes priority and invalid or missing selections do not guess replacements',async()=>{
 const {resolveAirerLight}=await import('../home3d/airer-link.mjs'),source={...cover,deviceId:'synthetic-device'},lamp={...light,deviceId:'synthetic-device'},selected={entity_id:'light.synthetic_selected',deviceId:'other-device',state:'off'},catalog={devices:[source,lamp,selected]};
 assert.equal(resolveAirerLight({entityId:cover.entity_id,airer:{lightEntityId:selected.entity_id}},catalog),selected);
 for(const lightEntityId of ['switch.synthetic_selected','light.missing',17])assert.equal(resolveAirerLight({entityId:cover.entity_id,airer:{lightEntityId}},catalog),null);
 assert.equal(resolveAirerLight({entityId:cover.entity_id,airer:{lightEntityId:null}},catalog),lamp);
 assert.equal(resolveAirerLight({entityId:cover.entity_id,airer:{lightEntityId:'auto'}},catalog),lamp);
 assert.equal(resolveAirerLight({entityId:cover.entity_id,airer:{lightEntityId:'none'}},catalog),null);
});

test('new registry metadata survives older HA state reads and SSE observations without replacing newer state evidence',async()=>{
 const {observeCatalog,observeDevice}=await import('../home3d/state-observation.mjs');
 const previous={devices:[{...cover,state:'open',deviceId:'old-device',last_updated:'2026-01-02T00:00:00Z',observationAt:20}]};
 for(const deviceId of ['new-device',null]){
  const older={...cover,state:'closed',deviceId,last_updated:'2026-01-01T00:00:00Z'};
  for(const result of [observeCatalog({devices:[older]},{previous,receivedAt:30}),observeDevice(previous,older,{receivedAt:30})]){
   assert.equal(result.devices[0].state,'open');assert.equal(result.devices[0].observationAt,20);assert.equal(result.devices[0].deviceId,deviceId);
  }
 }
});
