const test=require('node:test'),assert=require('node:assert/strict');
const {classifyBody,matchBodyPostures,postureEvidence,createLocalBodyPosture}=require('../lib/adapters/local-body-posture');
function joints(points,confidence=.9){const j={};for(const side of ['left','right'])points.forEach(([x,y],i)=>j[side+['Shoulder','Hip','Knee','Ankle'][i]]={x:x+(side==='right'?.015:0),y,confidence});return j;}
const size={width:1000,height:1000};
const standing=joints([[.3,.2],[.3,.45],[.3,.65],[.3,.9]]),sitting=joints([[.3,.2],[.3,.45],[.5,.45],[.5,.7]]),lying=joints([[.2,.4],[.4,.4],[.6,.4],[.8,.4]]);
test('classifies only explicit high-confidence body joint geometry',()=>{
 for(const [state,j] of Object.entries({standing,sitting,lying}))assert.equal(classifyBody(j,size).state,state);
 assert.equal(classifyBody({},size).state,'unknown');assert.equal(classifyBody(joints([[.3,.2],[.3,.45],[.5,.45],[.5,.7]],.64),size).state,'unknown');
 assert.equal(classifyBody({...standing,rightHip:sitting.rightHip,rightKnee:sitting.rightKnee,rightAnkle:sitting.rightAnkle},size).state,'unknown');
});
test('does not use rectangular detection, furniture or unknown joints as posture',()=>{
 const object={kind:'person',confidence:.9,bbox:[.1,.1,.8,.8],posture:{state:'lying'}};
 assert.equal(matchBodyPostures([object],[],size)[0].posture.state,'unknown');
 assert.equal(matchBodyPostures([object],[sitting],size)[0].posture.state,'sitting');
 assert.equal(matchBodyPostures([object],[sitting,sitting],size)[0].posture.state,'unknown');
 assert.equal(matchBodyPostures([{...object,bbox:[.7,.7,.2,.2]}],[sitting],size)[0].posture.state,'unknown');
});
test('posture evidence is source-bound, frame-bound, confidence bounded and expires in three seconds',()=>{
 const accepted=postureEvidence({state:'sitting',source:'local_body_keypoints',confidence:.8},1000);assert.deepEqual(accepted,{state:'sitting',confidence:.8,source:'local_body_keypoints',observedAt:1000,expiresAt:4000});
 for(const v of [{state:'sitting',confidence:.9},{state:'sitting',source:'local_body_keypoints',confidence:NaN},{state:'dancing',source:'local_body_keypoints',confidence:1}])assert.equal(postureEvidence(v,1000).state,'unknown');
});
test('unsupported hosts do not start subprocesses and preserve detection with unknown posture',async()=>{
 let calls=0;const adapter=createLocalBodyPosture({platform:'linux',compile(){calls++},run(){calls++}}),result={width:1000,height:1000,objects:[{kind:'person',bbox:[0,0,1,1],confidence:.9},{kind:'cat',bbox:[0,0,.2,.2],confidence:.9}]};
 assert.equal(calls,0);assert.equal(await adapter.ready(),false);const next=await adapter.enrich(Buffer.from('fake'),result);assert.equal(next.objects[0].posture.state,'unknown');assert.deepEqual(next.objects[1],result.objects[1]);await adapter.close();assert.equal(calls,0);
});
test('one skeleton inside overlapping detections cannot arbitrarily assign a posture',()=>{
 const objects=[{kind:'person',bbox:[.1,.1,.8,.8]},{kind:'person',bbox:[.15,.1,.8,.8]}];assert.ok(matchBodyPostures(objects,[sitting],size).every(o=>o.posture.state==='unknown'));
});
