const test=require('node:test'),assert=require('node:assert/strict');
const {syntheticRoomPng,transformPng}=require('./helpers/synthetic-camera-frame');
const {normalizePhoto}=require('../lib/services/room-photos');
const {describeView,viewSimilarity,fixedViewSimilarity}=require('../lib/view-signature');
let signatures;
const frames=()=>signatures||(signatures=(async()=>{const rows=[];for(let lit=0;lit<2;lit++)for(let phase=0;phase<8;phase++)rows.push(await describeView(await normalizePhoto(syntheticRoomPng(lit,phase))));return rows;})());
test('actual FFmpeg room frames retain manual pixel positions across every lamp/fan phase pairing',async t=>{
 const rows=await frames();let legacyMin=1,fixedMin=1,pairs=0;
 for(const a of rows)for(const b of rows){legacyMin=Math.min(legacyMin,viewSimilarity(a,b));const score=fixedViewSimilarity(a,b);fixedMin=Math.min(fixedMin,score);assert.ok(score>=.72,`fixed camera pair ${pairs} must survive local device changes`);pairs++;}
 assert.equal(pairs,256);assert.ok(legacyMin<.72,'the input must actually reproduce the old false invalidation');t.diagnostic(JSON.stringify({pairs,legacyMin,fixedMin}));
});
test('actual FFmpeg translated, rotated, cropped and mirrored views cannot retain old pixel controls',async()=>{
 const rows=await frames();for(const [label,transform] of [['horizontal displacement',{dx:30}],['displacement',{dx:60,dy:22}],['negative displacement',{dx:-50,dy:-20}],['rotation',{angle:8}],['opposite rotation',{angle:-12}],['crop/zoom',{zoom:1.18}],['mirror',{mirror:true}],['black',{black:true}]]){
  const changed=await describeView(await normalizePhoto(transformPng(syntheticRoomPng(1,0),transform)));
  for(const reference of [rows[0],rows[8],rows[11]]){assert.ok(fixedViewSimilarity(reference,changed)<.72,label);assert.ok(fixedViewSimilarity(changed,reference)<.72,label+' reversed');}
 }
});
test('blank, low-texture, large occlusion and invalid signatures cannot prove a fixed view',async()=>{
 const [reference]=await frames();const ramp=Array.from({length:768},(_,i)=>60+i%32*3);
 for(const changed of [Array(768).fill(0),Array(768).fill(120),reference.map((v,i)=>i%32<20?0:v),reference.map(v=>255-v),[],reference.slice(1),reference.map((v,i)=>i===0?NaN:v),reference.map((v,i)=>i===0?256:v)])assert.equal(fixedViewSimilarity(reference,changed),0);
 assert.equal(fixedViewSimilarity(ramp,ramp.map(v=>v+12)),0,'uniform gradients have no locating texture');
});
test('a fixed view can tolerate a global exposure gain without changing geometry',async()=>{
 for(const reference of await frames())assert.ok(fixedViewSimilarity(reference,reference.map(v=>Math.round(v*.75+18)))>=.72);
});
