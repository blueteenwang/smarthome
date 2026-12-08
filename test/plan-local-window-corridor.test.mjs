import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { extractLocalWindowCorridors } from './helpers/plan-experiments/local-window-corridor.mjs';

function fixture({scale=1,angle=0,mode='neck',color=[140,190,235]}={}) {
  const width=Math.round(320*scale),height=width,data=new Uint8Array(width*height*4).fill(255);
  const radians=angle*Math.PI/180,c=Math.cos(radians),s=Math.sin(radians);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++) {
    const dx=(x-width/2)/scale,dy=(y-height/2)/scale,u=dx*c+dy*s,v=-dx*s+dy*c;
    let rgb;
    if(mode!=='unanchored'&&Math.abs(u)>55&&Math.abs(u)<=105&&Math.abs(v)<=4)rgb=[110,110,110];
    if(Math.abs(u)<=55&&Math.abs(v)<=1.5)rgb=color;
    if(mode==='neck'&&((Math.abs(u)<=2&&v>1.5&&v<=20)||(Math.abs(u)<=35&&v>20&&v<=58)))rgb=color;
    if(mode==='full'&&Math.abs(u)<=55&&v>1.5&&v<=58)rgb=color;
    if(rgb)data.set([...rgb,255],(y*width+x)*4);
  }
  return{width,height,data};
}

test('local wall-end evidence recovers narrow same-color neck connections at multiple angles and scales',()=>{
  const timings=[];
  for(const scale of [.7,1,1.6])for(const angle of [0,27,73,121]) {
    const input=fixture({scale,angle}),before=input.data.slice(),start=performance.now();
    const result=extractLocalWindowCorridors(input); timings.push(performance.now()-start);
    assert.ok(result.segments.length,JSON.stringify({scale,angle,stats:result.stats}));
    assert.deepEqual(input.data,before);
    assert.ok(result.stats.addedPixels<=Math.floor(input.width*input.height*.025));
    assert.ok(result.segments.every(s=>s.confidence==='candidate'));
  }
  console.log('local-corridor 12-fixture elapsed-ms',Math.round(timings.reduce((a,b)=>a+b,0)),'max-ms',Math.round(Math.max(...timings)));
});

test('full same-color contact, no end walls and broad color alone cannot supply a measurable band',()=>{
  for(const mode of ['full','unanchored']) {
    const result=extractLocalWindowCorridors(fixture({mode}));
    assert.equal(result.segments.length,0,mode); assert.equal(result.stats.addedPixels,0);
  }
});

test('policy denial leaves the mask empty and cannot spend output pixel budget',()=>{
  let seen=0;
  const result=extractLocalWindowCorridors({...fixture(),acceptSegment:segment=>{seen++;assert.ok(segment.halfWidth>0);return false;}});
  assert.ok(seen>0); assert.equal(result.segments.length,0); assert.equal(result.stats.addedPixels,0);
  assert.ok(result.mask.every(p=>p===0));
});

test('every painted pixel is in the measured segment envelope and never the attached floor mass',()=>{
  const input=fixture(),result=extractLocalWindowCorridors(input);
  assert.ok(result.segments.length);
  for(let i=0;i<result.mask.length;i++)if(result.mask[i]) {
    const p={x:i%input.width,z:Math.floor(i/input.width)};
    assert.ok(result.segments.some(s=>{
      const dx=p.x-s.a.x,dz=p.z-s.a.z,along=dx*s.axis.x+dz*s.axis.z;
      const across=Math.abs(-dx*s.axis.z+dz*s.axis.x),rounding=.5*(Math.abs(s.axis.x)+Math.abs(s.axis.z));
      return along>=-rounding-1e-7&&along<=Math.hypot(s.b.x-s.a.x,s.b.z-s.a.z)+rounding+1e-7&&across<=s.halfWidth+rounding+1e-7;
    }));
    assert.ok(Math.abs(p.z-input.height/2)<12,'floor mass must remain outside the painted corridor');
  }
});

test('validation is early, hue-independent and attempts and output budgets are explicit',()=>{
  const input=fixture();
  for(const referenceSide of [0,NaN,Infinity,3073])assert.throws(()=>extractLocalWindowCorridors({...input,referenceSide}));
  assert.throws(()=>extractLocalWindowCorridors({...input,acceptSegment:3}));
  assert.throws(()=>extractLocalWindowCorridors({...input,width:1537}));
  for(const color of [[100,190,140],[215,130,180],[210,160,90]])assert.ok(extractLocalWindowCorridors(fixture({color})).segments.length);
  const result=extractLocalWindowCorridors(input);
  assert.ok(result.stats.candidateAttempts<=256);assert.ok(result.stats.seeds<=2048);assert.ok(result.segments.length<=128);
});

test('maximum rasters remain bounded on blank, broad fill, dense endpoints and repeated supported bands',()=>{
  for(const mode of ['blank','solid','dense-endpoints','repeated-bands']) {
    const width=1536,height=1536,data=new Uint8Array(width*height*4).fill(255);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++) {
      let rgb;
      if(mode==='solid')rgb=[140,190,235];
      if(mode==='dense-endpoints'&&y%12<3)rgb=x%80<30?[110,110,110]:[140,190,235];
      if(mode==='repeated-bands'&&Math.abs(y%128-64)<=1&&x%128>=4&&x%128<124)
        rgb=x%128<24||x%128>=104?[110,110,110]:[140,190,235];
      if(rgb)data.set([...rgb,255],(y*width+x)*4);
    }
    const start=performance.now(),result=extractLocalWindowCorridors({width,height,data});
    console.log('local-corridor maximum-raster',mode,'elapsed-ms',Math.round(performance.now()-start),
      'seeds',result.stats.seeds,'attempts',result.stats.candidateAttempts,'segments',result.segments.length);
    assert.ok(result.stats.seeds<=2048);assert.ok(result.stats.candidateAttempts<=256);
    assert.ok(result.segments.length<=128);assert.ok(result.stats.addedPixels<=Math.floor(width*height*.025));
    assert.equal(result.mask.reduce((a,b)=>a+b,0),result.stats.addedPixels);
    if(mode==='blank'||mode==='solid'||mode==='dense-endpoints')assert.equal(result.segments.length,0);
    if(mode==='dense-endpoints')assert.equal(result.stats.seeds,2048);
    if(mode==='repeated-bands')assert.equal(result.stats.candidateAttempts,256);
  }
});
