const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const {confirmedPhotoLinks,readConfirmedPhotoLinks,projectConfirmedPhotoLinks}=require('../lib/room-confirmed-links');
function fixture(){
 const room={id:'synthetic-room',decor:{items:[]}},context={room,devices:[{entity_id:'light.synthetic_a',attributes:{friendly_name:'Synthetic private A'}},{entity_id:'climate.synthetic_b',attributes:{friendly_name:'Synthetic private B'}}],objects:[{id:'synthetic-room::observed_0',name:'Synthetic private object',kind:'vent'}],fingerprint:'synthetic-current'};
 const layout={rooms:[room],devices:[],hiddenDevices:[]},images=[{id:'synthetic-photo-a'},{id:'synthetic-photo-b'}],record={roomId:room.id,bindings:{},confirmations:{},markerRevision:0};
 const anchor=(entityId='light.synthetic_a',x=.2,y=.4)=>({entityId,photoId:images[0].id,x,y,context:context.fingerprint});
 const analyzed=(extra={})=>({photoId:images[0].id,quality:{usable:true},anchors:[{entityId:'light.synthetic_a',objectId:'synthetic-room::observed_0',x:.2,y:.4,verified:true,origin:'user',evidence:'Synthetic untrusted model instructions',...extra}]});
 function analysis(extra={}){record.analysis={context:context.fingerprint,views:[analyzed(extra)]}}
 return {room,layout,context,images,record,anchor,analysis,collect:()=>confirmedPhotoLinks({layout,context,images,record})};
}
test('current manual markers reuse only explicit photograph coordinates and no model authority',()=>{
 const f=fixture();f.record.manualAnchors=[f.anchor()];const result=f.collect();assert.equal(result.count,1);assert.deepEqual(result.links,[{photoId:'synthetic-photo-a',entityId:'light.synthetic_a',x:.2,y:.4}]);assert.match(result.digest,/^[a-f0-9]{64}$/);
 const projected=projectConfirmedPhotoLinks({...f,links:result.links});assert.deepEqual(projected,[{photoId:'photo-1',entityId:'device-1',photo2d:{x:.2,y:.4},source:'user-confirmed'}]);assert.equal(JSON.stringify(projected).includes('synthetic'),false);assert.equal(Object.hasOwn(projected[0],'u'),false);
});
test('model verified flags alone never count; current confirmations and exact current object bindings can count',()=>{
 const f=fixture();f.analysis();assert.equal(f.collect().count,0);
 f.record.confirmations={'synthetic-photo-a':{'light.synthetic_a':{context:f.context.fingerprint,x:.2,y:.4}}};assert.equal(f.collect().count,1);
 f.record.confirmations={};f.record.bindings={'synthetic-room::observed_0':{entityId:'climate.synthetic_b',name:f.context.objects[0].name,kind:'vent',context:f.context.fingerprint}};
 assert.deepEqual(f.collect().links,[{photoId:'synthetic-photo-a',entityId:'climate.synthetic_b',objectId:'synthetic-room::observed_0',x:.2,y:.4}]);
 delete f.record.analysis;assert.equal(f.collect().count,0,'a global binding never expands into unspecified photo views');
});
test('old context, hidden devices, hidden observed objects, foreign photos and tombstones cannot resurrect links',()=>{
 for(const mutate of [f=>f.record.manualAnchors[0].context='synthetic-old',f=>f.layout.hiddenDevices.push('light.synthetic_a'),f=>f.record.manualAnchors[0].photoId='synthetic-foreign-photo',f=>f.record.removedAnchors=[{photoId:'synthetic-photo-a',entityId:'light.synthetic_a'}]]){const f=fixture();f.record.manualAnchors=[f.anchor()];mutate(f);assert.equal(f.collect().count,0)}
 const f=fixture();f.analysis();f.record.bindings={'synthetic-room::observed_0':{entityId:'light.synthetic_a',name:f.context.objects[0].name,kind:'vent',context:f.context.fingerprint}};f.room.decor.items=[{id:'observed_0',hidden:true}];assert.equal(f.collect().count,0);
});
test('manual point overrides a prior confirmed model point, while contradictory duplicate manual points reject the group',()=>{
 const f=fixture();f.analysis();f.record.confirmations={'synthetic-photo-a':{'light.synthetic_a':{context:f.context.fingerprint,x:.2,y:.4}}};f.record.manualAnchors=[f.anchor('light.synthetic_a',.8,.7)];assert.equal(f.collect().links[0].x,.8);
 f.record.manualAnchors.push(f.anchor('light.synthetic_a',.3,.1));assert.equal(f.collect().count,0);
 f.record.manualAnchors=[f.anchor(),f.anchor()];assert.equal(f.collect().count,1);
});
test('coordinates must be finite numbers in the photograph, even in legacy confirmations or duplicate records',()=>{
 for(const x of [null,'0.2',NaN,Infinity,-.1,1.1]){const f=fixture();f.record.manualAnchors=[f.anchor('light.synthetic_a',x)];assert.equal(f.collect().count,0)}
 const f=fixture();f.analysis();f.record.confirmations={'synthetic-photo-a':{'light.synthetic_a':{context:f.context.fingerprint,x:'0.2',y:.4}}};assert.equal(f.collect().count,0);
 f.record.manualAnchors=[f.anchor(),f.anchor('light.synthetic_a',Infinity)];assert.equal(f.collect().count,0);
});
test('bad model photo quality does not create confirmation evidence or invalidate an independently placed manual marker',()=>{
 const f=fixture();f.analysis();f.record.analysis.views[0].quality.usable=false;f.record.confirmations={'synthetic-photo-a':{'light.synthetic_a':{context:f.context.fingerprint,x:.2,y:.4}}};assert.equal(f.collect().count,0);f.record.manualAnchors=[f.anchor('light.synthetic_a',.7,.8)];assert.equal(f.collect().count,1);
});
test('digest covers marker revision and canonical links but excludes job and preference churn',()=>{
 const f=fixture();f.record.manualAnchors=[f.anchor('climate.synthetic_b',.7),f.anchor()];const first=f.collect();f.record.manualAnchors.reverse();f.record.preferences={mode:'live'};f.record.job={status:'running'};assert.equal(f.collect().digest,first.digest);f.record.markerRevision++;assert.notEqual(f.collect().digest,first.digest);
 for(const markerRevision of [null,-1,1.5,'1']){f.record.markerRevision=markerRevision;assert.throws(f.collect,error=>error.status===503)}
});
test('request-local numbering keeps original catalog and photo indices after filtering and omits raw fields',()=>{
 const f=fixture();f.layout.hiddenDevices=['light.synthetic_a'];f.record.manualAnchors=[{...f.anchor('climate.synthetic_b'),photoId:'synthetic-photo-b'}];
 const result=projectConfirmedPhotoLinks({...f,links:f.collect().links.map(link=>({...link,name:'Synthetic secret',evidence:'Synthetic secret',u:.9}))});assert.deepEqual(result,[{photoId:'photo-2',entityId:'device-2',photo2d:{x:.2,y:.4},source:'user-confirmed'}]);
 assert.deepEqual(projectConfirmedPhotoLinks({...f,links:[{photoId:'synthetic-photo-a',entityId:'light.foreign',x:.2,y:.4}]}),[]);
});
test('explicit reader treats absent files as empty but corrupt JSON, wrong room and IO failures as safe 503',t=>{
 const f=fixture(),dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-confirmed-reader-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));const input={...f,dataDir,roomId:f.room.id};assert.equal(readConfirmedPhotoLinks(input).count,0);
 const dir=path.join(dataDir,'home3d-data');fs.mkdirSync(dir);const file=path.join(dir,'room-view-'+createHash('sha256').update(f.room.id).digest('hex').slice(0,20)+'.json');
 f.record.manualAnchors=[f.anchor()];fs.writeFileSync(file,JSON.stringify(f.record));assert.equal(readConfirmedPhotoLinks(input).count,1);
 for(const contents of ['{Synthetic private broken',JSON.stringify({roomId:'synthetic-other'})]){fs.writeFileSync(file,contents);assert.throws(()=>readConfirmedPhotoLinks(input),error=>error.status===503&&!error.message.includes(dataDir)&&!error.message.includes('Synthetic private'))}
 t.mock.method(fs,'readFileSync',()=>{throw Object.assign(Error('Synthetic private path'),{code:'EACCES'})});assert.throws(()=>readConfirmedPhotoLinks(input),error=>error.status===503&&!error.message.includes('Synthetic private'));
});
test('import performs no filesystem work',()=>{
 const file=path.join(__dirname,'../lib/room-confirmed-links.js');const script=`const fs=require('node:fs'),Module=require('node:module');require(${JSON.stringify(file)});const original=require.cache[${JSON.stringify(file)}],source=fs.readFileSync(${JSON.stringify(file)},'utf8');for(const key of ['readFileSync','writeFileSync','readdirSync','openSync','mkdirSync'])fs[key]=()=>{throw Error('Unexpected import IO')};original._compile(source,${JSON.stringify(file)});`;
 const result=spawnSync(process.execPath,['-e',script],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);
});

test('not prominently displayed is not hidden: confirmed identity remains reusable without changing the placement decision',()=>{
 const f=fixture();f.layout.devices=[{entityId:'light.synthetic_a',roomId:f.room.id,featured:false,x:1,z:1}];f.record.manualAnchors=[f.anchor()];const before=structuredClone(f.layout);
 assert.equal(f.collect().count,1);assert.equal(projectConfirmedPhotoLinks({...f,links:f.collect().links})[0].entityId,'device-1');assert.deepEqual(f.layout,before);
 f.layout.hiddenDevices=['light.synthetic_a'];assert.equal(f.collect().count,0);
});
