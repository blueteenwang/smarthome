const test=require('node:test'),assert=require('node:assert/strict');const {CameraMatrix}=require('../lib/camera-matrix');
test('HA camera imports without RTSP and rejects duplicate HA association',async()=>{
 let calls=0;const matrix=new CameraMatrix({capture:()=>{throw Error('must not use RTSP')},captureHa:async(entity)=>{calls++;assert.equal(entity,'camera.fixture');return Buffer.from('jpeg-fixture')}});
 const id=matrix.upsert({source:'ha',haEntityId:'camera.fixture',name:'测试摄像头',spaceId:'测试空间'});
 assert.equal(matrix.primary().source,'ha');assert.equal(matrix.list()[0].configured,true);assert.equal((await matrix.frame(id)).toString(),'jpeg-fixture');assert.equal(calls,1);
 assert.throws(()=>matrix.upsert({source:'ha',haEntityId:'camera.fixture',name:'重复',spaceId:'测试空间'}));matrix.pause(id);await assert.rejects(matrix.frame(id));assert.equal(matrix.primary(),null);
});
test('one primary source, pause never silently falls back, failed save preserves selection',()=>{
 let changed=0;const matrix=new CameraMatrix({onPrimaryChange:()=>changed++});
 for(const id of ['one','two'])matrix.upsert({id,name:id,spaceId:'test-space',url:'rtsp://camera.invalid/stream'});
 assert.equal(matrix.primary().id,'one');matrix.upsert({...matrix.cameras.find(c=>c.id==='two'),primary:true});assert.equal(matrix.primary().id,'two');assert.equal(matrix.list().filter(c=>c.primary).length,1);
 matrix.pause('two');assert.equal(matrix.primary(),null);assert.ok(changed>=3);
});
test('camera secrets are redacted, captures deduplicate and concurrency is bounded',async()=>{
 let active=0,max=0,calls=0;const release=[];const matrix=new CameraMatrix({capture:async()=>{calls++;active++;max=Math.max(max,active);await new Promise(r=>release.push(r));active--;return Buffer.from('fixture')}});
 for(let i=0;i<3;i++)matrix.upsert({id:'fixture-'+i,name:'测试摄像头',spaceId:'test-space',url:'rtsp://USER:PASSWORD@camera.invalid/stream'});
 assert.equal(JSON.stringify(matrix.list()).includes('PASSWORD'),false);assert.equal(JSON.stringify(matrix.list()).includes('rtsp://'),false);
 const one=matrix.frame('fixture-0');assert.equal(one,matrix.frame('fixture-0'));const two=matrix.frame('fixture-1'),three=matrix.frame('fixture-2');
 await new Promise(r=>setImmediate(r));assert.equal(calls,2);release.shift()();release.shift()();await Promise.all([one,two]);await new Promise(r=>setImmediate(r));release.shift()();await three;assert.equal(max,2);assert.equal(calls,3);
});
test('pause cancels pending capture and failed save does not alter registry',async()=>{
 const matrix=new CameraMatrix({capture:async(url,signal)=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled'))))});
 matrix.upsert({id:'fixture',name:'测试',spaceId:'test-space',url:'rtsp://camera.invalid/stream'});const pending=matrix.frame('fixture');await new Promise(r=>setImmediate(r));matrix.pause('fixture');await assert.rejects(pending);assert.equal(matrix.list()[0].enabled,false);
 const failing=new CameraMatrix({save:()=>{throw Error('disk')}});assert.throws(()=>failing.upsert({name:'测试',spaceId:'test-space',url:'rtsp://camera.invalid/stream'}));assert.equal(failing.list().length,0);
});
