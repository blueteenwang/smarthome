const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const {validateRoomScan,MAX_SCAN_BYTES}=require('../lib/room-scan-model');
const {createRoomScans}=require('../lib/services/room-scans');
const {createRoomScanRoutes}=require('../lib/routes/room-scans');

function fixture(change=()=>{},binaryChange=()=>{}){
  const binary=Buffer.alloc(36);[0,0,0,1,0,0,0,1,0].forEach((value,index)=>binary.writeFloatLE(value,index*4));
  binaryChange(binary);
  const json={asset:{version:'2.0'},buffers:[{byteLength:36}],bufferViews:[{buffer:0,byteOffset:0,byteLength:36}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],nodes:[{mesh:0}],scenes:[{nodes:[0]}],scene:0};
  change(json);
  const text=Buffer.from(JSON.stringify(json)),padded=Buffer.alloc(Math.ceil(text.length/4)*4,32);text.copy(padded);
  const bytes=Buffer.alloc(12+8+padded.length+8+binary.length);bytes.writeUInt32LE(0x46546c67,0);bytes.writeUInt32LE(2,4);bytes.writeUInt32LE(bytes.length,8);bytes.writeUInt32LE(padded.length,12);bytes.writeUInt32LE(0x4e4f534a,16);padded.copy(bytes,20);const offset=20+padded.length;bytes.writeUInt32LE(binary.length,offset);bytes.writeUInt32LE(0x004e4942,offset+4);binary.copy(bytes,offset+8);return bytes;
}
function service(t,options={}){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-room-scan-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
  const layout={rooms:[{id:'synthetic-room-a'},{id:'synthetic-room-b'}],devices:[]};
  const store={get:()=>layout};
  return {scan:createRoomScans({dataDir,store,...options}),dataDir,store,layout};
}
const uploadOptions=(expectedAssetId='none')=>({expectedAssetId,requestId:randomUUID()});
test('static embedded GLB yields only bounded resource metadata',()=>{
  const bytes=fixture(g=>{g.asset.generator='Synthetic fixture';g.extras={privateText:'not returned'};});
  assert.deepEqual(validateRoomScan(bytes),{format:'glb',bytes:bytes.length,vertices:3,triangles:1,meshes:1,images:0});
});
test('malformed binaries, external URIs, extensions, excessive resources and broken references are rejected',()=>{
  const changes=[g=>{g.buffers[0].uri='https://example.invalid/synthetic.bin';},g=>{g.images=[{uri:'data:image/png;base64,AAAA'}];},g=>{g.extensionsUsed=['KHR_draco_mesh_compression'];},g=>{g.meshes[0].primitives[0].extensions={KHR_draco_mesh_compression:{}};},g=>{g.animations=[{}];},g=>{g.bufferViews[0].byteLength=4000;},g=>{g.accessors[0].count=1000001;},g=>{g.accessors[0].sparse={count:1};},g=>{g.nodes[0].children=[0];},g=>{g.nodes=[{children:[1]},{children:[0],mesh:0}];},g=>{g.scenes[0].nodes=[0,0];},g=>{g.nodes[0].mesh=10;},g=>{g.meshes[0].primitives[0].mode=0;},g=>{g.images=[{bufferView:0,mimeType:'image/png'}];},g=>{g.accessors[0].min=[NaN,0,0];},g=>{g.nodes[0].translation=[1,2];},g=>{g.scenes.push({nodes:[0]});},g=>{g.nodes[0].children=[1];g.nodes.push({children:[2]},{children:[1]});}];
  for(const change of changes)assert.throws(()=>validateRoomScan(fixture(change)));
  for(const bytes of [Buffer.alloc(12),fixture().subarray(0,30),Buffer.alloc(MAX_SCAN_BYTES+1)])assert.throws(()=>validateRoomScan(bytes));
  assert.throws(()=>validateRoomScan(fixture(()=>{},b=>b.writeFloatLE(NaN,0))),/无效/);
});
test('empty selected scenes, malformed attributes and out of range indices cannot become saved models',()=>{
  assert.throws(()=>validateRoomScan(fixture(g=>{g.nodes.push({});g.scenes[0].nodes=[1];})),/没有可显示/);
  assert.throws(()=>validateRoomScan(fixture(g=>{g.meshes[0].primitives[0].attributes.NORMAL=1;g.accessors.push({...g.accessors[0],type:'SCALAR',min:[0],max:[1]});})),/格式/);
  assert.throws(()=>validateRoomScan(fixture(g=>{g.meshes[0].primitives[0].indices=1;g.accessors.push({bufferView:0,componentType:5125,count:3,type:'SCALAR'});},b=>b.writeUInt32LE(4,0))),/索引越界/);
});
test('private scan survives service reconstruction and does not change layout or expose source metadata',async t=>{
  const f=service(t),before=JSON.stringify(f.layout),bytes=fixture(),request=uploadOptions();assert.deepEqual(f.scan.get('synthetic-room-a'),{asset:null});
  const result=await f.scan.upload('synthetic-room-a',bytes,request);assert.equal(result.asset.requestId,request.requestId);assert.equal(result.asset.triangles,1);assert.equal(result.asset.roomId,undefined);assert.equal(result.asset.digest,undefined);
  assert.equal(JSON.stringify(f.layout),before);assert.deepEqual(f.scan.getImage(result.asset.id),bytes);
  assert.deepEqual(createRoomScans({dataDir:f.dataDir,store:f.store}).get('synthetic-room-a'),result);assert.deepEqual(f.scan.get('synthetic-room-b'),{asset:null});
});
test('replacement uses compare-and-swap and request receipts, not blind overwrite or cross-room replay',async t=>{
  const f=service(t),bytes=fixture(),request=uploadOptions(),first=await f.scan.upload('synthetic-room-a',bytes,request);
  assert.deepEqual(await f.scan.upload('synthetic-room-a',bytes,request),first);
  await assert.rejects(f.scan.upload('synthetic-room-b',bytes,request),e=>e.status===409);
  await assert.rejects(f.scan.upload('synthetic-room-a',fixture(g=>g.extras={different:true}),request),e=>e.status===409);
  await assert.rejects(f.scan.upload('synthetic-room-a',bytes,uploadOptions()),e=>e.status===409);
  const second=await f.scan.upload('synthetic-room-a',bytes,uploadOptions(first.asset.id));assert.notEqual(second.asset.id,first.asset.id);
  assert.throws(()=>f.scan.getImage(first.asset.id),e=>e.status===404);
  await assert.rejects(f.scan.upload('synthetic-room-a',bytes,request),e=>e.status===409);assert.deepEqual(f.scan.get('synthetic-room-a'),second);
});
test('failed validation, failed persistence, revoked actors and deleted rooms preserve the prior model',async t=>{
  const f=service(t),first=await f.scan.upload('synthetic-room-a',fixture(),uploadOptions());
  await assert.rejects(f.scan.upload('synthetic-room-a',Buffer.alloc(50),uploadOptions(first.asset.id)));
  const broken=createRoomScans({dataDir:f.dataDir,store:f.store,write:()=>{throw Error('synthetic disk failure');}});
  await assert.rejects(broken.upload('synthetic-room-a',fixture(),uploadOptions(first.asset.id)),/disk failure/);assert.deepEqual(f.scan.get('synthetic-room-a'),first);
  let checks=0;await assert.rejects(f.scan.upload('synthetic-room-a',fixture(),{...uploadOptions(first.asset.id),assertAuthorized:()=>{if(++checks===3)throw Object.assign(Error('revoked'),{status:403});}}),e=>e.status===403);
  assert.deepEqual(f.scan.get('synthetic-room-a'),first);assert.equal(fs.readdirSync(path.join(f.dataDir,'home3d-data','room-scans')).filter(p=>p.endsWith('.glb')).length,1);
  f.layout.rooms=[];assert.throws(()=>f.scan.getImage(first.asset.id),e=>e.status===404);
});
test('corrupt private index fails closed rather than pretending no model exists',async t=>{
  const f=service(t);await f.scan.upload('synthetic-room-a',fixture(),uploadOptions());const index=path.join(f.dataDir,'home3d-data','room-scans','index.json');fs.writeFileSync(index,'broken');
  assert.throws(()=>f.scan.get('synthetic-room-a'),e=>e.status===503);await assert.rejects(f.scan.upload('synthetic-room-a',fixture(),uploadOptions()),e=>e.status===503);assert.equal(fs.readFileSync(index,'utf8'),'broken');
});
function response(){return {writeHead(code,headers){this.code=code;this.headers=headers;},end(value){this.value=value;}};}
test('routes require CAS/request headers and recheck immutable admin after reading the upload body',async t=>{
  const f=service(t),actor={id:'synthetic-admin',role:'admin'},original={...actor};let calls=0;
  const [route]=createRoomScanRoutes({RoomScans:f.scan,authorizeAdmin:(req,principal)=>{calls++;assert.deepEqual(principal,original);return req.account.role==='admin';}});
  const url={pathname:'/api/home3d/rooms/synthetic-room-a/scan'};
  const noHeaders={method:'PUT',headers:{},account:actor,[Symbol.asyncIterator]:async function*(){yield fixture();}},missing=response();await route.handle(noHeaders,missing,url);assert.equal(missing.code,428);
  const req={method:'PUT',headers:{'if-match':'none','x-request-id':randomUUID()},account:actor,[Symbol.asyncIterator]:async function*(){yield fixture();actor.role='viewer';}},res=response();await route.handle(req,res,url);assert.equal(res.code,403);assert.deepEqual(f.scan.get('synthetic-room-a'),{asset:null});assert.ok(calls>=3);
});
test('routes support authenticated-read transport, bounded uploads and binary no-store responses',async t=>{
  const f=service(t),[route]=createRoomScanRoutes({RoomScans:f.scan,authorizeAdmin:()=>true});const url={pathname:'/api/home3d/rooms/synthetic-room-a/scan'};
  const req={method:'PUT',headers:{'if-match':'none','x-request-id':randomUUID()},account:{id:'synthetic-admin',role:'admin'},[Symbol.asyncIterator]:async function*(){yield fixture();}},saved=response();await route.handle(req,saved,url);assert.equal(saved.code,200);const asset=JSON.parse(saved.value).asset;
  const read=response();await route.handle({method:'GET'},read,{pathname:'/api/home3d/scans/'+asset.id+'.glb'});assert.equal(read.code,200);assert.equal(read.headers['Cache-Control'],'private, no-store');assert.deepEqual(read.value,fixture());
  const large=response();await route.handle({...req,[Symbol.asyncIterator]:async function*(){yield Buffer.alloc(MAX_SCAN_BYTES+1);}},large,url);assert.equal(large.code,413);
});
test('only the empty unlit material extension is accepted for baked scan appearance',()=>{
  const valid=g=>{g.extensionsUsed=['KHR_materials_unlit'];g.extensionsRequired=['KHR_materials_unlit'];g.materials=[{extensions:{KHR_materials_unlit:{}}}];g.meshes[0].primitives[0].material=0;};
  assert.equal(validateRoomScan(fixture(valid)).triangles,1);
  for(const change of [g=>{valid(g);g.materials[0].extensions.KHR_materials_unlit={uri:'synthetic'};},g=>{g.extensions={KHR_materials_unlit:{}};},g=>{valid(g);g.materials[0].extensions.KHR_materials_unlit=[];},g=>{g.extensionsUsed='KHR_materials_unlit';},g=>{g.extensionsRequired=['KHR_materials_unlit','synthetic_unknown'];}])assert.throws(()=>validateRoomScan(fixture(change)));
});
test('scan scope survives names and geometry edits but cannot cross plan or HA association changes',async t=>{
  const f=service(t),bytes=fixture(),request=uploadOptions(),first=await f.scan.upload('synthetic-room-a',bytes,request);
  f.layout.rooms[0].name='Synthetic new name';f.layout.rooms[0].points=[{x:0,z:0}];assert.deepEqual(f.scan.get('synthetic-room-a'),first);
  f.layout.rooms[0].spaceId='synthetic-source-b';assert.deepEqual(f.scan.get('synthetic-room-a'),{asset:null,stale:true});assert.throws(()=>f.scan.getImage(first.asset.id),e=>e.status===404);
  await assert.rejects(f.scan.upload('synthetic-room-a',bytes,request),e=>e.status===409);
  await assert.rejects(f.scan.upload('synthetic-room-a',bytes,uploadOptions(first.asset.id)),e=>e.status===409);
  const second=await f.scan.upload('synthetic-room-a',bytes,uploadOptions());assert.ok(second.asset);
  f.layout.plan={imageId:'synthetic-new-plan'};assert.deepEqual(f.scan.get('synthetic-room-a'),{asset:null,stale:true});assert.throws(()=>f.scan.getImage(second.asset.id),e=>e.status===404);
});
test('changed scope during authorization cannot persist under a different room source',async t=>{
  const f=service(t);let checks=0;
  await assert.rejects(f.scan.upload('synthetic-room-a',fixture(),{...uploadOptions(),assertAuthorized(){if(++checks===3)f.layout.rooms[0].spaceId='synthetic-source-change';}}),e=>e.status===409);
  assert.deepEqual(f.scan.get('synthetic-room-a'),{asset:null});
  assert.equal(fs.readdirSync(path.join(f.dataDir,'home3d-data','room-scans')).filter(name=>name.endsWith('.glb')).length,0);
});
test('symlinked storage and changed binary contents fail closed without serving other data',async t=>{
  const f=service(t),first=await f.scan.upload('synthetic-room-a',fixture(),uploadOptions()),dir=path.join(f.dataDir,'home3d-data','room-scans');
  const file=path.join(dir,first.asset.id+'.glb'),original=fs.readFileSync(file);fs.writeFileSync(file,Buffer.alloc(original.length));
  assert.throws(()=>f.scan.getImage(first.asset.id),e=>e.status===503);fs.unlinkSync(file);
  const target=path.join(f.dataDir,'synthetic-outside.glb');fs.writeFileSync(target,original);fs.symlinkSync(target,file);assert.throws(()=>f.scan.getImage(first.asset.id),e=>e.status===503);fs.unlinkSync(file);fs.writeFileSync(file,original);
  const index=path.join(dir,'index.json'),saved=fs.readFileSync(index);fs.unlinkSync(index);fs.symlinkSync(path.join(f.dataDir,'missing-synthetic-index'),index);
  assert.throws(()=>f.scan.get('synthetic-room-a'),e=>e.status===503);fs.unlinkSync(index);fs.writeFileSync(index,saved);
  fs.renameSync(dir,dir+'-original');fs.symlinkSync(dir+'-original',dir);assert.throws(()=>f.scan.get('synthetic-room-a'),e=>e.status===503);
});
test('declared bounds and composed world transforms cannot hide unusable replacement geometry',()=>{
  for(const change of [g=>{g.accessors[0].max=[100,1,0];},g=>{g.nodes[0].scale=[100000,100000,100000];},g=>{g.nodes[0].scale=[0,0,0];},g=>{g.nodes[0].rotation=[0,0,0,0];},g=>{g.nodes[0].matrix=[1,0,0,1,0,1,0,0,0,0,1,0,0,0,0,1];},g=>{g.nodes=[{scale:[1000000,1000000,1000000],children:[1]},{scale:[1000000,1000000,1000000],children:[2]},{scale:[1000000,1000000,1000000],mesh:0}];}])assert.throws(()=>validateRoomScan(fixture(change)));
  assert.equal(validateRoomScan(fixture(g=>{g.nodes=[{translation:[2,3,4],children:[1]},{rotation:[0,Math.sin(Math.PI/4),0,Math.cos(Math.PI/4)],scale:[2,2,2],mesh:0}];})).triangles,1);
});
test('malformed material values and invalid component types cannot persist unusable models',()=>{
  for(const change of [g=>{g.materials=[{pbrMetallicRoughness:{baseColorFactor:[1,1,1]}}];},g=>{g.materials=[{pbrMetallicRoughness:{roughnessFactor:{}}}];},g=>{g.samplers=[{magFilter:1}];},g=>{g.accessors[0].componentType='__proto__';},g=>{g.materials=[{alphaMode:'INVALID'}];}])assert.throws(()=>validateRoomScan(fixture(change)));
});
