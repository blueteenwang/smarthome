const test = require('node:test');
const assert = require('node:assert/strict');
const { assessPixels, inspectFrame } = require('../lib/frame-quality');
const { spawnSync } = require('node:child_process');
test('quality gate rejects blank and lower-frame vertical smearing, accepts spatial texture', () => {
  const normal = Buffer.from(Array.from({length:128*96},(_,i)=>(i*37+Math.floor(i/128)*19)%256));
  assert.equal(assessPixels(normal).usable,true);
  assert.equal(assessPixels(Buffer.alloc(128*96,100)).reason,'blank_frame');
  const smeared=Buffer.from(normal);
  for(let y=48;y<96;y++)for(let x=0;x<128;x++)smeared[y*128+x]=x%8<4?40:210;
  assert.equal(assessPixels(smeared).reason,'vertical_smear');
  assert.equal(assessPixels(Buffer.alloc(1)).usable,false);
});
test('actual decoder gate rejects malformed JPEG and accepts synthetic healthy JPEG',async()=>{
  assert.equal((await inspectFrame(Buffer.from([255,216,255,217]))).usable,false);
  const result=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=320x240','-frames:v','1','-f','image2pipe','-c:v','mjpeg','pipe:1']);
  assert.equal(result.status,0,result.error?.message||result.stderr.toString());assert.equal((await inspectFrame(result.stdout)).usable,true);
});
