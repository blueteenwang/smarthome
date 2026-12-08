const test=require('node:test'),assert=require('node:assert/strict');
const {createHaCameraObservation}=require('../lib/adapters/ha-camera-observation');
const jpeg=value=>Buffer.from([255,216,value,value,255,217]);
function fixture(options={}){let time=10000,key='synthetic-connection-one';const observer=createHaCameraObservation({sourceKey:()=>key,now:()=>time,...options});return {observer,open:(type='multipart/x-mixed-replace; boundary=synthetic')=>observer.open('camera.synthetic',key,type),advance:ms=>time+=ms,setKey:value=>key=value}}
test('split bounded JPEG observations provide copied frames and stale/closed streams never claim healthy',()=>{
 const f=fixture(),stream=f.open();assert.equal(f.observer.status('camera.synthetic').reason,'waiting_frame');stream.push(Buffer.from('synthetic multipart header\r\n'));const frame=jpeg(11);stream.push(frame.subarray(0,3));assert.equal(f.observer.read('camera.synthetic'),null);stream.push(frame.subarray(3));assert.deepEqual(f.observer.read('camera.synthetic').jpeg,frame);const copy=f.observer.read('camera.synthetic');copy.jpeg.fill(0);assert.deepEqual(f.observer.read('camera.synthetic').jpeg,frame);
 f.advance(3001);assert.equal(f.observer.status('camera.synthetic').reason,'stale_frame');assert.equal(f.observer.read('camera.synthetic'),null);stream.close();assert.equal(f.observer.status('camera.synthetic').activeStreams,0);assert.equal(f.observer.status('camera.synthetic').reason,'stream_closed');
});
test('closing one concurrent stream retains another without falling back to its older cached frame',()=>{
 const f=fixture(),one=f.open(),two=f.open();one.push(jpeg(11));f.advance(1);two.push(jpeg(22));two.close();let state=f.observer.status('camera.synthetic');assert.equal(state.activeStreams,1);assert.equal(state.healthy,true);assert.deepEqual(f.observer.read('camera.synthetic').jpeg,jpeg(22));assert.equal(state.completeFrames,2);
 f.advance(1);one.push(jpeg(33));assert.deepEqual(f.observer.read('camera.synthetic').jpeg,jpeg(33));one.close();assert.equal(f.observer.read('camera.synthetic'),null);
});
test('configuration and explicit reset fence old data and close callbacks',()=>{
 const f=fixture(),old=f.open();old.push(jpeg(1));f.setKey('synthetic-connection-two');assert.equal(f.observer.read('camera.synthetic'),null);const current=f.open();current.push(jpeg(2));old.push(jpeg(3));old.close();assert.deepEqual(f.observer.read('camera.synthetic').jpeg,jpeg(2));assert.equal(f.observer.status('camera.synthetic').activeStreams,1);
 f.observer.reset();current.push(jpeg(4));assert.equal(f.observer.read('camera.synthetic'),null);assert.equal(f.observer.status('camera.synthetic').completeFrames,0);
});
test('unsupported formats and oversized parser input never invent frame freshness',()=>{
 const f=fixture({maxFrameBytes:16}),unsupported=f.open('video/mp4');unsupported.push(jpeg(1));let state=f.observer.status('camera.synthetic');assert.equal(state.supported,false);assert.equal(state.reason,'unsupported_content_type');assert.equal(state.completeFrames,0);assert.equal(f.observer.read('camera.synthetic'),null);unsupported.close();
 const stream=f.open();stream.push(Buffer.alloc(100));stream.push(Buffer.concat([Buffer.from([255,216]),Buffer.alloc(20)]));state=f.observer.status('camera.synthetic');assert.ok(state.bufferedBytes<=16);assert.ok(state.rejectedFrames>=2);assert.equal(state.healthy,false);stream.close();
});
test('observation capacity is bounded without creating another connection or evicting active streams',()=>{
 const f=fixture({maxEntities:1,maxStreams:1}),one=f.open();const ignored=f.open();ignored.push(jpeg(2));assert.equal(f.observer.status('camera.synthetic').activeStreams,1);one.push(jpeg(1));ignored.close();assert.equal(f.observer.status('camera.synthetic').activeStreams,1);one.close();
});
test('reopening after the last stream closed waits for its own first complete JPEG',()=>{
 const f=fixture(),old=f.open();old.push(jpeg(1));old.close();assert.equal(f.observer.read('camera.synthetic'),null);const next=f.open();assert.equal(f.observer.status('camera.synthetic').reason,'waiting_frame');assert.equal(f.observer.status('camera.synthetic').completeFrames,0);assert.equal(f.observer.read('camera.synthetic'),null);next.push(jpeg(2));assert.deepEqual(f.observer.read('camera.synthetic').jpeg,jpeg(2));next.close();
});
test('frame rate measures a single active stream even when static JPEGs arrive from multiple browsers',()=>{
 const f=fixture(),one=f.open(),two=f.open();for(let i=0;i<10;i++){one.push(jpeg(1));two.push(jpeg(1));f.advance(100)}
 assert.equal(f.observer.status('camera.synthetic').activeStreams,2);assert.equal(f.observer.status('camera.synthetic').observedFps,10);one.close();assert.equal(f.observer.status('camera.synthetic').observedFps,10);two.close();
});
test('a remaining unsupported proxy cannot carry an old JPEG into a new supported observation epoch',()=>{
 const f=fixture(),unsupported=f.open('video/mp4'),old=f.open();old.push(jpeg(1));old.close();assert.equal(f.observer.read('camera.synthetic'),null);
 const reopened=f.open();assert.equal(f.observer.status('camera.synthetic').reason,'waiting_frame');assert.equal(f.observer.status('camera.synthetic').completeFrames,0);assert.equal(f.observer.read('camera.synthetic'),null);reopened.push(jpeg(2));assert.deepEqual(f.observer.read('camera.synthetic').jpeg,jpeg(2));unsupported.close();reopened.close();
});
