const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{randomUUID,createHash}=require('node:crypto');
const Layout=require('../home-layout-model'),{createHomeLayoutStore}=require('../lib/services/home-layout-store'),{createRoomPhotos}=require('../lib/services/room-photos'),{createRoomExperience}=require('../lib/services/room-experience'),{createRoomGeneration}=require('../lib/services/room-generation');
async function until(check){for(let i=0;i<200;i++){if(check())return;await new Promise(resolve=>setImmediate(resolve));}throw Error('Synthetic photo-scope deadline');}
async function fixture(t,{offline=false,secondView=true}={}){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-photo-scope-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));const store=createHomeLayoutStore({dataDir});store.load();
 const roomLayout=Layout.schematic([{id:'synthetic-space',name:'Synthetic room'},{id:'synthetic-other',name:'Synthetic other'}]),roomId=roomLayout.rooms[0].id;roomLayout.rooms[0].points=[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}];roomLayout.rooms[0].decor={kind:'living',reconstruction:{items:[{kind:'tvwall',name:'Synthetic TV',x:0,z:1,y:0,width:1,depth:.4,height:1,rotation:0,color:'#abcdef'}]}};
 const entityId='media_player.synthetic_tv',catalog={devices:[{entity_id:entityId,attributes:{friendly_name:'Synthetic TV control'},space:{id:'synthetic-space',registryId:'synthetic-space',provenance:'ha-registry',sourceAreaIds:['synthetic-area'],sourceArea:{id:'synthetic-area',available:true}}}]};store.save(Layout.autoPlace(roomLayout,catalog).layout,0);
 const photos=createRoomPhotos({dataDir,store,normalize:async bytes=>bytes});await photos.upload(roomId,Buffer.from('synthetic photo one'));await photos.upload(roomId,Buffer.from('synthetic photo two'));const images=photos.list(roomId),config={homeAssistant:offline?{}:{url:'http://synthetic-ha.invalid:8123'},ai:{model:'synthetic-model',baseUrl:'https://synthetic.invalid/chat'}},calls=[];
 const experience=createRoomExperience({dataDir,store,photos,config,TokenUsage:{recordFromResponse(){}},request:async()=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({views:images.map((image,i)=>({photoId:'photo-'+(i+1),quality:{usable:true},anchors:i&&!secondView?[]:[{objectId:'object-1',entityId:'device-1',x:i?.7:.2,y:i?.6:.3,visible:true,confidence:.9}]}))})}}]}))});
 const generation=createRoomGeneration({dataDir,store,photos,config,TokenUsage:{recordFromResponse(){}},request:async(_url,input)=>{calls.push(JSON.parse(input.body));return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({items:[],devices:[{entityId:'device-1',u:.8,v:.7}]})}}]}));}});t.after(()=>{experience.stop();generation.stop();});
 const file=path.join(dataDir,'home3d-data','room-view-'+createHash('sha256').update(roomId).digest('hex').slice(0,20)+'.json');
 const state=()=>experience.get(roomId,catalog),record=()=>JSON.parse(fs.readFileSync(file,'utf8'));
 const mark=(index=0,x=.4,y=.5)=>{const now=state();return experience.anchor(roomId,{photoId:images[index].id,entityId,x,y,contextToken:now.contextToken,markerRevision:now.markerRevision},catalog);};
 const remove=(index=0)=>{const now=state();return experience.anchor(roomId,{photoId:images[index].id,entityId,remove:true,markerRevision:now.markerRevision},catalog);};
 const analyze=async()=>{experience.start(roomId,{requestId:randomUUID(),catalog,consent:true,contextToken:state().contextToken});await until(()=>state().job.status==='ready');};
 const bind=(extra={})=>experience.bind(roomId,{objectId:roomId+'::observed_0',entityId,contextToken:state().contextToken,...extra},catalog);
 const change=edit=>{const next=store.get();edit(next);store.save(next,next.revision);};
 const count=()=>generation.get(roomId,catalog).confirmedPhotoLinkCount;
 return {dataDir,store,roomId,entityId,catalog,photos,images,config,experience,generation,calls,file,state,record,mark,remove,analyze,bind,change,count};
}

test('new reliable photo points survive 3D geometry/material/placement saves and remain reusable after generation apply',async t=>{
 const f=await fixture(t);f.mark();assert.match(f.record().manualAnchors[0].photoScope,/^photo-link-v1:[a-f0-9]{64}$/);const point=f.record().manualAnchors[0];
 f.change(layout=>{layout.rooms[0].x+=1;layout.rooms[0].rotation=20;layout.rooms[0].decor.floor='walnut';layout.devices[0].x=.8;layout.devices[0].appearance={model:'media_player',color:'#123456'};});
 assert.equal(f.state().manualAnchorCount,1);assert.equal(f.count(),1);assert.deepEqual(f.state().views[0].anchors[0],{objectId:null,entityId:f.entityId,x:.4,y:.5,verified:true,origin:'user',manual:true});assert.deepEqual(f.record().manualAnchors[0],point);
 const job=f.generation.start(f.roomId,{revision:f.store.get().revision,requestId:randomUUID(),catalog:f.catalog,consent:true,contextToken:f.generation.get(f.roomId,f.catalog).contextToken});await until(()=>f.generation.get(f.roomId,f.catalog).job.status==='ready');f.generation.apply(f.roomId,job.id,f.catalog);
 assert.equal(f.state().manualAnchorCount,1);assert.equal(f.count(),1);assert.equal(f.record().manualAnchors[0].x,.4);assert.equal(f.record().manualAnchors[0].y,.5);
});

test('HA connection, source binding, room association and photo metadata changes invalidate stable points with no full-context fallback',async t=>{
 for(const kind of ['connection','source','room','photo']){const f=await fixture(t);f.mark();
  if(kind==='connection')f.config.homeAssistant.url='http://synthetic-other-ha.invalid:8123';
  if(kind==='source')f.catalog.devices[0].space.sourceAreaIds=['synthetic-replacement-area'];
  if(kind==='room')f.change(layout=>{layout.rooms[0].spaceId='synthetic-reassigned-space';});
  if(kind==='photo'){const index=path.join(f.dataDir,'home3d-data','room-photos','index.json'),rows=JSON.parse(fs.readFileSync(index,'utf8'));rows[0].createdAt++;fs.writeFileSync(index,JSON.stringify(rows));}
  assert.equal(f.state().manualAnchorCount,0,kind);assert.equal(f.count(),0,kind);assert.ok(f.record().manualAnchors[0].photoScope);
 }
});

test('a bad explicit stable scope never falls back, while old unscoped records remain strict full-context and are never migrated by reads',async t=>{
 const f=await fixture(t);f.mark();for(const bad of [null,'photo-link-v0:invalid','photo-link-v1:'+'0'.repeat(64)]){const record=f.record();record.manualAnchors[0].photoScope=bad;fs.writeFileSync(f.file,JSON.stringify(record));assert.equal(f.state().manualAnchorCount,0);assert.equal(f.count(),0);}
 let record=f.record();delete record.manualAnchors[0].photoScope;fs.writeFileSync(f.file,JSON.stringify(record));const before=fs.readFileSync(f.file,'utf8');assert.equal(f.state().manualAnchorCount,1);assert.equal(f.count(),1);assert.equal(fs.readFileSync(f.file,'utf8'),before);
 f.change(layout=>layout.rooms[0].decor.floor='oak');assert.equal(f.state().manualAnchorCount,0);assert.equal(f.count(),0);assert.equal(Object.hasOwn(f.record().manualAnchors[0],'photoScope'),false);
});

test('offline explicit manual placement keeps the existing scoped-to-current-layout capability without pretending stable source',async t=>{
 const f=await fixture(t,{offline:true});f.mark();assert.equal(f.state().manualAnchorCount,1);assert.equal(Object.hasOwn(f.record().manualAnchors[0],'photoScope'),false);f.change(layout=>layout.rooms[0].decor.floor='oak');assert.equal(f.state().manualAnchorCount,0);
});

test('explicit object confirmation freezes only existing usable photo anchors without keeping observed-object identity across layout edits',async t=>{
 const f=await fixture(t,{secondView:false});await f.analyze();const before=f.state().markerRevision;f.bind();const record=f.record();assert.equal(record.markerRevision,before+1);assert.equal(record.manualAnchors.length,1);assert.equal(record.manualAnchors[0].photoId,f.images[0].id);assert.equal(Object.hasOwn(record.manualAnchors[0],'objectId'),false);assert.ok(record.manualAnchors[0].photoScope);assert.deepEqual(record.bindings[f.roomId+'::observed_0'].photoIds,[f.images[0].id]);
 f.change(layout=>layout.rooms[0].decor.reconstruction.items.unshift({...layout.rooms[0].decor.reconstruction.items[0],name:'Synthetic replacement object',x:1}));const state=f.state();assert.equal(state.manualAnchorCount,1);assert.equal(state.views[0].anchors[0].objectId,null);assert.equal(state.views.some(view=>view.photoId===f.images[1].id),false);assert.equal(f.count(),1);
});

test('a requested photo limits stable promotion, and per-photo confirmation also survives layout saves',async t=>{
 const f=await fixture(t);await f.analyze();f.bind({photoId:f.images[0].id});assert.deepEqual(f.record().manualAnchors.map(row=>row.photoId),[f.images[0].id]);assert.deepEqual(f.record().bindings[f.roomId+'::observed_0'].photoIds,[f.images[0].id]);
 f.experience.bind(f.roomId,{entityId:f.entityId,photoId:f.images[1].id,contextToken:f.state().contextToken},f.catalog);assert.equal(f.record().manualAnchors.length,2);f.change(layout=>layout.rooms[0].height=3);assert.equal(f.state().manualAnchorCount,2);assert.equal(f.count(),2);
});

test('confirming identity preserves a valid manually adjusted point instead of moving it to the model anchor',async t=>{
 const f=await fixture(t);await f.analyze();f.mark(0,.9,.8);const existing=f.record().manualAnchors[0],before=f.state().markerRevision;f.bind();assert.deepEqual(f.record().manualAnchors.find(row=>row.photoId===f.images[0].id),existing);assert.equal(f.record().markerRevision,before+1);
});

test('removed markers and hidden objects are never revived by global identity binding',async t=>{
 const f=await fixture(t);await f.analyze();f.remove(0);f.bind();assert.equal(f.record().manualAnchors.some(row=>row.photoId===f.images[0].id),false);assert.ok(f.record().removedAnchors.some(row=>row.photoId===f.images[0].id));
 f.change(layout=>layout.rooms[0].decor.items=[{id:'observed_0',hidden:true}]);await f.analyze();f.bind();assert.equal(f.record().manualAnchors.some(row=>row.photoId===f.images[0].id),false);
});

test('contradictory same-photo analysis anchors do not turn into trusted stable positions',async t=>{
 const f=await fixture(t,{secondView:false});await f.analyze();const record=f.record();record.analysis.views[0].anchors.push({...record.analysis.views[0].anchors[0],x:.8});fs.writeFileSync(f.file,JSON.stringify(record));f.bind();assert.deepEqual(f.record().manualAnchors,[]);assert.ok(f.record().bindings[f.roomId+'::observed_0']);
});

test('failed explicit confirmation saves no partial binding or marker revision; retry commits its batch once',async t=>{
 const f=await fixture(t);await f.analyze();const before=fs.readFileSync(f.file,'utf8'),rename=fs.renameSync;let fail=true;
 t.mock.method(fs,'renameSync',(from,to)=>{if(fail&&to===f.file)throw Object.assign(Error('Synthetic disk failure'),{code:'EIO'});return rename(from,to);});
 assert.throws(()=>f.bind(),error=>error.status===503);assert.equal(fs.readFileSync(f.file,'utf8'),before);fail=false;const revision=f.state().markerRevision;f.bind();assert.equal(f.record().markerRevision,revision+1);assert.equal(f.record().manualAnchors.length,2);
});

test('independent photos retain markers when one is removed, and explicit restore of the same photo can reuse its confirmation',async t=>{
 const f=await fixture(t);f.mark(0);f.mark(1,.7,.8);f.photos.remove(f.roomId,f.images[0].id);assert.equal(f.state().manualAnchorCount,1);assert.equal(f.count(),1);f.photos.restore(f.roomId,f.images[0].id);assert.equal(f.state().manualAnchorCount,2);assert.equal(f.count(),2);f.remove(0);assert.equal(f.count(),1);f.change(layout=>layout.rooms[0].decor.floor='oak');assert.equal(f.count(),1);
});

test('stable confirmation does not bypass full-context generation consent or stale proposal rejection',async t=>{
 const f=await fixture(t);f.mark();const prepared=f.generation.get(f.roomId,f.catalog);f.change(layout=>layout.rooms[0].decor.floor='oak');assert.equal(f.count(),1);
 assert.throws(()=>f.generation.start(f.roomId,{revision:f.store.get().revision,requestId:randomUUID(),catalog:f.catalog,consent:true,contextToken:prepared.contextToken}),error=>error.status===409);assert.equal(f.calls.length,0);
 const job=f.generation.start(f.roomId,{revision:f.store.get().revision,requestId:randomUUID(),catalog:f.catalog,consent:true,contextToken:f.generation.get(f.roomId,f.catalog).contextToken});await until(()=>f.generation.get(f.roomId,f.catalog).job.status==='ready');f.change(layout=>layout.rooms[0].rotation=10);const before=f.store.get();assert.throws(()=>f.generation.apply(f.roomId,job.id,f.catalog),error=>error.status===409);assert.deepEqual(f.store.get(),before);assert.equal(f.count(),1);
});

test('object confirmation naming an empty photo is rejected without granting an unrelated view',async t=>{
 const f=await fixture(t,{secondView:false});await f.analyze();const before=fs.readFileSync(f.file,'utf8');
 assert.throws(()=>f.bind({photoId:f.images[1].id}),/没有可确认/);assert.equal(fs.readFileSync(f.file,'utf8'),before);assert.equal(f.count(),0);
});

test('explicit foreign or disconnected ownership cannot fall back to legacy writes, overlays or reuse',async t=>{
 for(const kind of ['foreign','unavailable','hidden']){const f=await fixture(t);await f.analyze();f.mark();const record=f.record();delete record.manualAnchors[0].photoScope;fs.writeFileSync(f.file,JSON.stringify(record));
  if(kind==='foreign'){f.catalog.devices[0].space.registryId='synthetic-other';f.catalog.devices[0].space.id='synthetic-other';f.catalog.devices[0].space.sourceAreaIds=[];delete f.catalog.devices[0].space.sourceArea;}
  if(kind==='unavailable')f.catalog.devices[0].space.sourceArea.available=false;
  if(kind==='hidden')f.change(layout=>{layout.devices=[];layout.hiddenDevices=[f.entityId];});
  const before=fs.readFileSync(f.file,'utf8');assert.equal(f.state().manualAnchorCount,0,kind);assert.equal(f.count(),0,kind);assert.equal(f.state().views.some(view=>view.anchors.some(anchor=>anchor.entityId===f.entityId)),false,kind);
  assert.throws(()=>f.mark(),error=>error.status===400);assert.throws(()=>f.bind(),error=>error.status===400);assert.equal(fs.readFileSync(f.file,'utf8'),before);
 }
});


test('public photo overlays reject damaged coordinates and cannot revive legacy confirmation for the same scoped pair',async t=>{
 const f=await fixture(t);await f.analyze();f.bind({photoId:f.images[0].id});const valid=f.record();
 for(const value of ['0.5',NaN,Infinity,-.1,1.1,null]){
  const damaged=structuredClone(valid);damaged.manualAnchors[0].x=value;fs.writeFileSync(f.file,JSON.stringify(damaged));
  const state=f.state();assert.equal(state.manualAnchorCount,0);assert.equal(state.views.some(view=>view.photoId===f.images[0].id&&view.anchors.some(anchor=>anchor.entityId===f.entityId&&anchor.verified)),false);assert.equal(f.count(),0);
 }
});
